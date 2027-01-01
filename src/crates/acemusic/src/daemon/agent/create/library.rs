//! The songs and projects of the user, as the assistant's tools find them and tell of them. A model
//! gets the beginning of an id, which is enough to name a thing again; the page gets all of it.
use super::{Desk, Done};
use crate::daemon::{App, pictures, stems, store::Job};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Map, Value, json};

const RATE: f64 = 48000.0;

pub(super) fn brief(id: &str) -> &str {
    id.get(..8).unwrap_or(id)
}

fn seconds(samples: u64) -> f64 {
    (samples as f64 / RATE * 10.0).round() / 10.0
}

pub(super) fn title(job: &Job) -> String {
    let song = job.public()["song"].take();
    song["title"].as_str().unwrap_or_default().to_owned()
}

pub(super) fn job(app: &App, id: &str) -> Option<Job> {
    app.store.lock().unwrap().get(id).ok()
}

/// What the user sees of a song, to open and play it.
pub(super) fn card(job: &Job) -> Value {
    json!({"songs": [{"id": job.id, "title": title(job), "seconds": seconds(job.samples)}]})
}

/// Newest first.
pub(super) fn jobs(app: &App) -> Result<Vec<Job>> {
    let mut all = app.store.lock().unwrap().jobs()?;
    all.reverse();
    Ok(all)
}

pub(super) fn short(text: &str, most: usize) -> String {
    let mut out: String = text.chars().take(most).collect();
    if out.len() < text.len() {
        out.push('…');
    }
    out
}

/// The one of `all`, as id and title, that has this title, or else an id that begins like this.
fn one(
    (kind, shows): (&str, &str),
    all: Vec<(String, String)>,
    wanted: &str,
) -> Result<(String, String)> {
    let fold = |text: &str| text.trim().to_lowercase();
    let name = fold(wanted);
    let (named, other): (Vec<_>, Vec<_>) =
        all.into_iter().partition(|(_, title)| fold(title) == name);
    let mut found = named;
    if found.is_empty() && !name.is_empty() {
        found = other;
        found.retain(|(id, _)| id.starts_with(&name));
    }
    match found.len() {
        0 => bail!(
            "No {kind} matches '{}'. {shows} shows them",
            short(wanted.trim(), 100)
        ),
        1 => Ok(found.remove(0)),
        count => bail!(
            "{count} {kind}s match '{}'. Use the id of one, newest first: {}",
            short(wanted.trim(), 100),
            found
                .iter()
                .take(8)
                .map(|(id, _)| brief(id))
                .collect::<Vec<_>>()
                .join(", ")
        ),
    }
}

/// The id and title of a song that a model names.
pub(super) fn song(desk: &dyn Desk, wanted: &str) -> Result<(String, String)> {
    let all = jobs(desk.app())?;
    let all = all.iter().map(|job| (job.id.clone(), title(job))).collect();
    one(("song", "list_songs"), all, wanted)
}

/// The id and name of a project that a model names.
pub(super) fn project(desk: &dyn Desk, wanted: &str) -> Result<(String, String)> {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    let all = desk.commands().call("list_projects", &json!({}))?;
    let all = all.as_array().into_iter().flatten();
    let all = all.map(|one| (text(&one["id"]), text(&one["name"])));
    one(("project", "list_projects"), all.collect(), wanted)
}

/// Songs whose title or description has every word of `search`.
pub(super) fn list(app: &App, given: &Value) -> Result<Done> {
    let search = given["search"].as_str().unwrap_or_default().to_lowercase();
    let limit = given["limit"].as_u64().unwrap_or(20).clamp(1, 100) as usize;
    let rows: Vec<Value> = jobs(app)?
        .iter()
        .filter_map(|job| {
            let (title, about) = (title(job), job.options["caption"].as_str().unwrap_or(""));
            let text = format!("{title} {about}").to_lowercase();
            search.split_whitespace().all(|word| text.contains(word)).then(|| {
                let mut row = json!({"id": brief(&job.id), "title": title, "seconds": seconds(job.samples),
                    "description": short(about, 80)});
                if job.public_status() != "complete" {
                    row["status"] = json!(job.public_status());
                }
                row
            })
        })
        .collect();
    let more = rows.len().saturating_sub(limit);
    let mut told = json!({"songs": rows.into_iter().take(limit).collect::<Vec<_>>()});
    if more > 0 {
        told["more"] = json!(more);
    }
    Ok(Done {
        told,
        ..Done::default()
    })
}

/// The names a song's pictures and clips are served under.
pub(super) fn drawn(app: &App, id: &str, media: &str) -> Vec<String> {
    pictures::drawn(&app.root.join(id), id)
        .iter()
        .filter(|entry| entry["media"] == media)
        .flat_map(|entry| entry["pictures"].as_array().into_iter().flatten())
        .filter_map(served)
        .collect()
}

pub(super) fn served(picture: &Value) -> Option<String> {
    let (_, name) = picture["url"].as_str()?.rsplit_once('/')?;
    Some(name.to_owned())
}

/// What a song's plan says that people speak of.
fn music(plan: &Value, told: &mut Value) {
    for (from, to) in [
        ("bpm", "bpm"),
        ("keyscale", "key"),
        ("timesignature", "time"),
    ] {
        told[to] = plan[from].clone();
    }
}

/// Without what is not known, or empty.
fn known(told: Value) -> Value {
    let Value::Object(fields) = told else {
        return told;
    };
    let some = |value: &Value| {
        !value.is_null() && *value != "" && value.as_array().is_none_or(|list| !list.is_empty())
    };
    let kept: Map<_, _> = fields
        .into_iter()
        .filter(|(_, value)| some(value))
        .collect();
    Value::Object(kept)
}

pub(super) fn show(desk: &dyn Desk, id: &str) -> Result<Done> {
    let app = desk.app();
    let song = desk.commands().call("show_song", &json!({"song": id}))?;
    let state = stems::route(app, "GET", id, "stems", &Value::Null)?;
    let state: Value = serde_json::from_slice(&state.body)?;
    let stems = state["stems"].as_array().into_iter().flatten();
    let mut told = json!({"id": brief(id), "title": song["title"], "seconds": song["seconds"],
        "status": song["status"], "description": song["caption"], "lyrics": song["lyrics"],
        "pictures": drawn(app, id, "image"), "clips": drawn(app, id, "video"),
        "stems": stems.map(|stem| stem["name"].clone()).collect::<Vec<_>>()});
    music(&song["plan"], &mut told);
    if song["uploaded"].is_string() {
        told["uploaded"] = json!(true);
    }
    Ok(Done {
        told: known(told),
        ..Done::default()
    })
}

/// A song that a tool made or changed.
pub(super) fn made(app: &App, id: &str, plan: &Value) -> Result<Done> {
    let job = job(app, id).context("The song is gone")?;
    let mut told = json!({"id": brief(id), "title": title(&job), "seconds": seconds(job.samples)});
    music(plan, &mut told);
    Ok(Done {
        told: known(told),
        card: card(&job),
        picture: None,
    })
}

/// Turn the page to another project.
pub(super) fn open(desk: &dyn Desk, given: &Value) -> Result<Done> {
    let wanted = given["project"].as_str().unwrap_or_default();
    ensure!(!wanted.trim().is_empty(), "'project' is needed");
    let (id, name) = project(desk, wanted)?;
    desk.turn_to(&id);
    Ok(Done {
        told: json!({"id": brief(&id), "name": name, "next": "It is open now. read_project shows what is in it"}),
        card: json!({"project": {"id": id, "title": name}}),
        picture: None,
    })
}

/// What the music model does now, and what is being made.
pub(super) fn status(app: &App) -> Result<Done> {
    let info = app.info()?;
    let making: Vec<Value> = jobs(app)?
        .iter()
        .filter(|job| matches!(job.public_status(), "queued" | "running"))
        .map(|job| json!({"id": brief(&job.id), "title": title(job), "status": job.public_status(), "seconds": seconds(job.samples)}))
        .collect();
    let model = [&info["api_model"], &app.launch["model"]]
        .into_iter()
        .find(|name| name.is_string());
    let mut told = json!({"music_model": model.unwrap_or(&json!("flash")), "state": info["readiness"],
        "problem": info["failure"]["cause"], "making": making});
    if info["readiness"] == "cold" {
        told["state"] = json!("not loaded; the first song loads it");
    }
    for (name, is) in [
        ("songs_are_billed", app.songs_online()),
        ("drawing", app.pictures.working()),
        ("working_on_stems", !app.separations.idle()),
    ] {
        if is {
            told[name] = json!(true);
        }
    }
    Ok(Done {
        told: known(told),
        ..Done::default()
    })
}

/// Give the songs and stems in the changes of a film their full ids, which is all a film takes.
pub(super) fn name_sources(desk: &dyn Desk, ops: &mut Value) -> Result<()> {
    for op in ops.as_array_mut().into_iter().flatten() {
        if let Some(source) = op.get_mut("source")
            && matches!(source["kind"].as_str(), Some("song" | "stem"))
        {
            let wanted = source["id"].as_str().context(
                "'source' of a song or stem needs the 'id' of the song. list_songs shows them",
            )?;
            source["id"] = json!(song(desk, wanted)?.0);
        }
        if op["ops"].is_array() {
            name_sources(desk, &mut op["ops"])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_title_comes_before_the_beginning_of_an_id_and_no_choice_is_made_between_two() {
        let all = || {
            [
                ("2024aaaa11", "Rain"),
                ("bbbbbbbb22", "2024"),
                ("cccccccc33", "rain "),
            ]
            .map(|(id, title)| (id.to_owned(), title.to_owned()))
            .to_vec()
        };
        let find = |wanted: &str| {
            one(("song", "list_songs"), all(), wanted)
                .map(|(id, _)| id)
                .map_err(|error| error.to_string())
        };
        assert_eq!(find("2024").unwrap(), "bbbbbbbb22");
        assert_eq!(find("2024a").unwrap(), "2024aaaa11");
        assert_eq!(find("CCCC").unwrap(), "cccccccc33");
        assert_eq!(
            find("Rain").unwrap_err(),
            "2 songs match 'Rain'. Use the id of one, newest first: 2024aaaa, cccccccc"
        );
        for wanted in ["", "Snow", "--output=x"] {
            assert!(find(wanted).unwrap_err().contains("list_songs shows them"));
        }
    }

    #[test]
    fn what_is_not_known_is_not_told() {
        assert_eq!(
            known(json!({"a": null, "b": "", "c": [], "d": 0, "e": false, "f": "x"})),
            json!({"d": 0, "e": false, "f": "x"})
        );
    }
}
