//! What costs the user money, and their word on it. This is the only place where the assistant pays
//! for anything: songs of the ACE Music API, and clips of the online video models.
use super::{Desk, Done, library};
use crate::daemon::{App, pictures, project_make};
use anyhow::{Result, ensure};
use serde_json::{Value, json};

const NO: &str =
    "The user said no. Nothing was ordered. Offer another way, and do not ask again unless they do";
/// How many of the texts that were ordered are shown, and how much of each.
const TEXTS: usize = 3;
const LETTERS: usize = 60;

/// One thing that is paid for.
#[derive(Clone)]
struct Item {
    model: String,
    what: &'static str,
    text: String,
    /// None when the model decides how long it is.
    seconds: Option<f64>,
}

/// Ask the user before something is ordered that costs money. What they agree to is what is
/// ordered, whatever is chosen meanwhile. Without a yes the answer for the model is given back.
pub(super) fn declined(desk: &dyn Desk, tool: &str, given: &mut Value) -> Result<Option<Done>> {
    let items = ordered(desk.app(), tool, given)?;
    if items.is_empty() {
        return Ok(None);
    }
    let told =
        match desk.agreed(json!({"kind": "pay", "name": bill(&items), "items": sums(&items)})) {
            Ok(true) => {
                given["paid"] = json!(true);
                return Ok(None);
            }
            Ok(false) => {
                ensure!(!desk.stopped(), "Stopped by the user. Nothing was ordered");
                NO.to_owned()
            }
            // They wrote something instead of an answer.
            Err(error) if desk.waiting() => format!("{error:#}"),
            Err(error) => return Err(error),
        };
    Ok(Some(Done {
        told: json!(told),
        ..Done::default()
    }))
}

/// Models write numbers as texts too, and the commands take both.
fn number(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str()?.trim().parse().ok())
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().trim().to_owned()
}

/// What of an order is paid for, after it was checked. The models are written into the order.
fn ordered(app: &App, tool: &str, given: &mut Value) -> Result<Vec<Item>> {
    Ok(match tool {
        "make_song" if app.songs_online() => vec![Item {
            model: songs(app),
            what: "song",
            text: text(&given["description"]),
            seconds: number(&given["seconds"]),
        }],
        "draw_artwork" if given["video"] == true => clips(app, given)?,
        "make_for_project" if given["items"].is_array() => {
            let project = text(&given["project"]);
            let mut items = Vec::new();
            for one in project_make::billed(app, &project, given)? {
                if let Some(model) = &one.model {
                    given["items"][one.item]["model"] = json!(model);
                }
                items.push(Item {
                    what: if one.model.is_some() { "clip" } else { "song" },
                    model: one.model.map_or_else(|| songs(app), |id| title(&id)),
                    text: one.text,
                    seconds: one.seconds,
                });
            }
            items
        }
        _ => Vec::new(),
    })
}

/// The clips that draw_artwork orders, when their model runs online.
fn clips(app: &App, given: &mut Value) -> Result<Vec<Item>> {
    let shape = match given["shape"].as_str() {
        Some("square") => 0,
        Some("tall") => -1,
        _ => 1,
    };
    let from: Vec<String> = given["from"]
        .as_array()
        .into_iter()
        .flatten()
        .map(text)
        .collect();
    let (model, last) = (text(&given["model"]), text(&given["last"]));
    let wanted = number(&given["seconds"]);
    let clip = pictures::forecast(
        app,
        true,
        Some(&*model).filter(|id| !id.is_empty()),
        shape,
        wanted,
        !from.is_empty(),
        !last.is_empty(),
    )?;
    if !clip.online {
        return Ok(Vec::new());
    }
    let title = title(&clip.model);
    if let (Some(wanted), Some(made)) = (wanted, clip.seconds) {
        ensure!(
            wanted == made,
            "{title} makes no clips of {wanted} s. The nearest it makes is {made} s"
        );
    }
    let count = number(&given["count"]).unwrap_or(1.0);
    ensure!((1.0..=8.0).contains(&count), "'count' is 1 to 8");
    let known = library::drawn(app, given["song"].as_str().unwrap_or_default(), "image");
    for name in from.iter().chain([&last]).filter(|name| !name.is_empty()) {
        ensure!(
            known
                .iter()
                .any(|file| file.split('.').next() == Some(name)),
            "This song has no picture '{name}'. {}",
            if known.is_empty() {
                "Draw some first, without 'video'".to_owned()
            } else {
                format!("It has {}", known.join(", "))
            }
        );
    }
    given["model"] = json!(clip.model);
    let item = Item {
        model: title,
        what: "clip",
        text: text(&given["scene"]),
        seconds: clip.seconds,
    };
    Ok(vec![item; count as usize])
}

fn songs(app: &App) -> String {
    let new = app.launch["api_model"] == acemusic::addons::API_VERSIONS[1];
    let version = if new { "V1.1 Preview" } else { "V1" };
    format!("ACE Music {version} (ACE Music API)")
}

/// A video model and who is paid for it.
fn title(id: &str) -> String {
    let Some(model) = acemusic::online::model(id) else {
        return id.to_owned();
    };
    match model.paid_to() {
        Some(provider) => format!("{} ({provider})", model.title),
        None => model.title.clone(),
    }
}

/// The same for the page, which has words of its own: how much of each model, and what it is about.
fn sums(items: &[Item]) -> Vec<Value> {
    let mut sums: Vec<Value> = Vec::new();
    for item in items {
        if sums.iter().any(|one| one["model"] == *item.model) {
            continue;
        }
        let same: Vec<&Item> = items.iter().filter(|one| one.model == item.model).collect();
        let seconds: Option<f64> = same.iter().map(|one| one.seconds).sum();
        sums.push(
            json!({"model": item.model, "kind": if item.what == "song" { "song" } else { "video" },
            "count": same.len(), "seconds": seconds, "about": library::short(&item.text, LETTERS)}),
        );
    }
    sums
}

/// `Model (provider) · 6 clips · 48 s` for each model, and after that what was asked for.
fn bill(items: &[Item]) -> String {
    let mut models: Vec<&Item> = Vec::new();
    let mut texts: Vec<String> = Vec::new();
    for item in items {
        if !models.iter().any(|one| one.model == item.model) {
            models.push(item);
        }
        let text = library::short(&item.text, LETTERS);
        if !text.is_empty() && !texts.contains(&text) {
            texts.push(text);
        }
    }
    let line = |one: &&Item| {
        let all = || items.iter().filter(|item| item.model == one.model);
        let count = all().count();
        let many = if count > 1 { "s" } else { "" };
        let seconds: Option<f64> = all().map(|item| item.seconds).sum();
        let long = seconds.map_or_else(String::new, |seconds| format!(" · {seconds} s"));
        format!("{} · {count} {}{many}{long}", one.model, one.what)
    };
    let mut bill = models.iter().map(line).collect::<Vec<_>>().join(" + ");
    let more = texts.len().saturating_sub(TEXTS);
    texts.truncate(TEXTS);
    if more > 0 {
        texts.push(format!("+ {more}"));
    }
    if !texts.is_empty() {
        bill += &format!(": {}", texts.join(" · "));
    }
    bill
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bill_names_the_model_and_how_much_before_the_words_of_the_order() {
        let clip = |model: &str, text: &str, seconds: f64| Item {
            model: model.into(),
            what: "clip",
            text: text.into(),
            seconds: Some(seconds),
        };
        let one = clip("Veo (fal.ai)", "A lake", 6.0);
        assert_eq!(
            bill(std::slice::from_ref(&one)),
            "Veo (fal.ai) · 1 clip · 6 s: A lake"
        );
        assert_eq!(
            bill(&vec![one.clone(); 8]),
            "Veo (fal.ai) · 8 clips · 48 s: A lake"
        );
        let song = Item {
            model: "ACE".into(),
            what: "song",
            text: String::new(),
            seconds: None,
        };
        assert_eq!(bill(std::slice::from_ref(&song)), "ACE · 1 song");
        let bills = sums(&[one.clone(), song.clone(), one.clone()]);
        assert_eq!(
            bills,
            [
                json!({"model": "Veo (fal.ai)", "kind": "video", "count": 2, "seconds": 12.0, "about": "A lake"}),
                json!({"model": "ACE", "kind": "song", "count": 1, "seconds": null, "about": ""}),
            ]
        );
        let many = [
            one,
            clip("Kling (fal.ai)", "b", 5.0),
            clip("Veo (fal.ai)", "c", 4.0),
            song,
            clip("Kling (fal.ai)", "d", 5.0),
            clip("Kling (fal.ai)", "e", 5.0),
        ];
        assert_eq!(
            bill(&many),
            "Veo (fal.ai) · 2 clips · 10 s + Kling (fal.ai) · 3 clips · 15 s + ACE · 1 song: A lake · b · c · + 2"
        );
    }
}
