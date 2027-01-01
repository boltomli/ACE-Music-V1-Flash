//! The changes of `edit_project`, each as a tool of its own. A large model writes a list of
//! changes in one go; the small ones that run on a home computer lose their way in it, and use
//! tools with a few plain fields well. Every tool here becomes one change of that list.
use super::project_edits::{EFFECTS, FILTERS, JOINS, STYLES};
use anyhow::{Result, bail};
use serde_json::{Map, Value, json};

const LOOKS: [&str; 17] = [
    "volume", "fadeIn", "fadeOut", "speed", "x", "y", "scale", "angle", "opacity", "bright",
    "contrast", "color", "warmth", "filter", "enter", "leave", "off",
];

fn tool(name: &str, about: &str, needed: &[&str], fields: Value) -> Value {
    json!({"name": name, "description": about,
        "inputSchema": {"type": "object", "required": needed, "properties": fields}})
}

pub(super) fn tools() -> Vec<Value> {
    let clip = json!({"type": "string", "description": "Id of the clip"});
    let number = |about: &str| json!({"type": "number", "description": about});
    let track = json!({"type": "string", "description": "Id of an existing track. Usually left out: a fitting track is found or made"});
    let moves = [
        "fade", "soft", "grow", "shrink", "toleft", "toright", "toup", "todown", "spin", "pop",
        "type", "letters",
    ];
    vec![
        tool(
            "place",
            "Put something new on the timeline.",
            &["kind", "what"],
            json!({
                "kind": {"type": "string", "enum": ["song", "stem", "theme", "effect", "text", "file"], "description": "theme: a moving picture drawn from the music, good as a background. effect: changes every picture under it"},
                "what": {"type": "string", "description": format!("song and stem: id of the song from list_songs. text: the words. file: name of a file of the project. theme: one of {}. effect: one of {}", crate::client::THEMES.join(", "), EFFECTS.join(", "))},
                "stem": {"type": "string", "description": "For stem: vocals, drums, bass or other"},
                "start": number("Second of the film. 0 when left out"),
                "length": number("Seconds. A song has its own length when left out"),
                "style": {"type": "string", "enum": STYLES, "description": "For text"},
            }),
        ),
        tool(
            "split",
            "Cut a clip in two at a time of the film. The answer names the new right half.",
            &["clip", "at"],
            json!({"clip": clip, "at": number("Second of the film")}),
        ),
        tool(
            "move",
            "Move a clip to another time or track.",
            &["clip"],
            json!({"clip": clip, "to": number("New start in seconds"), "track": track}),
        ),
        tool(
            "trim",
            "Make a clip longer or shorter by moving its start or end.",
            &["clip"],
            json!({"clip": clip, "start": number("New start, second of the film"), "end": number("New end, second of the film")}),
        ),
        tool(
            "remove",
            "Take clips off the timeline.",
            &["clips"],
            json!({"clips": {"type": "array", "items": {"type": "string"}, "description": "Ids of the clips"},
                "close_gap": {"type": "boolean", "description": "Move what follows up to where they were"}}),
        ),
        tool(
            "change",
            "Change how clips look, sound or read. Give only what changes.",
            &["clips"],
            json!({
                "clips": {"type": "array", "items": {"type": "string"}, "description": "Ids of the clips"},
                "text": {"type": "string", "description": "New words of a text"},
                "style": {"type": "string", "enum": STYLES, "description": "Of a text"},
                "volume": number("1 is as recorded, 0 is silent"),
                "fadeIn": number("Seconds"), "fadeOut": number("Seconds"),
                "speed": number("2 is twice as fast"),
                "x": number("From the middle, in widths of the frame: -0.5 is the left edge"),
                "y": number("From the middle, in heights of the frame: 0.5 is the lower edge"),
                "scale": number("1 is the usual size"), "angle": number("Degrees"), "opacity": number("0 to 1"),
                "bright": number("1 is unchanged"), "contrast": number("1 is unchanged"), "color": number("Saturation; 1 is unchanged"), "warmth": number("-1 is cold, 1 is warm, 0 is unchanged"),
                "filter": {"type": "string", "enum": FILTERS, "description": "A look for the colors"},
                "enter": {"type": "string", "enum": moves, "description": "How it comes, for the time of fadeIn; type and letters are for texts"},
                "leave": {"type": "string", "enum": moves, "description": "How it goes, for the time of fadeOut"},
                "off": {"type": "boolean", "description": "true hides and silences it"},
            }),
        ),
        tool(
            "transition",
            "Put a transition between a clip and the one that ends where it begins.",
            &["clip", "kind"],
            json!({"clip": {"type": "string", "description": "Id of the second of the two clips"},
                "kind": {"type": "string", "enum": JOINS}, "length": number("Seconds, 0.5 when left out")}),
        ),
        tool(
            "project",
            "Change the whole film: its name, shape, loudness or the color behind everything.",
            &[],
            json!({"name": {"type": "string"}, "shape": {"type": "string", "enum": ["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]},
                "volume": number("1 is unchanged"), "background": {"type": "string", "description": "#rrggbb"}}),
        ),
    ]
}

/// Whether a tool is one of these.
pub(super) fn has(name: &str) -> bool {
    tools().iter().any(|tool| tool["name"] == name)
}

/// The change a tool stands for, or nothing when it is no tool of these.
pub(super) fn change(name: &str, given: &Value) -> Result<Option<Value>> {
    // Models like to fill in what they leave open.
    let given: Map<String, Value> = given
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(_, value)| !value.is_null() && *value != "")
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    let Some(tool) = tools().into_iter().find(|tool| tool["name"] == name) else {
        return Ok(None);
    };
    // A field that is passed over in silence would be reported to the user as done.
    let known = tool["inputSchema"]["properties"].as_object();
    if let (Some(known), Some(wrong)) = (
        known,
        given
            .keys()
            .find(|name| known.is_some_and(|known| !known.contains_key(*name))),
    ) {
        bail!(
            "{name} has no '{wrong}'. It has {}.{}",
            known.keys().cloned().collect::<Vec<_>>().join(", "),
            if name == "change" && matches!(wrong.as_str(), "length" | "start" | "end") {
                " Use trim to change when a clip starts or ends"
            } else {
                ""
            }
        );
    }
    let mut op = json!({"op": name});
    let mut take = |names: &[&str]| {
        for name in names {
            if let Some(value) = given.get(*name) {
                op[*name] = value.clone();
            }
        }
    };
    match name {
        "place" => {
            take(&["start", "length"]);
            let kind = given.get("kind").and_then(Value::as_str).unwrap_or("");
            let what = given.get("what").cloned().unwrap_or_default();
            op["source"] = match kind {
                "song" | "theme" | "effect" => json!({"kind": kind, "id": what}),
                "stem" => json!({"kind": kind, "id": what, "stem": given.get("stem")}),
                "text" => {
                    let style = given.get("style").cloned().unwrap_or(json!("title"));
                    json!({"kind": kind, "text": what, "style": style})
                }
                "file" => {
                    let end = what.as_str().and_then(|name| name.rsplit('.').next());
                    let kind = match end.unwrap_or("").to_lowercase().as_str() {
                        "jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" => "image",
                        "mp3" | "wav" | "flac" | "m4a" | "ogg" | "opus" | "aac" => "audio",
                        _ => "video",
                    };
                    json!({"kind": kind, "file": what})
                }
                _ => bail!("'kind' is song, stem, theme, effect, text or file"),
            };
            if op["start"].is_null() {
                op["start"] = json!(0);
            }
        }
        "split" => take(&["clip", "at"]),
        "move" => take(&["clip", "to", "track"]),
        "trim" => take(&["clip", "start", "end"]),
        "remove" => {
            take(&["clips"]);
            if given.get("close_gap") == Some(&json!(true)) {
                op["ripple"] = json!(true);
            }
        }
        "change" => {
            op["op"] = json!("set");
            let mut take = |names: &[&str]| {
                for name in names {
                    if let Some(value) = given.get(*name) {
                        op[*name] = value.clone();
                    }
                }
            };
            take(&["clips", "text", "style"]);
            take(&LOOKS);
        }
        "transition" => {
            let length = given.get("length").cloned().unwrap_or(json!(0.5));
            op = json!({"op": "set", "clip": given.get("clip"), "join": {"id": given.get("kind"), "length": length}});
        }
        "project" => take(&["name", "shape", "volume", "background"]),
        _ => return Ok(None),
    }
    Ok(Some(op))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_tool_becomes_one_change() {
        for tool in tools() {
            let name = tool["name"].as_str().unwrap();
            let given = if name == "place" {
                json!({"kind": "text", "what": "Hi"})
            } else {
                json!({})
            };
            assert!(change(name, &given).unwrap().is_some(), "{name}");
        }
        assert!(change("list_songs", &json!({})).unwrap().is_none());
        assert_eq!(
            change(
                "place",
                &json!({"kind": "file", "what": "a.PNG", "length": 2, "stem": ""})
            )
            .unwrap()
            .unwrap(),
            json!({"op": "place", "start": 0, "length": 2, "source": {"kind": "image", "file": "a.PNG"}})
        );
        assert_eq!(
            change(
                "change",
                &json!({"clips": ["a"], "fadeIn": 1, "volume": null})
            )
            .unwrap()
            .unwrap(),
            json!({"op": "set", "clips": ["a"], "fadeIn": 1})
        );
        assert_eq!(
            change("transition", &json!({"clip": "b", "kind": "wipe"}))
                .unwrap()
                .unwrap(),
            json!({"op": "set", "clip": "b", "join": {"id": "wipe", "length": 0.5}})
        );
        let told = change("change", &json!({"clips": ["a"], "length": 5})).unwrap_err();
        assert!(
            told.to_string()
                .ends_with("Use trim to change when a clip starts or ends")
        );
        assert!(change("place", &json!({"kind": "sun", "what": "x"})).is_err());
    }
}
