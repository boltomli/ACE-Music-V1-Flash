//! Whether a newer release is published, for the command line, the service and the desktop.
//!
//! The release holds `latest.json`, the manifest the desktop's updater installs from
//! (`src/tools/write_update_manifest.py`); its `version` is the newest release. A release
//! published before the manifest existed is found through GitHub's latest-release API.
//! The request carries nothing about this computer, and `check_updates: false` in the
//! settings file stops the automatic checks. `auto_download_updates: true` lets the desktop
//! client download a release it finds by itself and install it when nothing is generating
//! or when it quits; it is off unless the user turns it on.
use crate::mirrors;
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{sync::Mutex, time::Duration};

/// The repository releases are published in.
pub const REPOSITORY: &str = "ACE-Music/ACE-Music-V1-Flash";
/// The settings field that turns the check at start on (missing: on) or off.
pub const AUTO: &str = "check_updates";
/// The settings field that lets the desktop client download a new release by itself
/// (missing: off).
pub const AUTO_DOWNLOAD: &str = "auto_download_updates";
/// The settings field naming a version the user chose to skip.
pub const SKIPPED: &str = "skipped_update";
/// This program's version.
pub const CURRENT: &str = env!("CARGO_PKG_VERSION");

/// Where the manifest is read: `ACEMUSIC_UPDATE_URL` when set (a test server, a mirror),
/// else the latest release's `latest.json`.
pub fn manifest_url() -> String {
    std::env::var("ACEMUSIC_UPDATE_URL")
        .ok()
        .filter(|url| !url.trim().is_empty())
        .unwrap_or_else(|| {
            format!("https://github.com/{REPOSITORY}/releases/latest/download/latest.json")
        })
}

/// The page of a release, for people who install by hand.
pub fn release_page(version: &str) -> String {
    format!(
        "https://github.com/{REPOSITORY}/releases/tag/v{}",
        version.trim_start_matches('v')
    )
}

/// Whether the automatic check is on: it is unless the settings turn it off.
pub fn automatic(settings: &Value) -> bool {
    settings[AUTO] != false
}

/// Whether the desktop client may download a release it finds without asking first.
pub fn auto_download(settings: &Value) -> bool {
    settings[AUTO_DOWNLOAD] == true
}

/// The numeric parts of a version ("v0.2.10" is 0, 2, 10). A pre-release suffix
/// ("0.2.0-rc.1") is dropped; a version without numbers is refused.
fn parts(version: &str) -> Option<Vec<u64>> {
    let core = version.trim().trim_start_matches('v');
    let core = core.split(['-', '+']).next()?;
    let parts: Option<Vec<u64>> = core.split('.').map(|part| part.parse().ok()).collect();
    parts.filter(|parts| !parts.is_empty())
}

/// Whether `latest` is a newer version than `current`.
pub fn newer(latest: &str, current: &str) -> bool {
    match (parts(latest), parts(current)) {
        (Some(mut latest), Some(mut current)) => {
            let width = latest.len().max(current.len());
            latest.resize(width, 0);
            current.resize(width, 0);
            latest > current
        }
        _ => false,
    }
}

/// What a check found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Found {
    /// The newest published version, without a leading "v".
    pub version: String,
    /// The release notes, when the manifest has them.
    pub notes: Option<String>,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(8)))
        .http_status_as_error(false)
        .proxy(crate::fetch::proxy())
        .user_agent(format!("acemusic/{CURRENT}"))
        .build()
        .into()
}

/// The manifest's addresses, best first: GitHub's own and its mirrors. The updater checks the
/// signature of what the manifest names, so a mirror cannot hand out a version of its own.
pub fn manifest_urls() -> Vec<String> {
    mirrors::fastest_first(mirrors::places(&manifest_url(), None))
        .into_iter()
        .map(|place| place.url)
        .collect()
}

fn read_json(url: &str) -> Result<Option<Value>> {
    let mut response = agent()
        .get(url)
        .header("Accept", "application/json")
        .call()
        .with_context(|| format!("Could not reach {url}"))?;
    match response.status().as_u16() {
        200 => {
            Ok(Some(response.body_mut().read_json().with_context(
                || format!("{url} did not answer with JSON"),
            )?))
        }
        404 => Ok(None),
        status => bail!("{url} answered HTTP {status}"),
    }
}

/// The version a manifest or a GitHub release names.
fn parse(answer: &Value) -> Result<Found> {
    let version = answer["version"]
        .as_str()
        .or_else(|| answer["tag_name"].as_str())
        .context("The release names no version")?
        .trim()
        .trim_start_matches('v')
        .to_string();
    if parts(&version).is_none() {
        bail!("The release names an unreadable version {version}");
    }
    let notes = answer["notes"]
        .as_str()
        .or_else(|| answer["body"].as_str())
        .map(str::trim)
        .filter(|notes| !notes.is_empty())
        .map(str::to_owned);
    Ok(Found { version, notes })
}

/// Ask which version is the newest: the manifest, else (when the release has none) GitHub's
/// latest release. A failure says why; only the mirrors are asked after it.
pub fn latest() -> Result<Found> {
    let url = manifest_url();
    let mut failure = None;
    for url in manifest_urls() {
        match read_json(&url) {
            Ok(Some(manifest)) => return parse(&manifest),
            Ok(None) => failure = None,
            Err(error) => {
                failure.get_or_insert(error);
                continue;
            }
        }
        break;
    }
    if let Some(error) = failure {
        return Err(error);
    }
    if std::env::var_os("ACEMUSIC_UPDATE_URL").is_some() {
        bail!("{url} was not found");
    }
    let api = format!("https://api.github.com/repos/{REPOSITORY}/releases/latest");
    parse(&read_json(&api)?.context("No release is published yet")?)
}

/// The last check this process made, so that pages opened again do not ask again.
static LAST: Mutex<Option<Value>> = Mutex::new(None);

/// What a check found, as the service and `acemusic update --json` report it.
fn report(found: &Result<Found>) -> Value {
    match found {
        Ok(found) => json!({
            "latest": found.version,
            "available": newer(&found.version, CURRENT),
            "notes": found.notes,
            "url": release_page(&found.version),
            "error": null,
        }),
        Err(error) => json!({
            "latest": null,
            "available": false,
            "notes": null,
            "url": null,
            "error": format!("{error:#}"),
        }),
    }
}

/// Check now and remember the answer for [`status`].
pub fn check() -> Value {
    let checked = report(&latest());
    *LAST.lock().unwrap() = Some(checked);
    status()
}

/// The version, the saved choices and the last check of this process (`checked: false`
/// before any), without asking the network.
pub fn status() -> Value {
    let settings = crate::settings::read();
    let mut status = json!({
        "current": CURRENT,
        "auto": automatic(&settings),
        "auto_download": auto_download(&settings),
        "skipped": settings[SKIPPED].as_str(),
        "checked": false,
    });
    if let Some(last) = LAST.lock().unwrap().as_ref() {
        status["checked"] = json!(true);
        for (key, value) in last.as_object().into_iter().flatten() {
            status[key] = value.clone();
        }
    }
    status
}

/// Save the choices a client sends: `auto` and `auto_download` (true or false) and `skip`
/// (a version, or null to forget a skipped one). Unknown fields are refused.
pub fn save_choices(choices: &Value) -> Result<()> {
    let fields = choices
        .as_object()
        .context("The update choices must be an object")?;
    let mut saved = serde_json::Map::new();
    for (name, value) in fields {
        match name.as_str() {
            "auto" => {
                let auto = value.as_bool().context("auto must be true or false")?;
                saved.insert(AUTO.into(), json!(auto));
            }
            "auto_download" => {
                let enabled = value
                    .as_bool()
                    .context("auto_download must be true or false")?;
                saved.insert(AUTO_DOWNLOAD.into(), json!(enabled));
            }
            "skip" => {
                if !(value.is_null() || value.as_str().and_then(parts).is_some()) {
                    bail!("skip must be a version or null");
                }
                saved.insert(SKIPPED.into(), value.clone());
            }
            "check" => {}
            _ => bail!("Unknown update choice {name}"),
        }
    }
    crate::settings::merge(&Value::Object(saved))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_by_number() {
        assert!(newer("0.2.0", "0.1.0"));
        assert!(newer("v0.10.0", "0.9.9"));
        assert!(newer("1.0", "0.9.9"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("0.1", "0.1.0"));
        assert!(!newer("0.0.9", "0.1.0"));
        // A pre-release counts as its release; nonsense is never newer.
        assert!(newer("0.2.0-rc.1", "0.1.0"));
        assert!(!newer("latest", "0.1.0"));
    }

    #[test]
    fn manifests_and_github_releases_name_their_version() {
        let manifest = json!({"version": "0.2.0", "notes": "Faster", "platforms": {}});
        assert_eq!(
            parse(&manifest).unwrap(),
            Found {
                version: "0.2.0".into(),
                notes: Some("Faster".into())
            }
        );
        let release = json!({"tag_name": "v0.3.1", "body": ""});
        assert_eq!(parse(&release).unwrap().version, "0.3.1");
        assert_eq!(parse(&release).unwrap().notes, None);
        assert!(parse(&json!({"tag_name": "nightly"})).is_err());
    }

    #[test]
    fn downloading_by_itself_is_off_unless_turned_on() {
        assert!(!auto_download(&json!({})));
        assert!(!auto_download(&json!({AUTO_DOWNLOAD: false})));
        assert!(!auto_download(&json!({AUTO_DOWNLOAD: "yes"})));
        assert!(auto_download(&json!({AUTO_DOWNLOAD: true})));
        // Checking at start stays on by default, downloading does not.
        assert!(automatic(&json!({})));
    }

    #[test]
    fn a_report_says_whether_to_update() {
        let found = Ok(Found {
            version: "999.0.0".into(),
            notes: None,
        });
        let report = report(&found);
        assert_eq!(report["available"], true);
        assert_eq!(
            report["url"],
            format!("https://github.com/{REPOSITORY}/releases/tag/v999.0.0")
        );
        let failed = super::report(&Err(anyhow::anyhow!("offline")));
        assert_eq!(failed["available"], false);
        assert_eq!(failed["error"], "offline");
    }
}
