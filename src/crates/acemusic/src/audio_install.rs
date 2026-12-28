//! The pinned catalog can ship independently of the native engine. Only the
//! signed app and the private install directory supply executable locations.
use anyhow::{Result, ensure};
use sha2::{Digest, Sha256};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

pub const PIN: &str = "b677fc9b7517";
pub const SERVER: &str = if cfg!(windows) {
    "audiocpp_server.exe"
} else {
    "audiocpp_server"
};

pub fn directory() -> PathBuf {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_default()
        .join(".local/share/acemusic/audiocpp")
}

fn resources() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    let parent = exe.parent()?;
    if cfg!(target_os = "macos") && parent.ends_with("Contents/MacOS") {
        return Some(parent.join("../Resources/audiocpp"));
    }
    if cfg!(windows) {
        return Some(parent.join("audiocpp"));
    }
    // Tauri stages resources by product name under usr/lib, also inside AppImages.
    if cfg!(target_os = "linux") && parent.ends_with("usr/bin") {
        return Some(parent.join("../lib/ACE Music/audiocpp"));
    }
    None
}

#[derive(serde::Deserialize, Debug)]
pub struct Asset {
    pub url: String,
    pub size: u64,
    pub binary_size: u64,
    pub sha256: String,
}

impl Asset {
    pub fn read(path: &Path) -> Result<Self> {
        let asset: Self = serde_json::from_slice(&fs::read(path)?)?;
        ensure!(
            asset.sha256.len() == 64
                && asset.sha256.bytes().all(|c| c.is_ascii_hexdigit())
                && (1..=512 * 1024 * 1024).contains(&asset.size)
                && (1..=1024 * 1024 * 1024).contains(&asset.binary_size),
            "Invalid audio.cpp engine manifest"
        );
        Ok(asset)
    }

    // Keep earlier custom or partial builds intact, even at the same revision.
    pub fn alternate(&self, root: &Path) -> PathBuf {
        root.join(".managed").join(PIN).join(&self.sha256)
    }

    pub fn verify(&self, binary: &Path) -> Result<()> {
        let mut input = fs::File::open(binary)?;
        ensure!(
            input.metadata()?.len() == self.binary_size,
            "Wrong audio.cpp engine size"
        );
        let mut hash = Sha256::new();
        io::copy(&mut input, &mut hash)?;
        ensure!(
            format!("{:x}", hash.finalize()) == self.sha256,
            "audio.cpp engine checksum mismatch"
        );
        Ok(())
    }
}

pub fn asset() -> Result<Option<Asset>> {
    let Some(folder) = resources() else {
        return Ok(None);
    };
    let path = folder.join("download.json");
    if !path.try_exists()? {
        return Ok(None);
    }
    let mut asset = Asset::read(&path)?;
    if asset.url == "bundled:engine.gz" {
        asset.url = url::Url::from_file_path(folder.join("engine.gz"))
            .map_err(|_| anyhow::anyhow!("Invalid bundled engine path"))?
            .to_string();
    }
    Ok(Some(asset))
}

/// Whether `folder` holds an engine that does what the app's own does. Every release compiles
/// the same revision again and gets another checksum; its description, its notices (which
/// name the patches) and its model specs say whether anything about it has changed.
pub fn same_engine(folder: &Path, catalog: &Path) -> bool {
    let same = |name: &str| {
        fs::read(folder.join(name))
            .is_ok_and(|bytes| fs::read(catalog.join(name)).is_ok_and(|own| own == bytes))
    };
    let server = folder.join(SERVER);
    !folder.is_symlink()
        && !server.is_symlink()
        && server.is_file()
        && ["build.json", "NOTICES.audio.cpp"].into_iter().all(same)
        && fs::read_dir(catalog.join("model_specs")).is_ok_and(|specs| {
            specs.flatten().all(|spec| {
                let name = spec.file_name();
                !name.to_string_lossy().ends_with(".json")
                    || same(&format!("model_specs/{}", name.to_string_lossy()))
            })
        })
}

/// An engine installed by an earlier version, or built here, that this app can go on using.
pub fn earlier_engine(root: &Path, catalog: &Path) -> Option<PathBuf> {
    let managed = fs::read_dir(root.join(".managed").join(PIN));
    std::iter::once(root.join(PIN))
        .chain(managed.into_iter().flatten().flatten().map(|e| e.path()))
        .find(|folder| same_engine(folder, catalog))
}

pub fn executable(version: &str) -> PathBuf {
    let root = directory();
    if version == PIN {
        if let Ok(Some(asset)) = asset() {
            let alternate = asset.alternate(&root).join(SERVER);
            if alternate.is_file() {
                return alternate;
            }
            if let Some(folder) = resources().and_then(|own| earlier_engine(&root, &own)) {
                return folder.join(SERVER);
            }
        } else if let Ok(exe) = env::current_exe()
            && exe
                .parent()
                .is_some_and(|dir| dir.ends_with("Contents/MacOS"))
            && exe.with_file_name(SERVER).is_file()
        {
            return exe.with_file_name(SERVER);
        }
    }
    root.join(version).join(SERVER)
}

pub fn manifest_path(version: &str) -> PathBuf {
    let server = executable(version);
    if let Some(parent) = server.parent()
        && parent.ends_with("Contents/MacOS")
    {
        return parent.join("../Resources/audiocpp/build.json");
    }
    server.with_file_name("build.json")
}

/// Silero VAD, which the engine build ships beside its executable or in the app's resources.
/// The Studio finds sung passages with it; Qwen3-ASR chunks long vocals with it.
pub fn vad_model(server: &Path) -> Option<PathBuf> {
    let weights = "silero_vad_16k.safetensors";
    [
        Some(server.with_file_name("silero_vad")),
        resources().map(|r| r.join("silero_vad")),
    ]
    .into_iter()
    .flatten()
    .find(|folder| folder.join(weights).is_file())
}

/// Whether the pinned engine at `server` may run: the app's own, or one that does the same.
pub fn check(asset: &Asset, server: &Path) -> Result<()> {
    if let (Some(folder), Some(own)) = (server.parent(), resources())
        && folder != asset.alternate(&directory())
        && same_engine(folder, &own)
    {
        return Ok(());
    }
    asset.verify(server)
}

/// Setup must work before any executable has been installed.
pub fn catalog_path() -> Option<PathBuf> {
    if let Some(folder) = resources()
        && folder.join("download.json").is_file()
    {
        return Some(folder.join("build.json"));
    }
    executable(PIN).is_file().then(|| manifest_path(PIN))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_engine_of_an_earlier_release_is_kept_until_something_about_it_changes() {
        let folder = env::temp_dir().join(format!("acemusic-engine-{}", uuid::Uuid::new_v4()));
        let (root, own) = (folder.join("engines"), folder.join("own"));
        let earlier = root.join(".managed").join(PIN).join("a".repeat(64));
        for place in [&own, &earlier] {
            fs::create_dir_all(place.join("model_specs")).unwrap();
            fs::write(place.join("build.json"), "{\"revision\": \"1\"}").unwrap();
            fs::write(place.join("NOTICES.audio.cpp"), "patch 1").unwrap();
            fs::write(place.join("model_specs/a.json"), "{}").unwrap();
        }
        assert_eq!(earlier_engine(&root, &own), None, "no program yet");
        fs::write(earlier.join(SERVER), "compiled another time").unwrap();
        assert_eq!(earlier_engine(&root, &own), Some(earlier.clone()));
        for name in ["build.json", "NOTICES.audio.cpp", "model_specs/a.json"] {
            let text = fs::read(own.join(name)).unwrap();
            fs::write(own.join(name), "changed").unwrap();
            assert_eq!(earlier_engine(&root, &own), None, "{name}");
            fs::write(own.join(name), text).unwrap();
        }
        fs::write(own.join("model_specs/new.json"), "{}").unwrap();
        assert_eq!(
            earlier_engine(&root, &own),
            None,
            "a model it does not know"
        );
    }
}
