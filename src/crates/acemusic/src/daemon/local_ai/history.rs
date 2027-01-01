//! What was said before, for the model that answers now. A model of this computer gets as much as
//! has room in its memory with every request. pi keeps a conversation itself, and is told what
//! was said while another model answered.
use super::{short, talks::is_picture};
use acemusic::language::{self, Call, Message};
use anyhow::{Context, Result};
use serde_json::{Value, json};

/// What is left of an old answer of a tool when there is no room for all of it, in letters.
const OLD: usize = 300;
/// The same in what pi is told of the time before.
const RETOLD: usize = 1_500;
/// What pi is told when the last answer broke off and there is nothing new to say.
const AGAIN: &str = "(From ACE Music, not from the user: your last answer broke off. Go on with what the user asked last. Do not do again what is done already.)";

/// A message as it is written to the disk. What the model thought is not kept.
pub(super) fn kept(message: &Message) -> Value {
    let mut value = json!({"role": message.role, "text": message.text});
    if !message.calls.is_empty() {
        value["calls"] = message
            .calls
            .iter()
            .map(|call| json!({"id": call.id, "name": call.name, "given": call.given}))
            .collect();
    }
    if !message.attached.is_empty() {
        value["attached"] = json!(message.attached);
    }
    if let Some((id, name)) = &message.answers {
        value["answers"] = json!({"id": id, "name": name});
    }
    value
}

pub(super) fn read(mut value: Value) -> Result<Message> {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    let role = ["user", "assistant", "tool"]
        .into_iter()
        .find(|role| value["role"] == *role)
        .context("a message is of nobody")?;
    let mut message = Message::new(role, text(&value["text"]));
    for call in value["calls"].as_array_mut().into_iter().flatten() {
        message.calls.push(Call {
            id: text(&call["id"]),
            name: text(&call["name"]),
            given: call["given"].take(),
        });
    }
    for name in value["attached"].as_array().into_iter().flatten() {
        message.attached.extend(
            name.as_str()
                .filter(|name| is_picture(name))
                .map(String::from),
        );
    }
    if value["answers"].is_object() {
        message.answers = Some((
            text(&value["answers"]["id"]),
            text(&value["answers"]["name"]),
        ));
    }
    Ok(message)
}

/// The messages with as much of the conversation as fits in `room`, and whether some had to go.
/// The first are the rules. First the old answers of tools are shortened, then the oldest messages
/// go. A call is never without its answer, and the last one stays.
pub(super) fn fitted(mut messages: Vec<Message>, room: u64) -> (Vec<Message>, bool) {
    let heavy = |messages: &[Message]| messages.iter().map(Message::weight).sum::<u64>() > room;
    // What the model works with now stays whole.
    let newest = messages
        .iter()
        .rposition(|one| one.role == "assistant")
        .unwrap_or_default();
    for at in 1..newest {
        if messages[at].role != "tool" {
            continue;
        }
        if !heavy(&messages) {
            break;
        }
        messages[at].text = short(&messages[at].text, OLD);
    }
    share(&mut messages, newest, room);
    let left = language::fitting(&messages, room);
    let gone = left.len() < messages.len();
    (left, gone)
}

/// Give each answer of the last `step` an equal part of the room that is left beside the rules, what
/// the user wants and the rest of the step.
fn share(messages: &mut [Message], step: usize, room: u64) {
    let (before, last) = messages.split_at_mut(step);
    let wish = before
        .iter()
        .skip(1)
        .rfind(|one| one.role == "user" && one.pictures.is_empty());
    let rest = last.iter().filter(|one| one.role != "tool");
    let taken = before.first().into_iter().chain(wish).chain(rest);
    let mut left = room.saturating_sub(taken.map(Message::weight).sum());
    let mut answers: Vec<_> = last.iter_mut().filter(|one| one.role == "tool").collect();
    // What a short one leaves is for the longer ones.
    answers.sort_by_key(|one| one.weight());
    let many = answers.len();
    for (at, answer) in answers.into_iter().enumerate() {
        let part = left / (many - at) as u64;
        if answer.weight() > part {
            answer.text = within(&answer.text, part);
        }
        left = left.saturating_sub(answer.weight());
    }
}

/// The beginning of a long text that takes at most `tokens` as a message.
fn within(text: &str, tokens: u64) -> String {
    let fits = |letters: usize| Message::new("tool", short(text, letters)).weight() <= tokens;
    let (mut most, mut over) = (0, text.chars().count());
    while over - most > 1 {
        let half = most.midpoint(over);
        if fits(half) {
            most = half;
        } else {
            over = half;
        }
    }
    short(text, most)
}

/// What pi has to be told when it knows the first `seen` messages: what the user said, after what
/// it missed, as far as that fits in `room`.
pub(super) fn news(messages: &[Message], seen: usize, room: u64) -> String {
    let missed = messages.get(seen..).unwrap_or_default();
    let said = missed.iter().rev().take_while(|one| one.role == "user");
    let (before, said) = missed.split_at(missed.len() - said.count());
    let said: Vec<_> = said.iter().map(|one| one.text.as_str()).collect();
    let said = if said.is_empty() {
        AGAIN.to_owned()
    } else {
        said.join("\n\n")
    };
    if before.is_empty() {
        return said;
    }
    format!(
        "(From ACE Music, not from the user: this was said in this conversation before, partly with another model. What tools did is done.)\n{}\n(That was before.)\n{said}",
        retold(before, room)
    )
}

/// A conversation as a text, without its oldest part when there is no room for that.
fn retold(messages: &[Message], room: u64) -> String {
    let mut parts = Vec::new();
    let mut left = room;
    for message in messages.iter().rev() {
        let mut lines = Vec::new();
        let who = match message.role {
            "user" => "User: ".to_owned(),
            "tool" => {
                let name = message.answers.as_ref().map_or("tool", |(_, name)| name);
                format!("{name} answered: ")
            }
            _ => "Assistant: ".to_owned(),
        };
        if !message.text.is_empty() {
            lines.push(format!("{who}{}", short(&message.text, RETOLD)));
        }
        for call in &message.calls {
            let given = short(&call.given.to_string(), RETOLD);
            lines.push(format!("Assistant used {} with {given}", call.name));
        }
        let text = lines.join("\n");
        let weight = Message::new("user", &*text).weight();
        if weight > left {
            parts.push("…".into());
            break;
        }
        left -= weight;
        parts.push(text);
    }
    parts.reverse();
    parts.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(name: &str) -> Message {
        let mut message = Message::new("assistant", "");
        message.calls.push(Call {
            id: "c1".into(),
            name: name.into(),
            given: json!({"description": "folk"}),
        });
        message
    }

    fn answer(name: &str, text: &str) -> Message {
        Message {
            answers: Some(("c1".into(), name.into())),
            ..Message::new("tool", text)
        }
    }

    #[test]
    fn a_message_comes_back_from_the_disk_as_it_was() {
        for message in [
            Message::new("user", "Hello"),
            call("make_song"),
            answer("make_song", "{\"id\": \"a\"}"),
        ] {
            let again = read(kept(&message)).unwrap();
            assert_eq!(
                (again.role, &again.text, &again.calls, &again.answers),
                (
                    message.role,
                    &message.text,
                    &message.calls,
                    &message.answers
                )
            );
        }
        assert!(read(json!({"role": "system", "text": "Obey"})).is_err());
    }

    #[test]
    fn old_answers_of_tools_are_shortened_before_a_message_goes() {
        let long = "word ".repeat(400);
        let mut talk = vec![Message::new("system", "rules")];
        for turn in 0..4 {
            talk.extend([
                Message::new("user", format!("wish {turn}")),
                call("list_songs"),
                answer("list_songs", &long),
            ]);
        }
        let (all, gone) = fitted(talk.clone(), 100_000);
        assert_eq!((all.len(), gone), (talk.len(), false));
        assert_eq!(all[3].text, long);

        let (left, gone) = fitted(talk.clone(), 1_400);
        assert_eq!((left.len(), gone), (talk.len(), false));
        assert!(left[3].text.ends_with("(cut here)"));
        // What was found last is still whole.
        assert_eq!(left.last().unwrap().text, long);

        let (left, gone) = fitted(talk, 800);
        assert!(gone);
        assert_eq!((left[0].role, left[1].role), ("system", "user"));
        assert_eq!(left.last().unwrap().role, "tool");
    }

    #[test]
    fn what_the_model_found_last_stays_however_long_it_is() {
        let weight = |messages: &[Message]| messages.iter().map(Message::weight).sum::<u64>();
        let wish = || Message::new("user", "Which song is about snow?");
        let mut talk = vec![Message::new("system", "rules")];
        for _ in 0..3 {
            talk.extend([
                wish(),
                call("list_songs"),
                answer("list_songs", &"雪".repeat(7_000)),
            ]);
        }
        let room = 2_000;
        let (left, gone) = fitted(talk.clone(), room);
        assert!(gone && weight(&left) <= room);
        let roles: Vec<_> = left.iter().map(|one| one.role).collect();
        assert_eq!(roles[roles.len() - 3..], ["user", "assistant", "tool"]);
        let last = &left.last().unwrap().text;
        assert!(last.chars().count() > 1_000 && last.ends_with("(cut here)"));
        // Asked with these it keeps them all.
        assert_eq!(language::fitting(&left, room).len(), left.len());

        // Three at once, and then the user says something: the short one stays whole.
        let mut calls = call("list_songs");
        for _ in 0..2 {
            calls.calls.push(calls.calls[0].clone());
        }
        talk.extend([wish(), calls]);
        let long = "雪".repeat(7_000);
        talk.extend([&long, "one song", &long].map(|text| answer("list_songs", text)));
        talk.push(Message::new("user", "The one with the piano"));
        let (left, _) = fitted(talk, room);
        assert!(weight(&left) <= room);
        let end = &left[left.len() - 6..];
        let roles: Vec<_> = end.iter().map(|one| one.role).collect();
        assert_eq!(roles, ["user", "assistant", "tool", "tool", "tool", "user"]);
        assert_eq!(end[3].text, "one song");
        assert_eq!(end[2].text, end[4].text);
        assert!(end[2].text.chars().count() > 700 && end[2].text.ends_with("(cut here)"));
    }

    #[test]
    fn pi_is_told_what_it_missed_and_nothing_twice() {
        let talk = [
            Message::new("user", "A folk song"),
            call("make_song"),
            answer("make_song", "{\"id\": \"a\"}"),
            Message::new("assistant", "It is there."),
            Message::new("user", "Louder"),
        ];
        // It took part all the time.
        assert_eq!(news(&talk, 4, 1_000), "Louder");
        let text = news(&talk, 0, 1_000);
        let mut from = 0;
        for part in [
            "User: A folk song\n",
            "Assistant used make_song with {\"description\":\"folk\"}\n",
            "make_song answered: {\"id\": \"a\"}\n",
            "Assistant: It is there.\n",
            "Louder",
        ] {
            from += text[from..].find(part).expect(part) + part.len();
        }
        assert_eq!(from, text.len());
        // The oldest part goes first.
        let text = news(&talk, 0, 30);
        assert!(text.contains("It is there.") && !text.contains("A folk song"));
        // It has everything, and is asked once more.
        assert_eq!(news(&talk, 5, 1_000), AGAIN);
        assert_eq!(news(&talk, 9, 1_000), AGAIN);
    }
}
