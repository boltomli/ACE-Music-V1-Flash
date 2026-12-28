//! What a song's picture shows when its maker says nothing: written scenes and styles,
//! chosen from the song's own words. No language model is involved.
//!
//! The lyrics never go into the prompt: every model tried paints the lines it is given onto
//! the picture, misspelled. They only choose the scene.
use serde::Deserialize;
use std::{collections::BTreeMap, sync::LazyLock};

#[derive(Deserialize)]
struct Library {
    styles: BTreeMap<String, String>,
    genres: Vec<Genre>,
    moods: Vec<Mood>,
    themes: Vec<Theme>,
    any: Vec<Scene>,
}

#[derive(Deserialize)]
struct Genre {
    style: String,
    words: Vec<String>,
}

#[derive(Deserialize)]
struct Mood {
    text: String,
    words: Vec<String>,
}

#[derive(Deserialize)]
struct Theme {
    #[cfg_attr(not(test), allow(dead_code))]
    id: String,
    words: Vec<String>,
    scenes: Vec<Scene>,
}

#[derive(Deserialize, Debug, PartialEq)]
pub struct Scene {
    pub en: String,
    pub zh: String,
}

static LIBRARY: LazyLock<Library> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../assets/picture-scenes.json")).expect("the scenes")
});

/// The styles in the order the page shows them.
pub const STYLES: [&str; 12] = [
    "photo",
    "film",
    "oil",
    "watercolor",
    "ink",
    "anime",
    "poster",
    "riso",
    "collage",
    "clay",
    "render",
    "neon",
];

/// How often `words` occur in `text`. A Latin word counts from a word's beginning, so that
/// "star" is found in "stars" and not in "mustard"; scripts without spaces match anywhere.
fn count(text: &str, words: &[String]) -> usize {
    words
        .iter()
        .map(|word| {
            text.match_indices(word.as_str())
                .filter(|(at, _)| {
                    !word.starts_with(|c: char| c.is_ascii_alphabetic())
                        || !text[..*at]
                            .chars()
                            .next_back()
                            .is_some_and(char::is_alphanumeric)
                })
                .count()
        })
        .sum()
}

/// The style that suits a song, from the genre its description names.
pub fn style_for(caption: &str) -> &'static str {
    let caption = caption.to_lowercase();
    LIBRARY
        .genres
        .iter()
        .find(|genre| count(&caption, &genre.words) > 0)
        .map_or("photo", |genre| genre.style.as_str())
}

/// A scene for the song. `turn` moves on to the next one: first through the theme its words
/// speak of most, then through the scenes that suit any song.
pub fn suggest(title: &str, caption: &str, lyrics: &str, turn: usize) -> &'static Scene {
    let (title, caption, lyrics) = (
        title.to_lowercase(),
        caption.to_lowercase(),
        lyrics.to_lowercase(),
    );
    let score = |theme: &Theme| {
        4 * count(&title, &theme.words)
            + count(&caption, &theme.words)
            + count(&lyrics, &theme.words)
    };
    let mut best: Option<(&Theme, usize)> = None;
    for theme in &LIBRARY.themes {
        let points = score(theme);
        if points > best.map_or(0, |(_, most)| most) {
            best = Some((theme, points));
        }
    }
    let scenes: Vec<_> = best
        .into_iter()
        .flat_map(|(theme, _)| &theme.scenes)
        .chain(&LIBRARY.any)
        .collect();
    // Two songs about the sea do not start with the same picture.
    let start = title.chars().map(|c| c as usize).sum::<usize>();
    match best {
        Some((theme, _)) if turn % scenes.len() < theme.scenes.len() => {
            scenes[(start + turn) % theme.scenes.len()]
        }
        _ => scenes[turn % scenes.len()],
    }
}

/// `count` different scenes that follow the song from beginning to end: each comes from the
/// part of the lyrics it stands for, or from the whole song where that part names nothing.
pub fn along(title: &str, caption: &str, lyrics: &str, count: usize) -> Vec<&'static Scene> {
    let lines: Vec<&str> = lyrics
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('['))
        .collect();
    let mut chosen: Vec<&'static Scene> = Vec::new();
    for part in 0..count {
        let words = lines[lines.len() * part / count..lines.len() * (part + 1) / count].join("\n");
        let own = LIBRARY.themes.iter().any(|theme| count_in(&words, theme));
        let next = |turn| {
            if own {
                suggest("", "", &words, turn)
            } else {
                suggest(title, caption, lyrics, turn)
            }
        };
        // Every theme is followed by the general scenes, so there are always unused ones left.
        if let Some(scene) = (0..LIBRARY.any.len() + 8)
            .map(next)
            .find(|scene| !chosen.contains(scene))
        {
            chosen.push(scene);
        }
    }
    chosen
}

fn count_in(text: &str, theme: &Theme) -> bool {
    count(&text.to_lowercase(), &theme.words) > 0
}

/// The whole prompt: style, scene, the mood the description names, and the framing.
pub fn compose(style: &str, scene: &str, caption: &str) -> Option<String> {
    let start = described(style, scene, caption)?;
    Some(format!(
        "{start} One clear subject, strong composition, plenty of depth, \
         the picture fills the whole frame."
    ))
}

/// The prompt for a clip: the same words, and what moves. `turn` changes the camera.
pub fn compose_clip(style: &str, scene: &str, caption: &str, turn: usize) -> Option<String> {
    const CAMERA: [&str; 4] = [
        "The camera pushes in slowly",
        "The camera glides sideways past the scene",
        "The camera rises slowly over the scene",
        "The camera circles the subject slowly",
    ];
    let start = described(style, scene, caption)?;
    let camera = CAMERA[turn % CAMERA.len()];
    Some(format!(
        "{start} One continuous shot. {camera}; the light, the air and everything loose in the \
         scene keep moving naturally."
    ))
}

fn described(style: &str, scene: &str, caption: &str) -> Option<String> {
    let style = LIBRARY.styles.get(style)?;
    let caption = caption.to_lowercase();
    let mood = LIBRARY
        .moods
        .iter()
        .map(|mood| (count(&caption, &mood.words), mood))
        .rev()
        .max_by_key(|(points, _)| *points)
        .filter(|(points, _)| *points > 0)
        .map(|(_, mood)| format!(" The mood is {}.", mood.text))
        .unwrap_or_default();
    let scene = scene.trim().trim_end_matches(['.', '。']);
    Some(format!("{style}. {scene}.{mood}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_library_is_complete() {
        assert_eq!(LIBRARY.styles.len(), STYLES.len());
        for style in STYLES {
            assert!(compose(style, "A tree", "").is_some());
        }
        for genre in &LIBRARY.genres {
            assert!(STYLES.contains(&genre.style.as_str()));
        }
        let mut seen = std::collections::BTreeSet::new();
        for theme in &LIBRARY.themes {
            assert!(seen.insert(&theme.id));
            assert!(theme.words.iter().all(|word| *word == word.to_lowercase()));
        }
        assert!(compose("nothing", "A tree", "").is_none());
    }

    #[test]
    fn a_song_is_shown_by_what_it_sings_about() {
        let sea = LIBRARY.themes.iter().find(|t| t.id == "sea").unwrap();
        assert!(
            sea.scenes
                .contains(suggest("海边", "民谣", "浪花打在沙滩上", 0))
        );
        let rain = LIBRARY.themes.iter().find(|t| t.id == "rain").unwrap();
        assert!(
            rain.scenes
                .contains(suggest("Umbrella weather", "pop", "", 0))
        );
        // "mustard" is not a star.
        assert!(LIBRARY.any.contains(suggest("Mustard", "", "", 0)));
    }

    #[test]
    fn asking_again_gives_another_scene_until_all_are_seen() {
        let seen: Vec<_> = (0..10)
            .map(|n| suggest("海", "", "", n).en.as_str())
            .collect();
        let unique: std::collections::BTreeSet<_> = seen.iter().collect();
        assert_eq!(unique.len(), 10);
    }

    #[test]
    fn scenes_follow_the_lyrics_and_never_repeat() {
        let lyrics = "[verse]\n大雨落下\n雨伞\n[chorus]\n大海的浪\n海边\n[bridge]\n啦啦啦\n啦啦";
        let scenes = along("", "", lyrics, 3);
        let theme = |id: &str| &LIBRARY.themes.iter().find(|t| t.id == id).unwrap().scenes;
        assert!(theme("rain").contains(scenes[0]) && theme("sea").contains(scenes[1]));
        for (title, words) in [("", ""), ("海", lyrics)] {
            let scenes = along(title, "", words, 8);
            assert_eq!(scenes.len(), if title.is_empty() { 6 } else { 8 });
        }
    }

    #[test]
    fn the_prompt_follows_the_description_and_carries_no_lyrics() {
        assert_eq!(style_for("Lo-fi hip hop, warm"), "film");
        assert_eq!(style_for("古风女声"), "ink");
        assert_eq!(style_for(""), "photo");
        let prompt = compose("oil", "A ship。", "a sad and lonely ballad").unwrap();
        assert!(prompt.contains("A ship. The mood is wistful and quiet."));
    }
}
