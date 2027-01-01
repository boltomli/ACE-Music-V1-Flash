//! Fetch a single compressed executable. Paths, the digest and all model specs
//! come from the application, never from a model repository or the webview.
use crate::audio_install::{self, Asset, PIN, SERVER};
use crate::fetch::{self, Progress};
use anyhow::{Context, Result, ensure};
use flate2::read::GzDecoder;
use std::{
    fs,
    io::{self, Read},
    path::Path,
    sync::{
        Mutex, Once,
        atomic::{AtomicBool, Ordering},
    },
};

pub fn ready() -> bool {
    pending().is_ok_and(|asset| asset.is_none()) && audio_install::executable(PIN).is_file()
}

fn installed(asset: &Asset, directory: &Path) -> bool {
    let binary = directory.join(SERVER);
    !directory.is_symlink()
        && !binary.is_symlink()
        && directory.join("build.json").is_file()
        && directory.join("LICENSE.audio.cpp").is_file()
        && directory.join("NOTICES.audio.cpp").is_file()
        && directory.join("model_specs").is_dir()
        && asset.verify(&binary).is_ok()
}

pub fn pending() -> Result<Option<Asset>> {
    let Some(asset) = audio_install::asset()? else {
        return Ok(None);
    };
    let binary = audio_install::executable(PIN);
    if audio_install::check(&asset, &binary).is_ok()
        || binary.parent().is_some_and(|path| installed(&asset, path))
    {
        return Ok(None);
    }
    Ok(Some(asset))
}

/// Bring the packed engine to `target`.
fn bring(
    asset: &Asset,
    target: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let url = url::Url::parse(&asset.url)?;
    // Local trial builds can exercise the same installer before release.
    if url.scheme() == "file" {
        let path = url
            .to_file_path()
            .ok()
            .context("Invalid local engine location")?;
        fs::copy(path, target).context("Local audio.cpp trial package is missing")?;
        return Ok(());
    }
    ensure!(url.scheme() == "https", "Expected HTTPS for audio.cpp");
    // A model hub credential is never sent to the engine host. The checksum is that of the
    // unpacked program, so it is checked after unpacking.
    fetch::fetch_file(
        url.as_str(),
        &format!("audio.cpp · {PIN}"),
        asset.size,
        None,
        target,
        cancel,
        progress,
    )
}

fn check_cancel(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        return Err(fetch::Cancelled.into());
    }
    Ok(())
}

fn unpack(
    asset: &Asset,
    folder: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    check_cancel(cancel)?;
    let mut state = Progress {
        file: format!("audio.cpp · {PIN}"),
        files: 1,
        bytes: asset.size,
        ..Default::default()
    };
    progress(&state);
    let packed = tempfile::NamedTempFile::new_in(folder)?;
    bring(asset, packed.path(), cancel, progress)?;
    let archive = fs::File::open(packed.path())?;
    ensure!(
        archive.metadata()?.len() == asset.size,
        "Incorrect audio.cpp download size"
    );
    state.bytes_done = asset.size;
    state.checking = true;
    progress(&state);
    let path = folder.join(SERVER);
    let mut output = fs::File::create_new(&path)?;
    let mut decoder = GzDecoder::new(archive).take(asset.binary_size + 1);
    io::copy(&mut decoder, &mut output)?;
    drop(output);
    check_cancel(cancel)?;
    asset.verify(&path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

pub fn install(
    asset: &Asset,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    let manifest = audio_install::catalog_path().context("Missing audio.cpp catalog")?;
    stage(
        asset,
        &audio_install::directory(),
        manifest.parent().unwrap(),
        &manifest,
        cancel,
        progress,
    )
}

/// Stops the download that `complete` began, for Setup to go on with it in sight.
static BEHIND: AtomicBool = AtomicBool::new(false);
static ADDING: Mutex<()> = Mutex::new(());

/// Add the engine for graphics cards where there is a card for it. The first engine runs every
/// model without it, so a failure is told and nothing else stops for it.
pub fn add_graphics(cancel: &AtomicBool, progress: &mut dyn FnMut(&Progress)) -> Result<()> {
    BEHIND.store(true, Ordering::Relaxed);
    add(cancel, progress)
}

/// After an update: an install that has the first engine alone gets the other one while the
/// music page is open. The next task of a model finds it.
pub fn complete() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        if !ready() || audio_install::graphics_pending().is_none() {
            return;
        }
        match add(&BEHIND, &mut |_| {}) {
            Err(error) if !error.is::<fetch::Cancelled>() => {
                eprintln!("The audio.cpp engine for graphics cards: {error:#}");
            }
            _ => {}
        }
    });
}

fn add(cancel: &AtomicBool, progress: &mut dyn FnMut(&Progress)) -> Result<()> {
    let _one = ADDING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let Some(asset) = audio_install::graphics_pending() else {
        return Ok(());
    };
    let folder = audio_install::graphics_resources().context("Missing audio.cpp catalog")?;
    stage(
        &asset,
        &audio_install::directory(),
        folder.parent().context("Missing audio.cpp catalog")?,
        &folder.join("build.json"),
        cancel,
        progress,
    )
}

/// `build` describes the engine; its folder says which of the two it is: the one for graphics
/// cards never takes the place of the first.
fn stage(
    asset: &Asset,
    root: &Path,
    catalog: &Path,
    build: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(&Progress),
) -> Result<()> {
    check_cancel(cancel)?;
    let standard = root.join(PIN);
    let alternate = asset.alternate(root);
    let first = build.parent() == Some(catalog);
    if installed(asset, &alternate) || (!alternate.exists() && installed(asset, &standard)) {
        return Ok(());
    }
    // An engine of an earlier version that does the same is kept: nothing to download.
    if !alternate.exists() && audio_install::earlier_engine(root, catalog, build).is_some() {
        return Ok(());
    }
    // The default location also serves the standalone CLI. Leave any preexisting
    // custom build untouched, even if its upstream revision is identical.
    let destination = if !first || standard.try_exists()? || alternate.try_exists()? {
        alternate
    } else {
        standard
    };
    let parent = destination.parent().context("Missing engine directory")?;
    fs::create_dir_all(parent)?;
    let stage = tempfile::Builder::new()
        .prefix(".install-")
        .tempdir_in(parent)?;
    unpack(asset, stage.path(), cancel, progress)?;
    fs::copy(build, stage.path().join("build.json"))?;
    for name in ["LICENSE.audio.cpp", "NOTICES.audio.cpp"] {
        fs::copy(catalog.join(name), stage.path().join(name))?;
    }
    let specs = stage.path().join("model_specs");
    fs::create_dir(&specs)?;
    for entry in fs::read_dir(catalog.join("model_specs"))? {
        check_cancel(cancel)?;
        let entry = entry?;
        if entry.file_type()?.is_file() && entry.path().extension().is_some_and(|ext| ext == "json")
        {
            fs::copy(entry.path(), specs.join(entry.file_name()))?;
        }
    }
    check_cancel(cancel)?;
    if installed(asset, &destination) {
        return Ok(());
    }
    // Only publish the engine after the last checksum and metadata copy.
    if destination.try_exists()? {
        ensure!(
            destination == asset.alternate(root) && !destination.is_symlink(),
            "Engine directory changed"
        );
        let backup = tempfile::tempdir_in(parent)?;
        let saved = backup.path().join("previous");
        fs::rename(&destination, &saved)?;
        if let Err(error) = fs::rename(stage.path(), &destination) {
            fs::rename(saved, &destination)?;
            return Err(error.into());
        }
    } else {
        fs::rename(stage.path(), &destination)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compression, write::GzEncoder};
    use std::io::Write;

    fn fixture(root: &Path) -> Asset {
        fs::create_dir(root.join("model_specs")).unwrap();
        for name in [
            "build.json",
            "LICENSE.audio.cpp",
            "NOTICES.audio.cpp",
            "model_specs/test.json",
        ] {
            fs::write(root.join(name), b"{}").unwrap();
        }
        let path = root.join("engine.gz");
        let mut gz = GzEncoder::new(fs::File::create(&path).unwrap(), Compression::fast());
        gz.write_all(b"abc").unwrap();
        gz.finish().unwrap();
        Asset {
            url: url::Url::from_file_path(&path).unwrap().to_string(),
            size: path.metadata().unwrap().len(),
            binary_size: 3,
            sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into(),
        }
    }

    fn build(catalog: &Path) -> std::path::PathBuf {
        catalog.join("build.json")
    }

    #[test]
    fn the_engine_for_graphics_cards_is_added_beside_the_first() {
        let tmp = tempfile::tempdir().unwrap();
        let catalog = tmp.path();
        let asset = fixture(catalog);
        let root = catalog.join("engines");
        let graphics = catalog.join("graphics");
        fs::create_dir(&graphics).unwrap();
        fs::write(build(&graphics), b"{\"backend\": \"vulkan\"}").unwrap();
        let cancel = AtomicBool::new(false);
        // Even with nothing there, it leaves the place of the first engine free.
        stage(
            &asset,
            &root,
            catalog,
            &build(&graphics),
            &cancel,
            &mut |_| {},
        )
        .unwrap();
        let added = asset.alternate(&root);
        assert!(installed(&asset, &added) && !root.join(PIN).exists());
        assert_eq!(
            fs::read(build(&added)).unwrap(),
            fs::read(build(&graphics)).unwrap()
        );
        assert_eq!(
            audio_install::earlier_engine(&root, catalog, &build(&graphics)),
            Some(added)
        );
        assert_eq!(
            audio_install::earlier_engine(&root, catalog, &build(catalog)),
            None
        );
        // Another build of it, of the next version of the app, is not fetched again.
        let next = Asset {
            sha256: "0".repeat(64),
            ..asset
        };
        stage(
            &next,
            &root,
            catalog,
            &build(&graphics),
            &cancel,
            &mut |_| panic!("unexpected download"),
        )
        .unwrap();
    }

    #[test]
    fn publish_verified_engine_once_and_reuse_without_source() {
        let tmp = tempfile::tempdir().unwrap();
        let catalog = tmp.path();
        let asset = fixture(catalog);
        let root = catalog.join("engines");
        let cancel = AtomicBool::new(false);
        stage(
            &asset,
            &root,
            catalog,
            &build(catalog),
            &cancel,
            &mut |_| {},
        )
        .unwrap();
        assert!(installed(&asset, &root.join(PIN)));
        for name in ["LICENSE.audio.cpp", "NOTICES.audio.cpp"] {
            assert_eq!(
                fs::read(root.join(PIN).join(name)).unwrap(),
                fs::read(catalog.join(name)).unwrap()
            );
        }
        assert!(root.join(PIN).join("model_specs/test.json").is_file());
        fs::rename(catalog.join("engine.gz"), catalog.join("offline")).unwrap();
        stage(
            &asset,
            &root,
            catalog,
            &build(catalog),
            &cancel,
            &mut |_| panic!("unexpected download"),
        )
        .unwrap();
    }

    #[test]
    fn reject_bad_data_or_cancellation_before_publication() {
        let tmp = tempfile::tempdir().unwrap();
        let catalog = tmp.path();
        let mut asset = fixture(catalog);
        let root = catalog.join("engines");
        let cancel = AtomicBool::new(false);
        let error = stage(
            &asset,
            &root,
            catalog,
            &build(catalog),
            &cancel,
            &mut |_| {
                cancel.store(true, Ordering::Relaxed);
            },
        )
        .unwrap_err();
        assert!(error.is::<fetch::Cancelled>());
        cancel.store(false, Ordering::Relaxed);
        asset.sha256 = "0".repeat(64);
        let error = stage(
            &asset,
            &root,
            catalog,
            &build(catalog),
            &cancel,
            &mut |_| {},
        )
        .unwrap_err();
        assert!(error.to_string().contains("checksum"));
        asset.size += 1;
        assert!(
            stage(
                &asset,
                &root,
                catalog,
                &build(catalog),
                &cancel,
                &mut |_| {}
            )
            .is_err()
        );
        asset.url = "http://example.org/unsafe".into();
        assert!(bring(&asset, &catalog.join("packed"), &cancel, &mut |_| {}).is_err());
        assert_eq!(fs::read_dir(root).unwrap().count(), 0);
    }

    #[test]
    fn existing_private_build_is_untouched() {
        let tmp = tempfile::tempdir().unwrap();
        let catalog = tmp.path();
        let asset = fixture(catalog);
        let root = catalog.join("engines");
        fs::create_dir_all(root.join(PIN)).unwrap();
        let original = root.join(PIN).join(SERVER);
        fs::write(&original, b"old").unwrap();
        stage(
            &asset,
            &root,
            catalog,
            &build(catalog),
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap();
        assert!(installed(&asset, &asset.alternate(&root)));
        assert_eq!(fs::read(original).unwrap(), b"old");
    }
}
