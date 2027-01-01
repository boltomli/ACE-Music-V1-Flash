//! What the client itself asks or tells, in the look of the music page and inside its window.
//! `question.js` draws it over whatever the window shows, which may be the page of another
//! version's service, so nothing is expected of that page. Where no page answers, the
//! system's own dialog takes its place.
use crate::menu_text::Current;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicU64, AtomicUsize, Ordering},
    mpsc,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

const DRAW: &str = include_str!("question.js");
const PICTURE: &[u8] = include_bytes!("../icons/question.jpg");

/// How long a page that is on the screen may leave a question without a sign of life.
const PATIENCE: Duration = Duration::from_secs(6);

static NEXT: AtomicU64 = AtomicU64::new(1);
static OPEN: AtomicUsize = AtomicUsize::new(0);

/// Paragraphs are separated by an empty line, and the first is the title.
#[derive(Default, Serialize)]
pub struct Question {
    pub text: String,
    /// What the question proposes first, and last what dismissing it means.
    pub buttons: Vec<String>,
    /// The version in use and the one it is about.
    pub versions: Option<(String, String)>,
    /// Something is lost by it: the Enter key does not choose it.
    pub grave: bool,
    /// After the first button the window shows that work goes on, until the client ends or
    /// has something else to say.
    pub stays: bool,
}

/// Whether a question waits for its answer, perhaps in a window that was put away.
pub fn open() -> bool {
    OPEN.load(Ordering::Acquire) > 0
}

/// Ask, and wait for the number of the button that was pressed, or none when the question was
/// dismissed. Never on the main thread, which draws the page.
pub fn ask(app: &AppHandle, question: &Question) -> Option<usize> {
    OPEN.fetch_add(1, Ordering::AcqRel);
    let answer = ask_page(app, question).unwrap_or_else(|| ask_system(app, question));
    OPEN.fetch_sub(1, Ordering::AcqRel);
    answer
}

/// Say something that needs no answer.
pub fn tell(app: &AppHandle, text: String) {
    let ok = app.state::<Current>().fill("ok", &[]);
    ask(
        app,
        &Question {
            text,
            buttons: vec![ok],
            ..Question::default()
        },
    );
}

/// What the page says: still waiting, or the answer. Anything else is no reply of `question.js`.
#[derive(Debug, PartialEq)]
enum Reply {
    Open,
    Answer(Option<usize>),
}

fn reply(text: &str, buttons: usize) -> Option<Reply> {
    match serde_json::from_str::<serde_json::Value>(text).ok()? {
        serde_json::Value::String(word) if word == "open" => Some(Reply::Open),
        value => match value.as_i64()? {
            -1 => Some(Reply::Answer(None)),
            choice => usize::try_from(choice)
                .ok()
                .filter(|choice| *choice < buttons)
                .map(|choice| Reply::Answer(Some(choice))),
        },
    }
}

fn script(id: u64, question: &Question) -> String {
    let mut data = serde_json::to_value(question).expect("a question is plain data");
    data["id"] = id.into();
    data["picture"] = format!("data:image/jpeg;base64,{}", STANDARD.encode(PICTURE)).into();
    format!("({})({data})", DRAW.trim_end())
}

/// None when no page shows the question.
fn ask_page(app: &AppHandle, question: &Question) -> Option<Option<usize>> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let script = script(id, question);
    let begun = Instant::now();
    let mut heard = begun;
    loop {
        let window = app.get_webview_window("main")?;
        let (send, receive) = mpsc::channel();
        window
            .eval_with_callback(script.clone(), move |text| {
                let _ = send.send(text);
            })
            .ok()?;
        let said = receive.recv_timeout(Duration::from_secs(1)).ok();
        match said.and_then(|text| reply(&text, question.buttons.len())) {
            Some(Reply::Answer(choice)) => return Some(choice),
            Some(Reply::Open) => heard = Instant::now(),
            // A window that was put away may rest: the question waits there with it.
            None if !window.is_visible().unwrap_or(true)
                || window.is_minimized().unwrap_or(false) =>
            {
                heard = Instant::now();
            }
            None if heard.elapsed() > PATIENCE => {
                // It must not come up late beside the system's dialog.
                let _ = window.eval(format!(
                    "window[Symbol.for('ace-music-questions')]?.get({id})?.host.remove()"
                ));
                return None;
            }
            None => {}
        }
        // Quick for somebody who reads it now, and slow for a window left open for hours.
        std::thread::sleep(Duration::from_millis(
            if begun.elapsed() < Duration::from_secs(60) {
                150
            } else {
                1000
            },
        ));
    }
}

fn ask_system(app: &AppHandle, question: &Question) -> Option<usize> {
    let mut text = question.text.clone();
    if let Some((from, to)) = &question.versions {
        text = text.replacen("\n\n", &format!("\n{from} → {to}\n\n"), 1);
    }
    let dialog = app.dialog().message(text).title("ACE Music");
    let label = |index: usize| question.buttons[index].clone();
    let last = question.buttons.len().checked_sub(1)?;
    let dialog = match last {
        0 => dialog.buttons(MessageDialogButtons::OkCustom(label(0))),
        1 => dialog.buttons(MessageDialogButtons::OkCancelCustom(label(0), label(1))),
        _ => dialog.buttons(MessageDialogButtons::YesNoCancelCustom(
            label(0),
            label(1),
            label(2),
        )),
    };
    match dialog.blocking_show_with_result() {
        MessageDialogResult::Custom(chosen) => question.buttons.iter().position(|b| *b == chosen),
        MessageDialogResult::Ok | MessageDialogResult::Yes => Some(0),
        MessageDialogResult::No => Some(1),
        MessageDialogResult::Cancel => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_drawn_question_is_taken_for_an_answer() {
        assert_eq!(reply("\"open\"", 2), Some(Reply::Open));
        assert_eq!(reply("0", 2), Some(Reply::Answer(Some(0))));
        assert_eq!(reply("1", 2), Some(Reply::Answer(Some(1))));
        assert_eq!(reply("-1", 2), Some(Reply::Answer(None)));
        // A page that is being left, one that cannot draw it, and a button that is not there.
        for text in ["", "null", "undefined", "{}", "\"closed\"", "2", "-2"] {
            assert_eq!(reply(text, 2), None, "{text}");
        }
    }

    #[test]
    fn the_page_is_given_the_question_as_data() {
        let script = script(
            7,
            &Question {
                text: "Could not update\n\n\"</script>` ${x}".into(),
                buttons: vec!["OK".into()],
                ..Question::default()
            },
        );
        let data = &script[script.rfind("})({").unwrap() + 3..script.len() - 1];
        let data: serde_json::Value = serde_json::from_str(data).unwrap();
        assert_eq!(data["id"], 7);
        assert_eq!(data["text"], "Could not update\n\n\"</script>` ${x}");
        assert_eq!(data["versions"], serde_json::Value::Null);
        assert!(
            data["picture"]
                .as_str()
                .unwrap()
                .starts_with("data:image/jpeg;base64,/9j/")
        );
    }
}
