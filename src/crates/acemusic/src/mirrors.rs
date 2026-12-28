//! Where a download comes from. Some networks do not reach an official address, or only
//! slowly, so a file is asked for at the official address and its mirrors at once and taken
//! from the best one; the others stand by for a connection that breaks or crawls. A mirror
//! never gets a token, and what it sends is checked against the published checksum.
use crate::fetch;
use std::{
    collections::HashMap,
    env,
    io::Read,
    sync::{Mutex, OnceLock, mpsc},
    time::{Duration, Instant},
};

/// What the user asked for; saved as `download_source` in settings.json.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    /// The official address when it answers well from here, else a mirror.
    Auto,
    /// The official addresses alone.
    Official,
    /// The mirrors, and the official address only when none of them has the file.
    Mirror,
}

impl Choice {
    pub const ALL: [Choice; 3] = [Choice::Auto, Choice::Official, Choice::Mirror];

    pub fn name(self) -> &'static str {
        match self {
            Choice::Auto => "auto",
            Choice::Official => "official",
            Choice::Mirror => "mirror",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|choice| choice.name() == text)
    }

    pub fn save(self) -> anyhow::Result<()> {
        crate::settings::merge(&serde_json::json!({"download_source": self.name()}))?;
        Ok(())
    }
}

/// ACEMUSIC_DOWNLOAD_SOURCE, then the saved choice.
pub fn choice() -> Choice {
    // The tests do not depend on what the person at this computer chose.
    if cfg!(test) {
        return Choice::Auto;
    }
    env::var("ACEMUSIC_DOWNLOAD_SOURCE")
        .ok()
        .and_then(|name| Choice::parse(name.trim()))
        .or_else(|| Choice::parse(crate::settings::read()["download_source"].as_str()?))
        .unwrap_or(Choice::Auto)
}

pub const HUGGING_FACE: &str = "https://huggingface.co/";
pub const GITHUB: &str = "https://github.com/";

/// An official address and the ones that serve the same paths behind another beginning.
const SITES: [(&str, &[&str]); 4] = [
    (HUGGING_FACE, &["https://hf-mirror.com/"]),
    (
        GITHUB,
        &[
            "https://gh-proxy.com/https://github.com/",
            "https://ghproxy.net/https://github.com/",
        ],
    ),
    (
        "https://files.pythonhosted.org/",
        &[
            "https://mirrors.aliyun.com/pypi/",
            "https://pypi.tuna.tsinghua.edu.cn/",
        ],
    ),
    (
        "https://download-r2.pytorch.org/whl/",
        &[
            "https://mirrors.aliyun.com/pytorch-wheels/",
            "https://mirror.nju.edu.cn/pytorch/whl/",
        ],
    ),
];

/// One address of a file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Place {
    pub url: String,
    pub token: Option<String>,
    pub official: bool,
}

impl Place {
    pub fn official(url: impl Into<String>, token: Option<String>) -> Self {
        Place {
            url: url.into(),
            token,
            official: true,
        }
    }

    pub fn mirror(url: impl Into<String>) -> Self {
        Place {
            url: url.into(),
            token: None,
            official: false,
        }
    }

    pub fn host(&self) -> &str {
        host(&self.url)
    }
}

/// The host of an address, with its port.
pub fn host(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    rest.split('/').next().unwrap_or(rest)
}

/// Every address of an official one, itself first.
pub fn places(url: &str, token: Option<String>) -> Vec<Place> {
    let mut found = vec![Place::official(url, token)];
    for (official, mirrors) in SITES {
        if let Some(path) = url.strip_prefix(official) {
            found.extend(
                mirrors
                    .iter()
                    .map(|mirror| Place::mirror(format!("{mirror}{path}"))),
            );
        }
    }
    found
}

/// `places` in the order to try them, as the user chose.
pub fn best_first(places: Vec<Place>) -> Vec<Place> {
    arranged(places, choice(), Wish::Official)
}

/// The same for a download that cannot change places on the way.
pub fn fastest_first(places: Vec<Place>) -> Vec<Place> {
    arranged(places, choice(), Wish::Speed)
}

/// What decides between an official address and a mirror that both answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Wish {
    /// The official one, unless it takes too long: a slow download changes places later.
    Official,
    /// The fastest: another program downloads from it and cannot change places.
    Speed,
}

fn arranged(mut places: Vec<Place>, choice: Choice, wish: Wish) -> Vec<Place> {
    match choice {
        Choice::Official => places.retain(|place| place.official),
        Choice::Mirror => places.sort_by_key(|place| place.official),
        Choice::Auto if places.len() > 1 => {
            let key = key(&places, wish);
            let known = found()
                .get(&key)
                .filter(|(_, since)| since.elapsed() < REMEMBERED)
                .map(|(order, _)| order.clone());
            let order = known.unwrap_or_else(|| {
                let order = race(&places, wish);
                remember(key, order.clone());
                order
            });
            places.sort_by_key(|place| order.iter().position(|host| host == place.host()));
        }
        Choice::Auto => {}
    }
    places
}

/// Later downloads of the same places begin with the one that proved good.
pub fn prefer(places: &[Place], host: &str) {
    let mut order: Vec<String> = places.iter().map(|place| place.host().into()).collect();
    order.sort_by_key(|name| name != host);
    for wish in [Wish::Official, Wish::Speed] {
        remember(key(places, wish), order.clone());
    }
}

/// How long an answer holds: a laptop moves to another network.
const REMEMBERED: Duration = Duration::from_secs(600);
type Found = HashMap<String, (Vec<String>, Instant)>;

fn found() -> std::sync::MutexGuard<'static, Found> {
    static FOUND: OnceLock<Mutex<Found>> = OnceLock::new();
    FOUND.get_or_init(Mutex::default).lock().unwrap()
}

fn remember(key: String, order: Vec<String>) {
    found().insert(key, (order, Instant::now()));
}

/// Bytes a second of the hosts that were left for being slow.
fn paces() -> std::sync::MutexGuard<'static, HashMap<String, (f64, Instant)>> {
    static PACES: OnceLock<Mutex<HashMap<String, (f64, Instant)>>> = OnceLock::new();
    PACES.get_or_init(Mutex::default).lock().unwrap()
}

pub fn note_pace(host: &str, pace: f64) {
    paces().insert(host.into(), (pace, Instant::now()));
}

/// How slow a host was, when it was left for that a short while ago.
pub fn pace(host: &str) -> Option<f64> {
    paces()
        .get(host)
        .filter(|(_, since)| since.elapsed() < REMEMBERED)
        .map(|(pace, _)| *pace)
}

fn key(places: &[Place], wish: Wish) -> String {
    let mut hosts: Vec<&str> = places.iter().map(Place::host).collect();
    hosts.sort_unstable();
    format!("{wish:?} {}", hosts.join(" "))
}

/// What is read of the file to see how a place answers.
const TASTE: u64 = 512 * 1024;
/// How long the official address is waited for while a mirror has already answered.
const HEAD_START: Duration = Duration::from_secs(3);
const LIMIT: Duration = Duration::from_secs(10);
/// A mirror is taken for its speed when the official address needs so many times as long.
const FASTER: u32 = 3;

/// Ask every place for the beginning of the file at once; their hosts, best first.
fn race(places: &[Place], wish: Wish) -> Vec<String> {
    let (sender, receiver) = mpsc::channel();
    for (index, place) in places.iter().cloned().enumerate() {
        let sender = sender.clone();
        std::thread::spawn(move || {
            let _ = sender.send((index, taste(&place)));
        });
    }
    drop(sender);
    let start = Instant::now();
    let mut times: Vec<Option<Duration>> = vec![None; places.len()];
    let mut out = vec![false; places.len()];
    loop {
        let answered = |official| {
            places
                .iter()
                .zip(&times)
                .any(|(place, time)| place.official == official && time.is_some())
        };
        let silent = places
            .iter()
            .zip(&out)
            .all(|(place, out)| !place.official || *out);
        if answered(true) || (answered(false) && (silent || start.elapsed() >= HEAD_START)) {
            break;
        }
        let until = if answered(false) { HEAD_START } else { LIMIT };
        match receiver.recv_timeout(until.saturating_sub(start.elapsed())) {
            Ok((index, true)) => times[index] = Some(start.elapsed()),
            Ok((index, false)) => out[index] = true,
            Err(mpsc::RecvTimeoutError::Timeout) if start.elapsed() < LIMIT => {}
            Err(_) => break,
        }
    }
    let handicap = |place: &Place, time: Duration| match wish {
        Wish::Official if place.official => Duration::ZERO,
        Wish::Speed if place.official => time / FASTER,
        _ => time,
    };
    let mut order: Vec<usize> = (0..places.len()).collect();
    order.sort_by_key(|&index| {
        let time = times[index].map(|time| handicap(&places[index], time));
        // What answered, then what said nothing yet, then what refused.
        (out[index], time.is_none(), time)
    });
    order
        .into_iter()
        .map(|index| places[index].host().into())
        .collect()
}

/// Whether a place serves the beginning of the file. An official address that refuses it has
/// answered too: it needs a token, or the file does not exist.
fn taste(place: &Place) -> bool {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(LIMIT))
        .http_status_as_error(false)
        .proxy(fetch::proxy_for(&place.url))
        .build()
        .into();
    let mut request = agent
        .get(&place.url)
        .header("Range", format!("bytes=0-{}", TASTE - 1));
    if let Some(token) = &place.token {
        request = request.header("Authorization", format!("Bearer {token}"));
    }
    let Ok(response) = request.call() else {
        return false;
    };
    match response.status().as_u16() {
        200 | 206 => {
            let mut body = response.into_body().into_reader().take(TASTE);
            std::io::copy(&mut body, &mut std::io::sink()).is_ok()
        }
        401 | 403 | 404 | 416 => place.official,
        _ => false,
    }
}

/// The same text with the addresses of one site replaced, for the lists of packages that uv
/// reads: `[what to replace, with what]` for the turn-th best place of each site in it.
pub fn swaps(text: &str, turn: usize) -> Vec<[String; 2]> {
    swaps_as(text, turn, choice())
}

/// What to put in place of an official beginning at this turn, when it is a mirror's turn.
/// `sample` is a file there that says how fast the places are.
pub fn instead_of(official: &str, sample: &str, turn: usize) -> Option<String> {
    instead(official, sample, turn, choice())
}

fn instead(official: &str, sample: &str, turn: usize, choice: Choice) -> Option<String> {
    let order = arranged(places(sample, None), choice, Wish::Speed);
    let place = &order[turn.min(order.len() - 1)];
    let path = sample.strip_prefix(official)?;
    (!place.official).then(|| place.url[..place.url.len() - path.len()].to_string())
}

fn swaps_as(text: &str, turn: usize, choice: Choice) -> Vec<[String; 2]> {
    SITES
        .iter()
        // Only the packages for Windows come from elsewhere than PyPI.
        .filter(|(official, _)| cfg!(windows) || official.contains("pythonhosted"))
        .filter_map(|(official, _)| {
            // Any file of the list says how fast the places are; small ones say little.
            let url = text
                .match_indices(official)
                .map(|(at, _)| text[at..].split('"').next().unwrap_or_default())
                .find(|url| url.ends_with(".whl"))?;
            Some([official.to_string(), instead(official, url, turn, choice)?])
        })
        .collect()
}

/// How many turns there are for `swaps`.
pub fn turns() -> usize {
    match choice() {
        Choice::Official => 1,
        _ => {
            1 + SITES
                .iter()
                .map(|(_, mirrors)| mirrors.len())
                .max()
                .unwrap_or(0)
        }
    }
}

/// The index of Python packages for a `uv pip install`, when it is not the official one.
pub fn index() -> Option<&'static str> {
    // One small package that never changes stands for the rest.
    const SAMPLE: &str = "https://files.pythonhosted.org/packages/b7/ce/149a00dd41f10bc29e5921b496af8b574d8413afcd5e30dfa0ed46c2cc5e/six-1.17.0-py2.py3-none-any.whl";
    let best = arranged(places(SAMPLE, None), choice(), Wish::Speed).swap_remove(0);
    match best.host() {
        "mirrors.aliyun.com" => Some("https://mirrors.aliyun.com/pypi/simple/"),
        "pypi.tuna.tsinghua.edu.cn" => Some("https://pypi.tuna.tsinghua.edu.cn/simple/"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fetch::testing::serve;

    #[test]
    fn an_address_has_its_mirrors_and_only_the_official_one_gets_the_token() {
        let found = places(
            "https://huggingface.co/a/b/resolve/main/c%20d",
            Some("secret".into()),
        );
        assert_eq!(
            found.iter().map(|p| p.url.as_str()).collect::<Vec<_>>(),
            [
                "https://huggingface.co/a/b/resolve/main/c%20d",
                "https://hf-mirror.com/a/b/resolve/main/c%20d"
            ]
        );
        assert_eq!(found[0].token.as_deref(), Some("secret"));
        assert!(found[1..].iter().all(|place| place.token.is_none()));
        assert_eq!(places("https://example.org/x", None).len(), 1);
        assert_eq!(
            places("https://github.com/a/b/releases/download/1/c.zip", None)[1].url,
            "https://gh-proxy.com/https://github.com/a/b/releases/download/1/c.zip"
        );
        assert_eq!(
            host("https://gh-proxy.com/https://github.com/a"),
            "gh-proxy.com"
        );
    }

    #[test]
    fn the_choice_of_the_user_comes_before_any_test() {
        let given = places("https://github.com/nobody/asks/this", None);
        let hosts = |choice| {
            arranged(given.clone(), choice, Wish::Official)
                .iter()
                .map(|place| place.host().to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(hosts(Choice::Official), ["github.com"]);
        assert_eq!(
            hosts(Choice::Mirror),
            ["gh-proxy.com", "ghproxy.net", "github.com"]
        );
        for choice in Choice::ALL {
            assert_eq!(Choice::parse(choice.name()), Some(choice));
        }
        assert_eq!(Choice::parse("elsewhere"), None);
    }

    #[test]
    fn the_official_address_wins_when_it_answers() {
        let body = vec![7u8; 1000];
        let slow = serve(body.clone(), Duration::from_millis(400), 200);
        let quick = serve(body, Duration::ZERO, 200);
        let places = [
            Place::official(format!("{slow}/f"), None),
            Place::mirror(format!("{quick}/f")),
        ];
        assert_eq!(race(&places, Wish::Official)[0], places[0].host());
        // For a program that cannot change places, a much faster mirror is worth it.
        assert_eq!(race(&places, Wish::Speed)[0], places[1].host());
    }

    #[test]
    fn a_mirror_wins_when_the_official_address_is_silent_or_broken() {
        let body = vec![7u8; 1000];
        let mirror = serve(body.clone(), Duration::ZERO, 200);
        let broken = serve(body.clone(), Duration::ZERO, 503);
        let begun = Instant::now();
        let places = [
            Place::official(format!("{broken}/f"), None),
            Place::mirror(format!("{mirror}/f")),
        ];
        assert_eq!(race(&places, Wish::Official)[0], places[1].host());
        assert!(begun.elapsed() < HEAD_START, "a refusal is not waited for");
        let silent = serve(body, Duration::from_secs(6), 200);
        let places = [
            Place::official(format!("{silent}/f"), None),
            Place::mirror(format!("{mirror}/f")),
        ];
        assert_eq!(race(&places, Wish::Official)[0], places[1].host());
        assert!(begun.elapsed() < LIMIT);
    }

    #[test]
    fn a_mirror_without_the_file_comes_last() {
        let body = vec![7u8; 1000];
        let private = serve(body.clone(), Duration::from_millis(200), 401);
        let missing = serve(body, Duration::ZERO, 404);
        let places = [
            Place::mirror(format!("{missing}/f")),
            Place::official(format!("{private}/f"), None),
        ];
        assert_eq!(race(&places, Wish::Official)[0], places[1].host());
    }

    #[test]
    fn the_list_of_packages_is_pointed_at_a_mirror() {
        let lock = r#"url = "https://files.pythonhosted.org/packages/aa/bb/cc/x-1-py3-none-any.whl", hash = "sha256:1""#;
        assert!(swaps_as(lock, 0, Choice::Official).is_empty());
        let swap = |turn| swaps_as(lock, turn, Choice::Mirror);
        assert_eq!(swap(0)[0][1], "https://mirrors.aliyun.com/pypi/");
        assert_eq!(swap(1)[0][1], "https://pypi.tuna.tsinghua.edu.cn/");
        assert!(swap(2).is_empty(), "the official address in the end");
        assert!(swap(9).is_empty());
    }
}
