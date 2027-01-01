//! The lyrics of a song with the time each line is sung, to follow them on the page and as an
//! LRC file.
//!
//! A recognizer hears words and their times in the voice of the song (`lyrics/TRACK.json`, the
//! file the editor's transcription writes too). Here those words are laid on the lyrics the song
//! was made from, which are right where the recognizer misheard. Nothing else is kept: lyrics
//! that are changed afterwards, and a song transcribed in the editor, have their times at once.
use super::{App, api::Reply, stems};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::sync::Arc;

/// Words further apart than this belong to different places of the song, in seconds.
const APART: f64 = 4.0;
/// A pause after a line that an LRC file shows as an empty line, in seconds.
const PAUSE: f64 = 4.0;

struct Heard {
    text: String,
    start: f64,
    end: f64,
}

/// One line of the lyrics that is sung. `row` counts all lines of the text, tags and empty ones
/// too. An `estimated` line was not heard itself: its time follows from the lines around it.
#[derive(Debug, Clone, PartialEq)]
struct Line {
    row: usize,
    text: String,
    start: f64,
    end: f64,
    estimated: bool,
}

/// A script written without spaces, or with spaces a recognizer sets elsewhere: each character
/// counts for itself.
fn wide(c: char) -> bool {
    matches!(u32::from(c), 0x0E00..=0x0EFF | 0x1000..=0x109F | 0x1780..=0x17FF | 0x3040..=0x30FF
        | 0x3400..=0x9FFF | 0xAC00..=0xD7AF | 0xF900..=0xFAFF | 0x20000..=0x3FFFF)
}

/// The words of a text as they are compared: small letters, without marks.
fn words(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut word = String::new();
    for c in text.chars().flat_map(char::to_lowercase) {
        let c = match u32::from(c) {
            full @ 0xFF01..=0xFF5E => char::from_u32(full - 0xFEE0).unwrap_or(c),
            katakana @ 0x30A1..=0x30F6 => char::from_u32(katakana - 0x60).unwrap_or(c),
            _ => c,
        };
        if matches!(c, '\'' | '’') {
            continue;
        }
        if c.is_alphanumeric() && !wide(c) {
            word.push(c);
            continue;
        }
        if !word.is_empty() {
            found.push(std::mem::take(&mut word));
        }
        if c.is_alphanumeric() {
            found.push(c.to_string());
        }
    }
    if !word.is_empty() {
        found.push(word);
    }
    found
}

/// What the recognizer heard, in the same words; one it wrote together shares its time out.
fn heard(list: &Value) -> Vec<Heard> {
    let mut found: Vec<Heard> = Vec::new();
    for item in list.as_array().into_iter().flatten() {
        let (Some(start), Some(end)) = (item["start"].as_f64(), item["end"].as_f64()) else {
            continue;
        };
        let parts = words(item["word"].as_str().unwrap_or_default());
        let each = (end - start).max(0.0) / parts.len().max(1) as f64;
        for (index, text) in parts.into_iter().enumerate() {
            let start = start + each * index as f64;
            found.push(Heard {
                text,
                start,
                end: start + each,
            });
        }
    }
    found
}

/// How much a heard word is the written one: 2 when it is, 1 when it sounds as if, else 0.
fn alike(written: &str, heard: &str) -> usize {
    if written == heard {
        return 2;
    }
    let (a, b): (Vec<char>, Vec<char>) = (written.chars().collect(), heard.chars().collect());
    let longest = a.len().max(b.len());
    if longest < 3 {
        return 0;
    }
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut corner = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let changed = corner + usize::from(x != y);
            corner = row[j + 1];
            row[j + 1] = changed.min(corner + 1).min(row[j] + 1);
        }
    }
    usize::from(row[b.len()] * 2 <= longest)
}

/// The heard word each written word goes with, in order, and how much they are alike.
///
/// This is the best alignment of the two texts with affine gaps, so that a verse that was not
/// sung, or was sung twice, is left out as a whole and not scattered over the song.
fn pairs(written: &[String], heard: &[Heard]) -> Vec<Option<(usize, usize)>> {
    const OPEN: i32 = -10;
    const MORE: i32 = -1;
    const NEVER: i32 = i32::MIN / 2;
    // The last step: a pair, a written word nobody sang, a heard word nobody wrote.
    const PAIR: usize = 0;
    const UNSUNG: usize = 1;
    const EXTRA: usize = 2;
    let width = heard.len() + 1;
    let best = |cell: [i32; 3]| {
        // Of two places that fit as well the earlier one counts: what is left over comes last.
        let mut at = UNSUNG;
        for step in [EXTRA, PAIR] {
            if cell[step] > cell[at] {
                at = step;
            }
        }
        (cell[at], at)
    };
    let mut from = vec![[0u8; 3]; (written.len() + 1) * width];
    let mut above = vec![[NEVER; 3]; width];
    above[0][PAIR] = 0;
    for j in 1..width {
        above[j][EXTRA] = if j == 1 {
            OPEN
        } else {
            above[j - 1][EXTRA] + MORE
        };
        from[j][EXTRA] = if j == 1 { PAIR } else { EXTRA } as u8;
    }
    for (i, word) in written.iter().enumerate() {
        let mut row = vec![[NEVER; 3]; width];
        for j in 0..width {
            let step = &mut from[(i + 1) * width + j];
            if j > 0 {
                let (score, at) = best(above[j - 1]);
                row[j][PAIR] = score + [-5, 10, 20][alike(word, &heard[j - 1].text)];
                step[PAIR] = at as u8;
                let mut left = row[j - 1].map(|score| score + OPEN);
                left[EXTRA] = row[j - 1][EXTRA] + MORE;
                let (score, at) = best(left);
                row[j][EXTRA] = score;
                step[EXTRA] = at as u8;
            }
            let mut up = above[j].map(|score| score + OPEN);
            up[UNSUNG] = above[j][UNSUNG] + MORE;
            let (score, at) = best(up);
            row[j][UNSUNG] = score;
            step[UNSUNG] = at as u8;
        }
        above = row;
    }
    let mut found = vec![None; written.len()];
    let (mut i, mut j) = (written.len(), heard.len());
    let (_, mut step) = best(above[j]);
    while i > 0 || j > 0 {
        let before = from[i * width + j][step] as usize;
        match step {
            PAIR => {
                (i, j) = (i - 1, j - 1);
                found[i] = Some((j, alike(&written[i], &heard[j].text)));
            }
            UNSUNG => i -= 1,
            _ => j -= 1,
        }
        step = before;
    }
    found
}

/// The lines of the lyrics that are words to sing: (row, stanza, text, in brackets as a whole).
/// A tag such as `[Chorus]` or an empty line begins a new stanza.
fn sung(lyrics: &str) -> Vec<(usize, usize, String, bool)> {
    let mut stanza = 0;
    let mut found = Vec::new();
    for (row, line) in lines_of(lyrics).enumerate() {
        let mut text = String::new();
        let mut depth = 0usize;
        for c in line.chars() {
            match c {
                '[' | '【' | '［' => depth += 1,
                ']' | '】' | '］' => depth = depth.saturating_sub(1),
                _ if depth == 0 => text.push(c),
                _ => {}
            }
        }
        let text = text.trim().to_owned();
        if words(&text).is_empty() {
            stanza += 1;
            continue;
        }
        let aside = text.starts_with(['(', '（']) && text.ends_with([')', '）']);
        found.push((row, stanza, text, aside));
    }
    found
}

/// The rows of the lyrics as the page shows them.
fn lines_of(lyrics: &str) -> impl Iterator<Item = &str> {
    lyrics.trim().split('\n')
}

/// Where a line is sung after what was heard of it: its densest part, for a word of it may also
/// turn up far away. The second value says whether enough of it was heard to be sure.
fn place(
    pairs: &[Option<(usize, usize)>],
    heard: &[Heard],
    after: f64,
) -> Option<(f64, f64, bool)> {
    let found: Vec<(usize, usize, usize)> = pairs
        .iter()
        .enumerate()
        .filter_map(|(at, pair)| pair.map(|(word, alike)| (at, word, alike)))
        .collect();
    let weight = |part: &[(usize, usize, usize)]| part.iter().map(|(.., alike)| alike).sum();
    let part = found
        .chunk_by(|(_, one, _), (_, next, _)| heard[*next].start - heard[*one].end <= APART)
        .rev()
        .max_by_key(|part| (weight(part), part.len()))?;
    let weight: usize = weight(part);
    let sure = weight * 3 >= pairs.len() * 2;
    if !sure && part.len() * 2 < pairs.len() {
        return None;
    }
    let ((first, begin, _), (last, finish, _)) = (part[0], part[part.len() - 1]);
    let (start, end) = (heard[begin].start, heard[finish].end);
    // The first and last words may not have been heard: they take as long as the others.
    let word = ((end - start) / (last - first + 1) as f64).clamp(0.1, 0.6);
    let start = (start - word * first as f64).max(after.min(start));
    Some((start, end + word * (pairs.len() - 1 - last) as f64, sure))
}

/// The lines of the lyrics with their times. Those nobody sang are left out.
fn timed(lyrics: &str, heard: &[Heard], length: f64) -> Vec<Line> {
    let sung = sung(lyrics);
    let written: Vec<Vec<String>> = sung.iter().map(|(_, _, text, _)| words(text)).collect();
    let pairs = pairs(&written.concat(), heard);
    let mut times: Vec<Option<(f64, f64, bool)>> = Vec::with_capacity(sung.len());
    let (mut at, mut after) = (0, 0.0);
    for line in &written {
        let time = place(&pairs[at..at + line.len()], heard, after);
        after = time.map_or(after, |(_, end, _)| end);
        at += line.len();
        times.push(time);
    }
    // Words that were heard, but not as these, count between lines that are sure.
    let sure = |time: &Option<(f64, f64, bool)>| time.is_some_and(|(.., sure)| sure);
    let (first, last) = (times.iter().position(sure), times.iter().rposition(sure));
    for (index, time) in times.iter_mut().enumerate() {
        if !sure(time) && !(first < Some(index) && Some(index) < last) {
            *time = None;
        }
    }
    estimate(&sung, &mut times, length);
    let mut lines: Vec<Line> = sung
        .into_iter()
        .zip(times)
        .filter_map(|((row, _, text, _), time)| {
            let (start, end, sure) = time?;
            Some(Line {
                row,
                text,
                start,
                end,
                estimated: !sure,
            })
        })
        .collect();
    for index in 1..lines.len() {
        let start = lines[index].start.max(lines[index - 1].start);
        lines[index].start = start;
        lines[index].end = lines[index].end.max(start);
        lines[index - 1].end = lines[index - 1].end.min(start);
    }
    lines
}

/// The usual time from one line of a stanza to the next in this song.
fn pace(sung: &[(usize, usize, String, bool)], times: &[Option<(f64, f64, bool)>]) -> Option<f64> {
    let mut steps: Vec<f64> = (1..times.len())
        .filter(|index| sung[*index].1 == sung[index - 1].1)
        .filter_map(|index| Some(times[index]?.0 - times[index - 1]?.0))
        .filter(|step| *step > 0.0)
        .collect();
    steps.sort_by(f64::total_cmp);
    steps.get(steps.len() / 2).copied()
}

/// Give lines that were not heard the time they most likely have: a step after the line before
/// them in their stanza, or before the one after them. A stanza of which nothing was heard was
/// not sung, and neither was a line there is no room for.
fn estimate(
    sung: &[(usize, usize, String, bool)],
    times: &mut [Option<(f64, f64, bool)>],
    length: f64,
) {
    let Some(pace) = pace(sung, times) else {
        return;
    };
    let mut index = 0;
    while index < times.len() {
        if times[index].is_some() {
            index += 1;
            continue;
        }
        let end = (index..times.len())
            .find(|at| times[*at].is_some())
            .unwrap_or(times.len());
        let before = index.checked_sub(1);
        // Asides such as "(guitar solo)" are often not sung: they take no part.
        let stanza = |near: Option<usize>| -> Vec<usize> {
            (index..end)
                .filter(|at| near.is_some_and(|near| sung[near].1 == sung[*at].1) && !sung[*at].3)
                .collect()
        };
        let follow = stanza(before);
        let mut lead = stanza((end < times.len()).then_some(end));
        lead.retain(|at| !follow.contains(at));
        let from = before.map_or(0.0, |at| times[at].unwrap().0);
        let until = times.get(end).map_or(length, |time| time.unwrap().0);
        let room = (until - from) / (follow.len() + lead.len() + 1) as f64;
        if room >= pace / 2.0 {
            let step = pace.min(room);
            for (count, at) in (1..).zip(follow) {
                let start = from + step * f64::from(count);
                times[at] = Some((start, start + step, false));
            }
            for (count, at) in (1..).zip(lead.into_iter().rev()) {
                let start = until - step * f64::from(count);
                times[at] = Some((start, start + step, false));
            }
        }
        index = end;
    }
}

fn stamp(seconds: f64) -> String {
    let hundredths = (seconds.max(0.0) * 100.0).round() as u64;
    format!(
        "[{:02}:{:02}.{:02}]",
        hundredths / 6000,
        hundredths / 100 % 60,
        hundredths % 100
    )
}

/// The lines as an LRC file, which players show while the song plays.
fn lrc(title: &str, lines: &[Line]) -> String {
    let title = title.replace(['\n', '\r', '[', ']'], " ");
    let mut text = format!("[ti:{}]\n", title.trim());
    for (index, line) in lines.iter().enumerate() {
        text += &format!("{}{}\n", stamp(line.start), line.text);
        if lines
            .get(index + 1)
            .is_none_or(|next| next.start - line.end >= PAUSE)
        {
            text += &format!("{}\n", stamp(line.end));
        }
    }
    text
}

pub(super) fn valid_action(action: &str) -> bool {
    matches!(action, "timed-lyrics" | "timed-lyrics.lrc")
}

/// `GET /api/sessions/{id}/timed-lyrics` has the lines there are, `.lrc` is the file of them, and
/// `POST` has the song listened to. That runs like the tasks of the editor: one at a time for a
/// song, and `stems/cancel` ends it.
pub(super) fn route(
    app: &Arc<App>,
    method: &str,
    id: &str,
    action: &str,
    data: &Value,
) -> Result<Reply> {
    let song = app.store.lock().unwrap().get(id)?;
    let lyrics = song.options["lyrics"].as_str().unwrap_or_default();
    let count = sung(lyrics).len();
    if method == "POST" {
        ensure!(count > 0, "This song has no lyrics to sing");
        stems::listen(app, id, data)?;
    }
    let found = stems::words(app, id);
    let length = song.samples as f64 / 48000.0;
    let lines = timed(lyrics, &heard(&found["heard"]["words"]), length);
    if action.ends_with(".lrc") {
        ensure!(method == "GET", "Not found");
        ensure!(!lines.is_empty(), "These lyrics have no times yet");
        let title = song.public()["song"]["title"].take();
        let mut reply = Reply::json(Value::Null)?;
        reply.media = "text/plain; charset=utf-8".into();
        reply.body = lrc(title.as_str().unwrap_or_default(), &lines).into_bytes();
        reply.download = Some(format!(
            "attachment; filename=\"acemusic-{}.lrc\"",
            id.get(..8).context("Invalid song")?
        ));
        return Ok(reply);
    }
    Reply::json(json!({
        "id": id,
        "lines": lines.iter().map(|line| json!({
            "row": line.row, "text": line.text, "estimated": line.estimated,
            "start": (line.start * 1000.0).round() / 1000.0,
            "end": (line.end * 1000.0).round() / 1000.0,
        })).collect::<Vec<_>>(),
        "sung": count,
        "track": found["track"],
        // A song that is only written has nothing to listen to.
        "source": if song.samples > 0 { found["source"].clone() } else { Value::Null },
        "model": found["heard"]["model"],
        "language": found["heard"]["language"],
        "job": found["job"],
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Words as a recognizer gives them: "word@start", each ending where the next one begins,
    /// half a second later at most.
    fn said(text: &str) -> Vec<Heard> {
        let list: Vec<(&str, f64)> = text
            .split_whitespace()
            .map(|part| {
                let (word, start) = part.rsplit_once('@').unwrap();
                (word, start.parse().unwrap())
            })
            .collect();
        let items: Vec<Value> = list
            .iter()
            .enumerate()
            .map(|(index, (word, start))| {
                let next = list.get(index + 1).map_or(f64::MAX, |(_, next)| *next);
                json!({"word": word, "start": start, "end": next.min(start + 0.5)})
            })
            .collect();
        heard(&json!(items))
    }

    fn starts(lines: &[Line]) -> Vec<(usize, f64, bool)> {
        lines
            .iter()
            .map(|line| (line.row, (line.start * 10.0).round() / 10.0, line.estimated))
            .collect()
    }

    // A song made with this program and the words Qwen3-ASR 0.6B heard in its separated voice.
    const SONG: &str = "[Verse]
Streetlights hum along the river
Paper boats and borrowed time
Every window holds a story
Every story rhymes with mine

[Chorus]
Hold the night a little longer
Let the city sing us home
We were never meant to wander
We were never meant to roam

[Verse]
Coffee cups and quiet thunder
Footsteps echo down the hall
You said everything is changing
I said nothing changes all

[Chorus]
Hold the night a little longer
Let the city sing us home
We were never meant to wander
We were never meant to roam

[Outro]
Sing us home
";
    const WORDS: &str = "Streetlights@0.3 hum@1.2 along@1.5 the@1.9 river@2.0 Paper@4.4 \
        boats@5.2 in@5.5 borrowed@5.6 time@6.4 Every@8.5 window@9.2 holds@9.8 a@10.2 story@10.3 \
        Every@12.6 story@13.1 rhymes@13.8 with@14.2 mine@14.6 Hold@18.5 the@19.0 night@19.2 \
        a@20.0 little@20.2 longer@21.7 Let@23.0 the@23.3 city@23.4 sing@24.0 us@24.8 home@25.2 \
        We@27.3 were@27.5 Who@28.9 wonder@29.4 Oh@46.4 Coffee@49.1 cups@49.9 and@50.2 \
        quiet@50.4 thunder@51.0 Footsteps@53.2 echo@54.0 down@54.4 the@54.9 hall@55.1 You@57.3 \
        said@57.7 everything@58.1 is@58.9 changing@59.3 I@61.4 said@61.6 nothing@62.0 \
        changes@62.6 Tonight@68.0 The@71.8 city@72.1 sing@72.9 us@73.6 home@74.1 And@77.3 \
        to@78.0 wonder@79.2 We@80.2 were@80.4 never@80.6 meant@82.1 to@82.3 lose@83.6 Ooh@87.0 \
        Ooh@90.6 Ooh@95.2 死@98.8 我@99.3 丑@99.4";

    #[test]
    fn a_real_song_has_its_lines_in_time() {
        let lines = timed(SONG, &said(WORDS), 102.0);
        let found = starts(&lines);
        let start = |row: usize| found.iter().find(|line| line.0 == row).copied();
        for (row, at) in [
            (1, 0.3),
            (2, 4.4),
            (3, 8.5),
            (4, 12.6),
            (7, 18.5),
            (8, 23.0),
            (9, 27.3),
            (13, 49.1),
            (14, 53.2),
            (15, 57.3),
            (16, 61.4),
            (22, 80.2),
        ] {
            assert_eq!(start(row), Some((row, at, false)), "{found:?}");
        }
        // "We were never meant to roam" was not heard: it follows a line later, long before the
        // next verse. Of the second chorus's first line only "Tonight" was.
        let (_, roam, estimated) = start(10).unwrap();
        assert!(estimated && (30.0..33.0).contains(&roam), "{roam}");
        let (_, hold, estimated) = start(19).unwrap();
        assert!(estimated && (66.0..69.0).contains(&hold), "{hold}");
        assert!((70.5..72.0).contains(&start(20).unwrap().1));
        // The outro was not sung.
        assert_eq!(lines.last().unwrap().row, 22);
        for pair in lines.windows(2) {
            assert!(pair[0].start < pair[1].start && pair[0].end <= pair[1].start);
        }
    }
    /// Each word half a second after the one before, from a time on.
    fn steady(text: &str, from: f64) -> String {
        (text.split_whitespace().enumerate())
            .map(|(index, word)| format!("{word}@{} ", from + index as f64 * 0.5))
            .collect()
    }

    #[test]
    fn a_line_that_is_written_twice_and_sung_once_is_the_first_one() {
        let lyrics = "red sun rising\nblue moon falling\n\nred sun rising\nblue moon falling";
        let once = said(&steady("red sun rising blue moon falling", 10.0));
        assert_eq!(
            starts(&timed(lyrics, &once, 60.0)),
            [(0, 10.0, false), (1, 11.5, false)]
        );
    }

    #[test]
    fn a_verse_that_is_sung_again_does_not_move_the_lines_after_it() {
        let lyrics = "red sun rising\nblue moon falling\n\nnobody knows my name";
        let verse = "red sun rising blue moon falling";
        let heard = [
            steady(verse, 10.0),
            steady(verse, 20.0),
            steady("nobody knows my name", 30.0),
        ]
        .concat();
        let lines = timed(lyrics, &said(&heard), 60.0);
        assert_eq!(lines.len(), 3);
        assert!(lines[1].end - lines[0].start < 4.0, "{lines:?}");
        assert_eq!(lines[2].start, 30.0);
    }

    #[test]
    fn chinese_is_followed_character_by_character_past_misheard_ones() {
        let lyrics = "[主歌]\n城市的灯光 慢慢亮起\n我在人海里寻找你\n\n（吉他独奏）\n\n［副歌］ 让风带我走\n去有你的地方";
        // 灯光 and 寻找 are heard as words that sound the same.
        let words = json!([
            {"word": "城市的", "start": 10.0, "end": 11.5},
            {"word": "登光", "start": 11.5, "end": 12.5},
            {"word": "慢慢", "start": 13.0, "end": 14.0},
            {"word": "亮起", "start": 14.0, "end": 15.0},
            {"word": "我在人海里", "start": 16.0, "end": 18.5},
            {"word": "巡找你", "start": 18.5, "end": 20.0},
            {"word": "让风带我走", "start": 40.0, "end": 42.5},
            {"word": "去有你的地方", "start": 43.0, "end": 46.0},
        ]);
        let lines = timed(lyrics, &heard(&words), 60.0);
        assert_eq!(
            starts(&lines),
            [
                (1, 10.0, false),
                (2, 16.0, false),
                (6, 40.0, false),
                (7, 43.0, false)
            ]
        );
        assert_eq!(lines[0].end, 15.0);
        assert_eq!(lines[1].end, 20.0);
    }

    #[test]
    fn marks_and_letter_forms_do_not_matter() {
        assert_eq!(words("Don’t STOP, ｎｏｗ!"), ["dont", "stop", "now"]);
        assert_eq!(words("カフェで 사랑"), ["か", "ふ", "ぇ", "で", "사", "랑"]);
        assert!(words("— … ♪").is_empty());
        assert_eq!(alike("wander", "wonder"), 1);
        assert_eq!(alike("we", "me"), 0);
    }

    #[test]
    fn only_words_to_sing_are_lines() {
        let found =
            sung("\n[Verse]\r\nFirst line\r\n\r\n[Hook] Second (oh)\n(guitar solo)\n[Outro]\n");
        let rows: Vec<_> = found
            .iter()
            .map(|(row, _, text, aside)| (*row, text.as_str(), *aside))
            .collect();
        assert_eq!(
            rows,
            [
                (1, "First line", false),
                (3, "Second (oh)", false),
                (4, "(guitar solo)", true)
            ]
        );
        assert!(sung("[Instrumental]").is_empty());
        assert!(timed("[Instrumental]", &said("oh@1"), 10.0).is_empty());
        assert!(timed("Words", &[], 10.0).is_empty());
    }

    #[test]
    fn a_line_without_room_or_after_the_end_is_not_estimated() {
        let lyrics = "red sun rising\nblue moon falling\nnever ever heard\ngreen leaves dancing\nnot this either";
        let heard = [
            steady("red sun rising", 10.0),
            steady("blue moon falling", 14.0),
            steady("green leaves dancing", 16.0),
        ]
        .concat();
        let rows = |length| -> Vec<usize> {
            timed(lyrics, &said(&heard), length)
                .iter()
                .map(|line| line.row)
                .collect()
        };
        assert_eq!(rows(18.0), [0, 1, 3]);
    }

    #[test]
    fn an_lrc_file_has_the_title_the_lines_and_the_long_pauses() {
        let line = |row, text: &str, start, end| Line {
            row,
            text: text.into(),
            start,
            end,
            estimated: false,
        };
        let lines = [
            line(1, "First", 0.344, 2.0),
            line(2, "Second", 3.0, 5.0),
            line(5, "Third", 65.996, 70.5),
        ];
        assert_eq!(
            lrc("My [new]\nsong", &lines),
            "[ti:My  new  song]\n[00:00.34]First\n[00:03.00]Second\n[00:05.00]\n[01:06.00]Third\n[01:10.50]\n"
        );
    }
}
