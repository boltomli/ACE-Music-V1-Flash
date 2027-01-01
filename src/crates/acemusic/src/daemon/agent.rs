//! What the assistant of the page knows and can do, whichever model it runs on: its rules
//! (`prompt.rs`), the skills it reads when it needs them (`skills.rs`) and its tools (`create.rs`
//! for songs, pictures and films, `models.rs` for the models of this computer). The conversations
//! are in `local_ai.rs`. A tool reaches the one it works for through `Desk`, and what costs money
//! or fills the disk is decided there by the user, never by the model.
use super::App;
use acemusic::language::Model;
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::sync::Arc;

mod create;
mod models;
mod prompt;
mod skills;

/// What the user has in front of them when they say something.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Sight {
    /// The open project, or nothing.
    pub project: String,
    /// The playhead, in seconds.
    pub at: Option<f64>,
    /// The ids of the selected clips.
    pub selected: Vec<String>,
    /// The open song, or nothing.
    pub song: String,
}

impl Sight {
    pub fn read(data: &Value) -> Self {
        let text = |name: &str| data[name].as_str().unwrap_or_default().to_owned();
        Self {
            project: text("project"),
            at: data["at"].as_f64(),
            selected: data["selected"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|id| id.as_str().map(String::from))
                .collect(),
            song: text("song"),
        }
    }

    /// The same for something the user says while a turn is at work on `before`. The page may not
    /// have opened a project yet that a tool has begun, so the turn keeps its own.
    pub fn after(self, before: &Self) -> Self {
        if self.project.is_empty() {
            return Self {
                song: self.song,
                ..before.clone()
            };
        }
        self
    }
}

/// How far a tool that takes long has come. The numbers are bytes or steps; 0 of 0 when unknown.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Progress {
    pub text: String,
    pub done: u64,
    pub total: u64,
}

/// What a tool needs of the conversation it works for.
pub(super) trait Desk {
    fn app(&self) -> &Arc<App>;
    /// The id of the conversation.
    fn talk(&self) -> &str;
    /// The commands of this program, which run beside the service.
    fn commands(&self) -> &crate::mcp::Server;
    fn sight(&self) -> Sight;
    /// The work went on to another project, which the page opens too.
    fn turn_to(&self, project: &str);
    /// Whether nobody waits for the answer any more.
    fn stopped(&self) -> bool;
    fn progress(&self, progress: Progress);
    /// Ask the user, and wait for the answer. The question is `{"kind": "pay", "name"}`, or
    /// `{"kind": "install", "name", "bytes", "license"}`. An error when they write something else.
    fn agreed(&self, question: Value) -> Result<bool>;
    /// Whether the user has written something that waits to be read. A tool that only waits then
    /// ends early, so that they are heard.
    fn waiting(&self) -> bool;
    /// For work that goes on after its tool: what the conversation is told when it ends. It goes
    /// on by itself then, as soon as nothing else is being done in it.
    fn later(&self) -> Box<dyn FnOnce(String) + Send>;
    /// The service begins anew after this tool, with another music model. The conversation ends
    /// its turn here and goes on by itself when `model` is ready, or when it could not be loaded.
    fn leave(&self, model: Value);
}

/// What came of a tool.
#[derive(Debug, Default)]
pub(super) struct Done {
    /// What the model is told.
    pub told: Value,
    /// What the user sees of it, by the name of what it is: `songs`, `pictures`, `film`,
    /// `project`, `file` or `models`.
    pub card: Value,
    /// A JPEG for a model that sees, as base64.
    pub picture: Option<String>,
}

/// The tools for a model with what is open now. pi keeps every tool, so that a conversation stays
/// in the memory of its provider; a small model gets those it needs here.
pub(super) fn tools(sight: &Sight, model: &Model) -> Vec<Value> {
    let mut list = create::tools(sight, model);
    list.extend(models::tools(sight, model));
    list.extend(skills::tools(sight, model));
    list
}

/// Every tool there is, for whichever model.
#[cfg(test)]
pub(super) fn every_tool() -> Vec<Value> {
    let mut list = create::every_tool();
    list.extend(models::every_tool());
    list.extend(skills::every_tool());
    list
}

/// Run a tool to its end, however long it takes.
pub(super) fn call(desk: &dyn Desk, tool: &Value, given: Value) -> Result<Done> {
    let name = tool["name"].as_str().context("No tool")?;
    ensure!(given.is_object(), "The arguments are not valid JSON");
    let given = allowed(name, &tool["inputSchema"], given)?;
    if models::has(name) {
        models::call(desk, name, given)
    } else if skills::has(name) {
        skills::call(desk, name, given)
    } else {
        create::call(desk, name, given)
    }
}

/// What holds for every request, for the beginning of a conversation. It stays the same while the
/// model does.
pub(super) fn rules(app: &App, sight: &Sight, model: &Model) -> String {
    prompt::rules(app, sight, model)
}

/// What is open and how things stand, which goes with each message of the user.
pub(super) fn now(app: &App, sight: &Sight) -> String {
    prompt::now(app, sight)
}

/// What a guide is about, by its name.
pub(super) fn guide(name: &str) -> Option<&'static str> {
    skills::title(name)
}

/// The name the user sees a tool under.
pub(super) fn shown(name: &str) -> &str {
    create::shown(name)
}

/// What a model gave a tool, when that is no more than the tool was shown to take. What is hidden
/// from it, such as the folder of a file or the word that the user pays, is not its to decide. It
/// is told so: what is passed over in silence would be reported to the user as done.
fn allowed(what: &str, schema: &Value, given: Value) -> Result<Value> {
    Ok(match (given, schema["properties"].as_object()) {
        // The changes of a film have fields of many kinds, which its description names.
        (Value::Object(given), Some(known)) if schema["additionalProperties"] != true => {
            let mut kept = serde_json::Map::new();
            for (name, value) in given {
                if let Some(field) = known.get(&name) {
                    let value = allowed(&format!("'{name}' of {what}"), field, value)?;
                    kept.insert(name, value);
                } else if !value.is_null() && value != "" {
                    // Models like to fill in what they leave open; that is no wish.
                    bail!(
                        "{what} has no '{name}'. Leave it out. It has {}",
                        known.keys().cloned().collect::<Vec<_>>().join(", ")
                    );
                }
            }
            Value::Object(kept)
        }
        (Value::Array(items), _) => items
            .into_iter()
            .map(|item| allowed(what, &schema["items"], item))
            .collect::<Result<_>>()?,
        (given, _) => given,
    })
}

/// A tool with its description and fields, in the form every model is given.
fn tool(name: &str, about: &str, needed: &[&str], fields: Value) -> Value {
    json!({"name": name, "description": about,
        "inputSchema": {"type": "object", "required": needed, "properties": fields}})
}

#[cfg(test)]
mod testing {
    use super::*;
    use std::{cell::RefCell, sync::Mutex};

    /// A conversation in which the user writes something or presses Stop, and what it was told.
    #[derive(Default)]
    pub struct Table {
        pub talk: &'static str,
        pub writes: bool,
        pub stops: bool,
        pub shown: RefCell<Vec<Progress>>,
        pub heard: Arc<Mutex<Vec<String>>>,
    }

    impl Desk for Table {
        fn app(&self) -> &Arc<App> {
            unreachable!()
        }
        fn talk(&self) -> &str {
            self.talk
        }
        fn commands(&self) -> &crate::mcp::Server {
            unreachable!()
        }
        fn sight(&self) -> Sight {
            Sight::default()
        }
        fn turn_to(&self, _: &str) {}
        fn stopped(&self) -> bool {
            self.stops
        }
        fn progress(&self, progress: Progress) {
            self.shown.borrow_mut().push(progress);
        }
        fn agreed(&self, _: Value) -> Result<bool> {
            unreachable!()
        }
        fn waiting(&self) -> bool {
            self.writes
        }
        fn later(&self) -> Box<dyn FnOnce(String) + Send> {
            let heard = self.heard.clone();
            Box::new(move |text| heard.lock().unwrap().push(text))
        }
        fn leave(&self, _: Value) {}
    }
}
