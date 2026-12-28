//! Music videos from the command line. The film is drawn and encoded by a browser, as on the page:
//! one with no window when Chrome, Edge, Chromium or Brave is here, the usual browser otherwise.
use super::*;
use crate::browser::{browsers, hidden};
use std::process::{Command, Stdio};

/// The themes of src/web/visuals-themes.js, in the order of the page.
pub(crate) const THEMES: [&str; 41] = [
    "fflow",
    "ball",
    "digits",
    "path",
    "mirror",
    "orbit",
    "term",
    "still",
    "gallery",
    "blocks",
    "xmas",
    "city",
    "rain",
    "train",
    "lantern",
    "pixel",
    "jelly",
    "aurora",
    "dunes",
    "ocean",
    "ripple",
    "clouds",
    "fire",
    "flower",
    "galaxy",
    "blackhole",
    "tunnel",
    "rhythm",
    "record",
    "cassette",
    "piano",
    "synth",
    "radio",
    "pads",
    "scope",
    "liquid",
    "crystal",
    "glass",
    "kaleido",
    "paper",
    "ink",
];
/// A browser that has said nothing for so long is not drawing.
const SILENT: Duration = Duration::from_secs(120);
/// It says that it is there as soon as its page is open.
const OPENING: Duration = Duration::from_secs(45);

fn open(address: &str) -> Result<()> {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else {
        Command::new("xdg-open")
    };
    let status = command
        .arg(address)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    if !status.is_ok_and(|status| status.success()) {
        bail!("Open this address in a browser: {address}");
    }
    Ok(())
}

impl Client<'_> {
    pub(super) fn video(&self) -> Result<()> {
        if self.flag("list") {
            return self.emit(&json!({"themes": THEMES.as_slice()}), THEMES.join("\n"));
        }
        self.service.for_media(self.quiet)?;
        let key = self.song_id(self.required("song"))?;
        let song = self.get(&format!("/api/sessions/{key}"))?;
        if !["complete", "stopped"].contains(&string(&song["status"])) {
            bail!("The song is not finished yet");
        }
        let themes: Vec<&str> = self
            .option("themes")
            .map(|list| {
                list.split(',')
                    .map(str::trim)
                    .filter(|name| !name.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        if let Some(unknown) = themes.iter().find(|name| !THEMES.contains(name)) {
            bail!("Unknown theme '{unknown}'. `acemusic video --list` shows them.");
        }
        let title = string(&song["song"]["title"]);
        let output = match self.option("output") {
            Some(path) => path.to_owned(),
            None => {
                let name: String = title
                    .chars()
                    .map(|c| {
                        if "\\/:*?\"<>|".contains(c) || c.is_control() {
                            ' '
                        } else {
                            c
                        }
                    })
                    .collect();
                let name = name.trim().trim_start_matches('.');
                format!(
                    "{}.mp4",
                    if name.is_empty() {
                        short(&key)
                    } else {
                        name.to_owned()
                    }
                )
            }
        };
        let route = format!("/api/sessions/{key}/video");
        let run = format!("{:016x}", rand::random::<u64>());
        let mut query = url::form_urlencoded::Serializer::new(String::new());
        query
            .append_pair("song", &key)
            .append_pair("run", &run)
            .append_pair("themes", &themes.join(","));
        for name in ["ratio", "length", "quality", "fps", "style"] {
            if let Some(value) = self.option(name) {
                query.append_pair(name, value);
            }
        }
        if self.flag("clips") {
            let made = self.get(&format!("/api/sessions/{key}/pictures"))?;
            let clips = made["pictures"].as_array();
            if !clips.is_some_and(|list| list.iter().any(|one| one["kind"] == "video")) {
                bail!(
                    "This song has no clips yet. Make some with `acemusic picture {} --video`.",
                    short(&key)
                );
            }
            query.append_pair("clips", "1");
        }
        if self.flag("no-title") {
            query.append_pair("title", "0");
        }
        let address = self
            .service
            .address(&format!("/make-video.html?{}", query.finish()));
        let browser = browsers().into_iter().find(|path| path.is_file());
        let _window = match &browser {
            Some(browser) => Some(hidden(browser, &address)?),
            None => {
                self.say("No Chrome or Edge was found; keep the browser window that opens until the video is done");
                open(&address)?;
                None
            }
        };
        self.say("Reading the song");
        let (mut heard, mut last, mut told) = (Instant::now(), Value::Null, -1);
        let bytes = loop {
            if interrupted() {
                bail!(Interrupted);
            }
            thread::sleep(Duration::from_millis(400));
            let state = self.get(&format!("{route}?info=1&run={run}"))?["making"].clone();
            if let Some(error) = state["error"].as_str() {
                bail!("The video could not be made: {error}");
            }
            if let Some(bytes) = state["finished"].as_u64() {
                break bytes;
            }
            if state != last {
                last = state;
                heard = Instant::now();
                let percent = (last["done"].as_f64().unwrap_or(0.0) * 10.0) as i64 * 10;
                if percent > told {
                    told = percent;
                    self.say(format!("Drawing: {percent}%"));
                }
            } else if heard.elapsed() > if last.is_null() { OPENING } else { SILENT } {
                bail!(
                    "The browser stopped answering. Make the video on the page instead: {}",
                    self.service.address(&format!("/#video={key}"))
                );
            }
        };
        let path = Path::new(&output);
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            fs::create_dir_all(parent)?;
        }
        let partial = path.with_extension(format!("{run}.partial"));
        let saved = fs::File::create(&partial)
            .map_err(anyhow::Error::from)
            .and_then(|mut file| self.service.download(&route, &mut file))
            .and_then(|()| Ok(fs::rename(&partial, path)?));
        if let Err(error) = saved {
            let _ = fs::remove_file(&partial);
            return Err(error.context(format!("Cannot write {output}")));
        }
        self.emit(
            &json!({"id": key, "title": title, "file": output, "bytes": bytes}),
            &output,
        )
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_themes_are_those_of_the_page() {
        let source = include_str!("../../../../web/visuals-themes.js");
        let list = source
            .split_once("export const THEMES = [")
            .unwrap()
            .1
            .split_once("];")
            .unwrap()
            .0;
        let page: Vec<&str> = list
            .lines()
            .filter_map(|line| line.trim().strip_prefix("theme(\"")?.split('"').next())
            .collect();
        assert_eq!(page, super::THEMES);
    }
}
