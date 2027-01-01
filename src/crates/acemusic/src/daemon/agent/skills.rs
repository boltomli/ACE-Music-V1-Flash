//! The assistant's skills: guides on one kind of work each, which it reads when it needs one. The
//! texts are in `assets/assistant/skills`; a new one is a file there and a line in `FILES`.
use super::{Desk, Done, Sight};
use crate::daemon::own_skills;
use acemusic::language::Model;
use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::sync::LazyLock;

macro_rules! file {
    ($name:literal) => {
        include_str!(concat!("../../../assets/assistant/skills/", $name, ".md"))
    };
}

const FILES: [&str; 9] = [
    file!("songwriting"),
    file!("covers-and-remixes"),
    file!("voices-and-stems"),
    file!("artwork-and-clips"),
    file!("music-video"),
    file!("film-editing"),
    file!("film-steps"),
    file!("models"),
    file!("troubleshooting"),
];

struct Skill {
    name: &'static str,
    /// When to read it, in the words of the index.
    about: &'static str,
    /// The models it is for: `large`, `small`, or all of them.
    whose: Option<&'static str>,
    text: &'static str,
}

impl Skill {
    fn read(file: &'static str) -> Option<Self> {
        let (head, text) = file.strip_prefix("---\n")?.split_once("\n---\n")?;
        let field = |name: &str| {
            head.lines()
                .filter_map(|line| line.split_once(": "))
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value)
        };
        Some(Self {
            name: field("name")?,
            about: field("description")?,
            whose: field("for"),
            text: text.trim(),
        })
    }
}

static SKILLS: LazyLock<Vec<Skill>> = LazyLock::new(|| {
    FILES
        .iter()
        .map(|file| Skill::read(file).expect("every guide begins with its name and description"))
        .collect()
});

/// The heading of a guide.
pub(super) fn title(name: &str) -> Option<&'static str> {
    let skill = SKILLS.iter().find(|skill| skill.name == name)?;
    skill.text.lines().next()?.strip_prefix("# ")
}

/// Whether a model has a small window and tools of one step each: those of this computer.
pub(super) fn small(model: &Model) -> bool {
    model.small()
}

fn fitting(model: &Model) -> impl Iterator<Item = &'static Skill> {
    let own = if small(model) { "small" } else { "large" };
    SKILLS
        .iter()
        .filter(move |skill| skill.whose.is_none_or(|whose| whose == own))
}

/// The guides a model can read, each with when to do so.
pub(super) fn index(model: &Model) -> String {
    fitting(model)
        .map(|skill| format!("- {}: {}", skill.name, skill.about))
        .collect::<Vec<_>>()
        .join("\n")
}

/// The skills the user has added, for a model that is not told of them by pi. Only what each is
/// for: the rest is read when it is needed.
pub(super) fn added() -> String {
    let all = own_skills::all();
    if all.is_empty() {
        return String::new();
    }
    let lines = all.iter().map(|skill| {
        format!(
            "- {}: {}",
            skill.name,
            skill.about.chars().take(300).collect::<String>()
        )
    });
    format!(
        "\n\nSkills the user has added. When a wish matches one, read it with read_skill before you begin, and follow it.\n{}",
        lines.collect::<Vec<_>>().join("\n")
    )
}

fn read_skill(names: Vec<&str>, own: &[String]) -> Value {
    let all: Vec<_> = names
        .into_iter()
        .chain(own.iter().map(|name| &**name))
        .collect();
    let mut fields = json!({"name": {"type": "string", "enum": all}});
    let mut about = "Read one of your guides. The instructions say when to read which.";
    if !own.is_empty() {
        about = "Read one of your guides, or a skill the user has added. The instructions say when to read which. A long one comes in parts.";
        fields["file"] =
            json!({"type": "string", "description": "One of the other files of an added skill"});
        fields["part"] = json!({"type": "integer", "minimum": 1});
    }
    super::tool("read_skill", about, &["name"], fields)
}

pub(super) fn tools(_sight: &Sight, model: &Model) -> Vec<Value> {
    let own: Vec<_> = own_skills::all()
        .into_iter()
        .map(|skill| skill.name)
        .collect();
    vec![read_skill(
        fitting(model).map(|skill| skill.name).collect(),
        &own,
    )]
}

#[cfg(test)]
pub(super) fn every_tool() -> Vec<Value> {
    vec![read_skill(
        SKILLS.iter().map(|skill| skill.name).collect(),
        &["one".into()],
    )]
}

pub(super) fn has(name: &str) -> bool {
    name == "read_skill"
}

pub(super) fn call(_desk: &dyn Desk, _name: &str, given: Value) -> Result<Done> {
    let name = given["name"].as_str().unwrap_or_default();
    let file = given["file"].as_str().unwrap_or_default();
    let part = given["part"].as_u64().unwrap_or(1) as usize;
    let own = match title(name) {
        Some(_) => None,
        None => own_skills::text(name, file, part)?,
    };
    let told = own.map_or_else(|| text(name).map(String::from), Ok)?;
    Ok(Done {
        told: json!(told),
        ..Done::default()
    })
}

fn text(name: &str) -> Result<&'static str> {
    let skill = SKILLS.iter().find(|skill| skill.name == name);
    Ok(skill
        .with_context(|| {
            let names: Vec<_> = SKILLS.iter().map(|skill| skill.name).collect();
            format!("There is no guide '{name}'. There are {}", names.join(", "))
        })?
        .text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        client::THEMES,
        daemon::{agent, film_tools, project_edits, song_words},
    };
    use acemusic::{llama, pictures};
    use std::{collections::BTreeSet, fs, path::Path};

    fn large() -> Model {
        Model::of_pi(&json!({"provider": "far", "id": "away"}), None).unwrap()
    }

    fn home() -> Model {
        Model::own("near", "Near".into(), 0)
    }

    /// The blocks of a guide in one language of code.
    fn blocks<'a>(text: &'a str, language: &str) -> Vec<&'a str> {
        text.split(&format!("```{language}\n"))
            .skip(1)
            .map(|rest| rest.split("```").next().unwrap())
            .collect()
    }

    /// The words of a text that look like the name of a tool: with an underscore and in small
    /// letters, unless they stand in quotes as the field of one.
    fn tools_named(text: &str) -> BTreeSet<&str> {
        text.split(|c: char| !(c.is_ascii_alphanumeric() || "_'\"".contains(c)))
            .filter(|word| word.contains('_') && !word.contains(['\'', '"']))
            .collect()
    }

    #[test]
    fn every_guide_is_compiled_in_and_says_when_to_read_it() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/assistant/skills");
        let files: BTreeSet<String> = fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        let names = SKILLS.iter().map(|skill| format!("{}.md", skill.name));
        assert_eq!(files, names.collect());
        for skill in SKILLS.iter() {
            assert!(
                ["Before", "When"].contains(&skill.about.split(' ').next().unwrap()),
                "{}",
                skill.name
            );
            assert!(skill.about.len() < 180, "{}", skill.name);
            assert!(matches!(skill.whose, None | Some("large" | "small")));
        }
    }

    #[test]
    fn a_guide_fits_into_the_answer_of_a_tool() {
        for skill in SKILLS.iter() {
            let words = skill.text.split_whitespace().count();
            assert!(words <= 900, "{} has {words} words", skill.name);
            let letters = skill.text.chars().count();
            assert!(letters <= 6_000, "{} has {letters} letters", skill.name);
        }
    }

    #[test]
    fn a_model_is_offered_the_guides_that_fit_its_tools() {
        let (far, near) = (index(&large()), index(&home()));
        assert!(far.contains("- film-editing: ") && !far.contains("film-steps"));
        assert!(near.contains("- film-steps: ") && !near.contains("film-editing"));
        for (model, index) in [(large(), far), (home(), near)] {
            let tools = tools(&Sight::default(), &model);
            let names = tools[0]["inputSchema"]["properties"]["name"]["enum"].clone();
            let names = names.as_array().unwrap();
            assert_eq!(names.len(), SKILLS.len() - 1);
            assert_eq!(names.len(), index.lines().count());
            for name in names {
                assert!(text(name.as_str().unwrap()).unwrap().starts_with("# "));
            }
        }
        let wrong = text("cooking").unwrap_err().to_string();
        assert!(wrong.contains("songwriting"), "{wrong}");
    }

    #[test]
    fn the_guides_and_the_rules_name_only_tools_that_there_are() {
        let tools = agent::every_tool();
        let here = tools.iter().filter_map(|tool| tool["name"].as_str());
        let known: BTreeSet<&str> = here.collect();
        let texts = SKILLS
            .iter()
            .map(|skill| (skill.name, skill.text))
            .chain(super::super::prompt::TEXTS);
        let unknown: Vec<_> = texts
            .flat_map(|(name, text)| tools_named(text).into_iter().map(move |tool| (tool, name)))
            .filter(|(tool, _)| !known.contains(tool))
            .collect();
        assert!(unknown.is_empty(), "{unknown:?}");
    }

    #[test]
    fn a_guide_names_only_guides_that_there_are() {
        for skill in SKILLS.iter() {
            for named in skill.text.split("guide '").skip(1) {
                let name = named.split('\'').next().unwrap();
                assert!(text(name).is_ok(), "{} names {name}", skill.name);
            }
        }
    }

    #[test]
    fn the_changes_of_a_film_that_a_guide_shows_can_be_made() {
        let empty = json!({"version": 1, "name": "", "width": 1920, "height": 1080, "fps": 30,
            "volume": 1, "tracks": [{"id": "pic", "kind": "picture"}], "clips": []});
        let blocks = blocks(text("film-editing").unwrap(), "json");
        assert_eq!(blocks.len(), 2);
        for block in blocks {
            let ops: Value = serde_json::from_str(block).unwrap();
            let mut film = empty.clone();
            project_edits::run(&mut film, &ops, &|source| Ok(source.clone()))
                .unwrap_or_else(|error| panic!("{error:#}\n{block}"));
        }
        let steps = blocks_of_steps();
        assert!(steps.len() > 5);
        for (tool, given) in steps {
            let change = film_tools::change(tool, &given).unwrap();
            assert!(change.is_some(), "{tool} is no tool of a film");
        }
    }

    fn blocks_of_steps() -> Vec<(&'static str, Value)> {
        blocks(text("film-steps").unwrap(), "tool")
            .into_iter()
            .flat_map(str::lines)
            .map(|line| line.split_once(' ').unwrap())
            .map(|(tool, given)| (tool, serde_json::from_str(given).unwrap()))
            .collect()
    }

    #[test]
    fn the_guides_name_every_theme_look_and_style_there_is() {
        let holds = |guide: &str, names: &[&str]| {
            let text = text(guide).unwrap();
            let words: BTreeSet<&str> = text.split(|c: char| !c.is_ascii_alphanumeric()).collect();
            for name in names {
                assert!(words.contains(name), "{guide} lacks {name}");
            }
        };
        holds("music-video", &THEMES);
        holds("film-editing", &project_edits::EFFECTS);
        holds("film-editing", &project_edits::FILTERS);
        holds("film-editing", &project_edits::JOINS);
        holds("film-editing", &project_edits::STYLES);
        holds("artwork-and-clips", &pictures::STYLES);
    }

    #[test]
    fn the_sizes_of_models_are_those_of_the_catalogs() {
        let text = text("models").unwrap();
        for id in [
            "flux2-klein",
            "z-image-turbo",
            "anima-turbo",
            "qwen-image",
            "fastwan-5b",
            "ltx-23",
            "h3-flash",
        ] {
            let model = &pictures::catalog().models[id];
            let size = format!(
                "{} ({:.1} GB",
                model.family().title,
                gigabytes(model.size())
            );
            assert!(text.contains(&size), "{size}");
        }
        for id in ["qwen3.5-4b", "qwen3.5-9b", "qwen3.8-27b", "qwen4-35b-a3b"] {
            let model = llama::model(id).unwrap();
            let name = model.name().replace(" · ", " ");
            let size = format!("{name} ({:.1} GB)", gigabytes(model.size()));
            assert!(text.contains(&size), "{size}");
        }
    }

    fn gigabytes(bytes: u64) -> f64 {
        bytes as f64 / 1e9
    }

    /// The form for a new song asks a model for lyrics with the same tags.
    #[test]
    fn songs_are_written_the_same_way_in_the_form_and_in_a_conversation() {
        let form = song_words::Request::read("A song", &json!({}))
            .unwrap()
            .rules();
        for tag in ["[Chorus]", "[Bridge]", "[Outro]"] {
            assert!(form.contains(tag) && text("songwriting").unwrap().contains(tag));
        }
    }
}
