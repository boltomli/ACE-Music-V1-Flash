//! Setup and the standalone installer share pinned weights and recipe names.
//! Only IDs cross the webview boundary. URLs and digests come from the package.
use acemusic::audio_install::catalog_path;
use acemusic::fetch::{self, Hub, Progress, RemoteFile, Source};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

#[derive(serde::Deserialize)]
struct Entry {
    url: &'static str,
    size: u64,
    sha256: String,
    recipe: Value,
    #[serde(default)]
    aligner: Option<Value>,
}

pub(super) struct Model {
    id: &'static str,
    directory: PathBuf,
    recipe: Value,
    remote: RemoteFile,
    repository: &'static str,
    revision: &'static str,
}

fn catalog() -> BTreeMap<&'static str, Entry> {
    let Some(bytes) = catalog_path().and_then(|path| fs::read(path).ok()) else {
        return BTreeMap::new();
    };
    let build: Value = serde_json::from_slice(&bytes).unwrap_or_default();
    if !build["revision"]
        .as_str()
        .is_some_and(|r| r.starts_with(acemusic::audio_install::PIN))
        || !matches!(
            build["backend"].as_str(),
            Some("metal" | "cuda" | "vulkan" | "cpu" | "hip")
        )
    {
        return BTreeMap::new();
    }
    let families = build["families"].as_str().unwrap_or_default();
    let mut entries: BTreeMap<&str, Entry> =
        serde_json::from_str(include_str!("../../../tools/audiocpp/catalog.json"))
            .expect("embedded catalog");
    // Entries with a second file (a lyrics model's aligner) come from the package index,
    // which downloads every file of a package.
    entries.retain(|_, item| item.aligner.is_none());
    entries.retain(|_, item| {
        if item.recipe["backend"].is_null() {
            item.recipe["backend"] = build["backend"].clone();
        }
        families
            .split(',')
            .any(|name| item.recipe["family"] == name)
    });
    entries
}

// Reopening Setup must not replace an explicitly chosen private engine with
// the default. Only reuse the saved pair when the build still covers the recipe.
pub fn saved_engine(settings: &Value) -> Option<(String, String)> {
    use acemusic::audio_install::{PIN, executable, manifest_path};
    let launch = &settings["launch"];
    let version = launch["audiocpp_version"].as_str()?;
    let id = launch["audiocpp"].as_str()?;
    if launch["model"] != "audiocpp"
        || matches!(version, PIN | "external")
        || !acemusic::settings::valid_audiocpp_id(version)
        || !executable(version).is_file()
    {
        return None;
    }
    let path = manifest_path(version);
    if path.metadata().ok()?.len() > 65536 {
        return None;
    }
    let build: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let cards = cards();
    let card = &cards[id];
    let family = card["family"].as_str()?;
    let backend = card["backend"].as_str()?;
    (card["download_only"] == false
        && !matches!(
            card["kind"].as_str(),
            Some("sep" | "midi" | "svc" | "svs" | "asr")
        )
        && (backend == "cpu" || build["backend"] == backend)
        && build["families"]
            .as_str()?
            .split(',')
            .any(|name| name == family))
    .then(|| (id.to_owned(), version.to_owned()))
}

pub fn cards() -> Value {
    let mut cards = json!({});
    for (id, item) in catalog() {
        cards[id] =
            json!({"size":item.size, "kind":item.recipe["kind"], "backend":item.recipe["backend"]});
    }
    crate::audio_catalog::extend(&mut cards);
    cards
}

impl Model {
    /// Singing synthesis also needs the Mandarin lyric reader in the Python environment.
    pub(super) fn sings(&self) -> bool {
        self.recipe["kind"] == "svs"
    }

    fn new(root: &Path, id: &'static str, item: Entry) -> Self {
        let url = item
            .url
            .strip_prefix("https://huggingface.co/")
            .expect("catalog host");
        let (repository, location) = url.split_once("/resolve/").expect("catalog revision");
        // Keep any remote subdirectory in the URL prefix. The local installer
        // stores only the basename, so both installation paths reuse the file.
        let (revision, filename) = location.rsplit_once('/').expect("catalog filename");
        let mut recipe = item.recipe;
        recipe["path"] = json!(filename);
        Self {
            id,
            recipe,
            repository,
            revision,
            directory: root.join("audio.cpp"),
            remote: RemoteFile {
                path: filename.into(),
                size: item.size,
                sha256: Some(item.sha256),
                git_oid: None,
            },
        }
    }

    fn path(&self) -> PathBuf {
        self.directory.join(format!("{}.json", self.id))
    }

    fn configured(&self) -> Result<bool> {
        let path = self.path();
        ensure!(
            !self.directory.is_symlink()
                && !path.is_symlink()
                && !self.directory.join(&self.remote.path).is_symlink(),
            "Choose a model folder without linked audio.cpp files"
        );
        if !path.try_exists()? {
            return Ok(false);
        }
        ensure!(
            path.metadata()?.len() <= 65536
                && serde_json::from_slice::<Value>(&fs::read(&path)?)
                    .ok()
                    .as_ref()
                    == Some(&self.recipe),
            "Keeping existing custom recipe {}. Choose another model directory.",
            path.display()
        );
        Ok(true)
    }

    fn ready(&self) -> bool {
        self.configured().unwrap_or(false)
            && self
                .directory
                .join(&self.remote.path)
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() == self.remote.size)
    }

    pub(super) fn preview(&self) -> Result<(&'static str, u64, u64, bool)> {
        let configured = self.configured()?;
        let remaining = fetch::preview_bytes(&self.directory, std::slice::from_ref(&self.remote));
        Ok((self.id, self.remote.size, remaining, !configured))
    }

    pub(super) fn install(
        &self,
        token: Option<String>,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(&Progress),
    ) -> Result<()> {
        let configured = self.configured()?;
        let mut hub = Hub::new(Source::HuggingFace, token);
        hub.repository = self.repository.into();
        hub.revision = self.revision;
        fetch::download(
            &hub,
            std::slice::from_ref(&self.remote),
            &self.directory,
            cancel,
            progress,
        )?;
        // Publish the recipe only after the GGUF passed checksum validation.
        if !configured {
            let mut temp = tempfile::NamedTempFile::new_in(&self.directory)?;
            serde_json::to_writer_pretty(temp.as_file_mut(), &self.recipe)?;
            temp.persist_noclobber(self.path())?;
        }
        Ok(())
    }
}

pub(super) fn select(root: &Path, ids: &[String]) -> Result<Vec<Model>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut available = catalog();
    ids.iter()
        .filter(|id| !id.starts_with("cpp-"))
        .map(|id| {
            let (key, item) = available
                .remove_entry(id.as_str())
                .context("Unknown, unavailable or duplicate audio.cpp model")?;
            Ok(Model::new(root, key, item))
        })
        .collect()
}

pub fn installed(root: &Path) -> Vec<&'static str> {
    catalog()
        .into_iter()
        .filter_map(|(id, item)| Model::new(root, id, item).ready().then_some(id))
        .chain(crate::audio_catalog::installed(root))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_keeps_custom_recipes_and_verifies_existing_weights() {
        let root = tempfile::tempdir().unwrap();
        assert!(select(root.path(), &["../file".into()]).is_err());
        let item = Entry {
            url: "https://huggingface.co/audio-cpp/test/resolve/hash/sub/model.gguf",
            recipe: json!({"family":"supertonic","backend":"cpu","kind":"tts"}),
            size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
            aligner: None,
        };
        let model = Model::new(root.path(), "supertonic", item);
        assert_eq!(model.preview().unwrap(), ("supertonic", 3, 3, true));
        fs::create_dir(&model.directory).unwrap();
        fs::write(model.directory.join("model.gguf"), b"abc").unwrap();
        assert!(!model.ready());
        model
            .install(None, &AtomicBool::new(false), &mut |_| {})
            .unwrap();
        assert!(model.ready());
        fs::write(model.path(), b"{}").unwrap();
        assert!(model.preview().is_err());
        assert!(
            model
                .install(None, &AtomicBool::new(false), &mut |_| {})
                .is_err()
        );
        assert_eq!(fs::read(model.path()).unwrap(), b"{}");
    }

    #[test]
    #[ignore = "downloads Supertonic using a locally installed pinned engine"]
    fn download_speech_model() {
        let root = PathBuf::from(std::env::var_os("ACEMUSIC_TEST_AUDIO_ROOT").unwrap());
        let request: crate::models::Request = serde_json::from_value(json!({
            "path": root, "source": "auto", "addons_only": true,
            "sheetsage2": false, "audiocpp": ["supertonic"]
        }))
        .unwrap();
        let before = crate::models::offer(&request).unwrap();
        assert_eq!(before["bytes"], cards()["supertonic"]["size"]);
        let downloads = std::sync::Arc::new(crate::models::Downloads::default());
        downloads.start(request.clone(), |_| Ok(()));
        loop {
            let status = downloads.status.lock().unwrap().clone();
            if !status.running {
                assert!(status.done, "{:?}", status.error);
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        let after = crate::models::offer(&request).unwrap();
        assert_eq!(after["remaining_bytes"], 0);
        assert_eq!(after["needs_install"], false);
        assert!(installed(&root).contains(&"supertonic"));
    }
}
