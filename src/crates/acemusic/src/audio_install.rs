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
    resources().map_or(Ok(None), |folder| packed(&folder))
}

/// The second engine of the app, for graphics cards: the same revision built with Vulkan. It
/// lies beside the first one, which goes on working when a graphics driver breaks this one.
pub fn graphics_asset() -> Result<Option<Asset>> {
    graphics_resources().map_or(Ok(None), |folder| packed(&folder))
}

/// Its own `download.json` and `build.json`. The rest it shares with the first engine.
pub fn graphics_resources() -> Option<PathBuf> {
    resources().map(|folder| folder.join("graphics"))
}

fn packed(folder: &Path) -> Result<Option<Asset>> {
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
/// `build` is the description to look for: the first engine's, or the one for graphics cards.
pub fn same_engine(folder: &Path, catalog: &Path, build: &Path) -> bool {
    let equal = |name: &str, own: &Path| {
        fs::read(folder.join(name)).is_ok_and(|bytes| fs::read(own).is_ok_and(|own| own == bytes))
    };
    let same = |name: &str| equal(name, &catalog.join(name));
    let server = folder.join(SERVER);
    !folder.is_symlink()
        && !server.is_symlink()
        && server.is_file()
        && equal("build.json", build)
        && same("NOTICES.audio.cpp")
        && fs::read_dir(catalog.join("model_specs")).is_ok_and(|specs| {
            specs.flatten().all(|spec| {
                let name = spec.file_name();
                !name.to_string_lossy().ends_with(".json")
                    || same(&format!("model_specs/{}", name.to_string_lossy()))
            })
        })
}

/// An engine installed by an earlier version, or built here, that this app can go on using.
pub fn earlier_engine(root: &Path, catalog: &Path, build: &Path) -> Option<PathBuf> {
    let managed = fs::read_dir(root.join(".managed").join(PIN));
    std::iter::once(root.join(PIN))
        .chain(managed.into_iter().flatten().flatten().map(|e| e.path()))
        .find(|folder| same_engine(folder, catalog, build))
}

/// The installed engine for graphics cards, when this computer can start it.
pub fn graphics_engine() -> Option<PathBuf> {
    if !vulkan_loader() {
        return None;
    }
    let asset = graphics_asset().ok()??;
    let build = graphics_resources()?.join("build.json");
    let own = asset.alternate(&directory());
    let catalog = resources()?;
    let folder = if same_engine(&own, &catalog, &build) {
        own
    } else {
        earlier_engine(&directory(), &catalog, &build)?
    };
    Some(folder.join(SERVER))
}

/// The engine for graphics cards where there is a card for it and it is not installed yet.
pub fn graphics_pending() -> Option<Asset> {
    static CARD: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let asset = graphics_asset().ok()??;
    let card = *CARD.get_or_init(|| vulkan_loader() && crate::hardware::graphics_card());
    (card && graphics_engine().is_none()).then_some(asset)
}

/// The system's part of Vulkan, which comes with the graphics driver. The engine does not
/// start without it.
#[cfg(windows)]
fn vulkan_loader() -> bool {
    env::var_os("SystemRoot").is_some_and(|root| {
        PathBuf::from(root)
            .join("System32")
            .join("vulkan-1.dll")
            .is_file()
    })
}

#[cfg(target_os = "linux")]
fn vulkan_loader() -> bool {
    // SAFETY: a constant name; the library is only opened and closed again.
    unsafe {
        let library = libc::dlopen(c"libvulkan.so.1".as_ptr(), libc::RTLD_LAZY);
        !library.is_null() && libc::dlclose(library) == 0
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
fn vulkan_loader() -> bool {
    false
}

pub fn executable(version: &str) -> PathBuf {
    let root = directory();
    if version == PIN {
        if let Ok(Some(asset)) = asset() {
            let alternate = asset.alternate(&root).join(SERVER);
            if alternate.is_file() {
                return alternate;
            }
            if let Some(folder) =
                resources().and_then(|own| earlier_engine(&root, &own, &own.join("build.json")))
            {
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
        && same_engine(folder, &own, &own.join("build.json"))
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
        assert_eq!(
            earlier_engine(&root, &own, &own.join("build.json")),
            None,
            "no program yet"
        );
        fs::write(earlier.join(SERVER), "compiled another time").unwrap();
        assert_eq!(
            earlier_engine(&root, &own, &own.join("build.json")),
            Some(earlier.clone())
        );
        for name in ["build.json", "NOTICES.audio.cpp", "model_specs/a.json"] {
            let text = fs::read(own.join(name)).unwrap();
            fs::write(own.join(name), "changed").unwrap();
            assert_eq!(
                earlier_engine(&root, &own, &own.join("build.json")),
                None,
                "{name}"
            );
            fs::write(own.join(name), text).unwrap();
        }
        fs::write(own.join("model_specs/new.json"), "{}").unwrap();
        assert_eq!(
            earlier_engine(&root, &own, &own.join("build.json")),
            None,
            "a model it does not know"
        );
        fs::remove_file(own.join("model_specs/new.json")).unwrap();

        // The engine for graphics cards is the same but for its description. Neither is taken
        // for the other.
        let build = own.join("graphics.json");
        fs::write(&build, "{\"revision\": \"1\", \"backend\": \"vulkan\"}").unwrap();
        assert_eq!(earlier_engine(&root, &own, &build), None);
        let graphics = root.join(".managed").join(PIN).join("b".repeat(64));
        fs::create_dir_all(graphics.join("model_specs")).unwrap();
        fs::copy(&build, graphics.join("build.json")).unwrap();
        for name in ["NOTICES.audio.cpp", "model_specs/a.json"] {
            fs::copy(own.join(name), graphics.join(name)).unwrap();
        }
        fs::write(graphics.join(SERVER), "with Vulkan").unwrap();
        assert_eq!(earlier_engine(&root, &own, &build), Some(graphics));
        assert_eq!(
            earlier_engine(&root, &own, &own.join("build.json")),
            Some(earlier)
        );
    }
}
