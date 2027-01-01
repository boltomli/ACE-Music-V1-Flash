//! What the song form asks a language model for: a description, lyrics or both, or a change of
//! the lyrics that are there, and the language to write them in.
use anyhow::{Result, bail};
use serde_json::Value;
use std::{cmp::Reverse, collections::HashSet};

const DESCRIBE: &str = "one to three sentences: genre, mood, main instruments, voice, tempo in BPM. Never name a real artist.";
/// The music models learned from descriptions in English.
const ENGLISH: &str = "in English, whatever language the user writes in";
const LYRICS: &str = "Every section begins with a tag on its own line, such as [Verse], [Chorus], [Bridge] or [Outro]. Write singable lines of similar length and concrete pictures instead of phrases. No chords, no notes, no explanations.";
const SHAPE: &str = "Two verses, a chorus that returns after each, and a bridge are usual.";
/// How much of a field is passed on, in letters.
const FIELD: usize = 6_000;

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Want {
    Song,
    Caption,
    Lyrics,
}

pub(super) struct Request<'a> {
    pub(super) want: Want,
    pub(super) idea: &'a str,
    pub(super) caption: &'a str,
    pub(super) lyrics: &'a str,
    pub(super) instrumental: bool,
    /// Beats a minute of the song that is covered, which a description must not change by itself.
    tempo: Option<f64>,
    /// The user reads the description and goes on writing it, so it keeps their language.
    own_words: bool,
    /// The language of the page, for ideas in Latin letters.
    locale: &'a str,
}

impl<'a> Request<'a> {
    pub(super) fn read(idea: &'a str, data: &'a Value) -> Result<Self> {
        let text = |name: &str| data[name].as_str().unwrap_or_default().trim();
        let instrumental = data["instrumental"] == true;
        let want = match data["want"].as_str() {
            // An instrumental is all description.
            None if instrumental => Want::Caption,
            None => Want::Song,
            Some("caption" | "description") => Want::Caption,
            Some("lyrics") => Want::Lyrics,
            Some(other) => bail!("Unknown request: {other}"),
        };
        Ok(Self {
            want,
            idea,
            caption: text("caption"),
            lyrics: text("lyrics"),
            instrumental,
            tempo: data["tempo"].as_f64().filter(|bpm| *bpm > 0.0),
            own_words: data["want"] == "caption",
            locale: text("locale"),
        })
    }

    /// Whether lyrics that are there are changed.
    pub(super) fn changes(&self) -> bool {
        self.want == Want::Lyrics && !self.lyrics.is_empty()
    }

    /// The language of the lyrics: one the idea asks for, that of the lyrics, that of the idea.
    pub(super) fn language(&self) -> Option<Language> {
        let kept = if self.changes() { self.lyrics } else { "" };
        asked_for(self.idea)
            .or_else(|| written_in(kept, self.locale))
            .or_else(|| written_in(self.idea, self.locale))
    }

    /// The instructions. The language stands where the answer is described: told of it anywhere
    /// else, a model that has just written the English description goes on in English.
    pub(super) fn rules(&self) -> String {
        let language = self
            .language()
            .map_or("the user's language", Language::name);
        match self.want {
            Want::Song => format!(
                "You write songs. From the user's idea write a description for a music model and the lyrics.\n\
The description is always {ENGLISH}, {DESCRIBE}\n\
The lyrics are always in {language}. {LYRICS} {SHAPE}\n\
Answer with nothing but the description in English, then a line with only ---, then the lyrics in {language}."
            ),
            Want::Caption => {
                let own = written_in(self.idea, self.locale).filter(|_| self.own_words);
                let tongue = own.map_or(ENGLISH.into(), |own| format!("in {}", own.name()));
                format!(
                    "You write descriptions of songs for a music model, always {tongue}, {DESCRIBE}\n\
Keep everything the user says about the song and add what is missing and fits.\n\
Answer with nothing but the description."
                )
            }
            // Told of the usual shape, small models add a bridge to a chorus that was to be shorter.
            Want::Lyrics if self.changes() => format!(
                "You are the editor of a song's lyrics. The user has the lyrics below and asks for one change. Make that change only where it applies, keep the sections in their order and number unless the user asks for more or fewer, and copy every other line exactly as it is. To continue or extend the lyrics means one new section after the last. {LYRICS}\n\
Answer with nothing but the whole lyrics after the change, in {language}."
            ),
            Want::Lyrics => format!(
                "You write the lyrics of songs. {LYRICS} {SHAPE}\n\
Answer with nothing but the lyrics, in {language}."
            ),
        }
    }

    pub(super) fn message(&self) -> String {
        let mut message = self.idea.to_owned();
        if self.instrumental {
            message.push_str("\n\nThe song is an instrumental: say so, and name no voice.");
        }
        if let (Some(bpm), Want::Caption) = (self.tempo, self.want) {
            message.push_str(&format!(
                "\n\nThe tempo is {} BPM unless the user names another.",
                bpm.round()
            ));
        }
        // Last, so that nothing else is taken for a line of the lyrics.
        for (name, text) in [("description", self.caption), ("lyrics", self.lyrics)] {
            if !text.is_empty() {
                let text: String = text.chars().take(FIELD).collect();
                message.push_str(&format!("\n\nThe {name} now:\n{text}"));
            }
        }
        message
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Language {
    Simplified,
    Traditional,
    Cantonese,
    English,
    Japanese,
    Korean,
    French,
    German,
    Spanish,
    Portuguese,
    Italian,
    Russian,
    Ukrainian,
    Polish,
    Dutch,
    Turkish,
    Vietnamese,
    Indonesian,
    Arabic,
    Hindi,
    Thai,
    Hebrew,
    Greek,
}
use Language::*;

impl Language {
    /// Its English name, and its code as ACE-Step 1.5 writes it in a plan.
    fn facts(self) -> (&'static str, &'static str) {
        match self {
            Simplified => ("Simplified Chinese", "zh"),
            Traditional => ("Traditional Chinese", "zh"),
            Cantonese => ("Cantonese, written in Chinese characters", "yue"),
            English => ("English", "en"),
            Japanese => ("Japanese", "ja"),
            Korean => ("Korean", "ko"),
            French => ("French", "fr"),
            German => ("German", "de"),
            Spanish => ("Spanish", "es"),
            Portuguese => ("Portuguese", "pt"),
            Italian => ("Italian", "it"),
            Russian => ("Russian", "ru"),
            Ukrainian => ("Ukrainian", "uk"),
            Polish => ("Polish", "pl"),
            Dutch => ("Dutch", "nl"),
            Turkish => ("Turkish", "tr"),
            Vietnamese => ("Vietnamese", "vi"),
            Indonesian => ("Indonesian", "id"),
            Arabic => ("Arabic", "ar"),
            Hindi => ("Hindi", "hi"),
            Thai => ("Thai", "th"),
            Hebrew => ("Hebrew", "he"),
            Greek => ("Greek", "el"),
        }
    }

    fn name(self) -> &'static str {
        self.facts().0
    }

    pub(super) fn code(self) -> &'static str {
        self.facts().1
    }
}

/// Common letters that only traditional Chinese has.
const TRADITIONAL: &str = "這們來說時會國對後學過還點開關聽愛夢裡邊風飛車燈個為與樂長東門見問間熱頭話語讓寫歲紅綠藍麼沒從經應該雲陽";

fn chinese(text: &str) -> Language {
    if text.chars().any(|letter| TRADITIONAL.contains(letter)) {
        Traditional
    } else {
        Simplified
    }
}

/// A language the idea asks the lyrics to be in. In English its name alone says little: there are
/// Spanish guitars and French horns.
fn asked_for(idea: &str) -> Option<Language> {
    let named = |names: &[&str]| names.iter().any(|name| idea.contains(name));
    if named(&["粤语", "粵語", "广东话", "廣東話"]) {
        return Some(Cantonese);
    }
    if named(&["国语", "國語", "中文", "普通话", "普通話"]) {
        return Some(chinese(idea));
    }
    for (language, names) in [
        (English, ["英文", "英语", "英語"]),
        (Japanese, ["日文", "日语", "日語"]),
        (Korean, ["韩语", "韓語", "韩文"]),
        (French, ["法语", "法語", "法文"]),
        (German, ["德语", "德語", "德文"]),
        (Spanish, ["西班牙语", "西班牙語", "西语"]),
        (Portuguese, ["葡萄牙语", "葡萄牙語", "葡语"]),
        (Italian, ["意大利语", "義大利語", "意语"]),
        (Russian, ["俄语", "俄語", "俄文"]),
    ] {
        if named(&names) {
            return Some(language);
        }
    }
    let idea = idea.to_lowercase();
    [
        (Cantonese, "cantonese"),
        (Simplified, "mandarin"),
        (Simplified, "chinese"),
    ]
    .into_iter()
    .chain(
        [
            English, Japanese, Korean, French, German, Spanish, Portuguese, Italian, Russian,
            Ukrainian, Polish, Dutch, Turkish, Vietnamese, Indonesian, Arabic, Hindi, Thai, Hebrew,
            Greek,
        ]
        .map(|language| (language, language.name())),
    )
    .find(|(_, name)| {
        let name = name.to_lowercase();
        idea.contains(&format!("in {name}"))
            || ["lyrics", "vocal", "words"]
                .iter()
                .any(|what| idea.contains(&format!("{name} {what}")))
    })
    .map(|(language, _)| language)
}

/// Languages in Latin letters: the letters each has beside a to z, words that hardly any other
/// has, which count double, and its other small words. Some are here without a name, so that
/// they are not taken for a language they share small words with.
const LATIN: [(Option<Language>, &str, &str, &str); 10] = [
    (
        Some(English),
        "é",
        "the of and with about my you",
        "a an in on for to is song",
    ),
    (
        Some(Spanish),
        "áéíóúüñ",
        "canción el los",
        "la las un una de del y en con para sobre por que mi tu",
    ),
    (
        Some(French),
        "àâæçéèêëîïôœùûüÿ",
        "chanson les une avec",
        "la le un des du de et en dans pour sur que mon toi d l",
    ),
    (
        Some(German),
        "äöüßé",
        "lied der ein eine einen und über für ich",
        "die das den dem des im in mit von du",
    ),
    (
        Some(Portuguese),
        "áâãàçéêíóôõú",
        "canção uma um com não",
        "o a os as de do da e em no na para sobre que música meu",
    ),
    (
        Some(Italian),
        "àèéìíîòóùú",
        "canzone gli della sul",
        "il lo la le un una di del e in con per su che mio",
    ),
    (
        Some(Dutch),
        "éèëïóöü",
        "een het liedje lied van voor met",
        "de in en op over is te mijn",
    ),
    (
        Some(Polish),
        "ąćęłńóśźż",
        "piosenka piosenkę jest nie dla",
        "a i o w z do na to",
    ),
    (
        Some(Indonesian),
        "",
        "lagu tentang yang dan untuk dengan",
        "di ke dari ini itu aku",
    ),
    // Swedish, Norwegian and Danish.
    (
        None,
        "åäöæøé",
        "sang sång låt om och og jag jeg",
        "en et ett den det i på av for til",
    ),
];

/// The language of a text, by its letters, or by its small words when these are Latin. `None`
/// when that does not say: a wrong name would have the lyrics written in that language.
fn written_in(text: &str, locale: &str) -> Option<Language> {
    let text = text.to_lowercase();
    let any = |from: char, to: char| text.chars().any(|letter| (from..=to).contains(&letter));
    let one_of = |letters: &str| text.chars().any(|letter| letters.contains(letter));
    if any('\u{3040}', '\u{30ff}') {
        return Some(Japanese);
    }
    if any('\u{ac00}', '\u{d7a3}') {
        return Some(Korean);
    }
    if any('\u{4e00}', '\u{9fff}') {
        return Some(chinese(&text));
    }
    if any('\u{0400}', '\u{04ff}') {
        return match () {
            // Serbian, Macedonian and Belarusian.
            _ if one_of("ђјљњћџѓќѕў") => None,
            _ if one_of("іїєґ") => Some(Ukrainian),
            _ => Some(Russian),
        };
    }
    if any('\u{0600}', '\u{06ff}') {
        // Persian and Urdu have letters of their own.
        return (!one_of("پچژگٹڈڑںےک")).then_some(Arabic);
    }
    for (language, from, to) in [
        (Hindi, '\u{0900}', '\u{097f}'),
        (Thai, '\u{0e00}', '\u{0e7f}'),
        (Hebrew, '\u{05d0}', '\u{05ea}'),
        (Greek, '\u{0370}', '\u{03ff}'),
        (Vietnamese, '\u{1ea0}', '\u{1ef9}'),
    ] {
        if any(from, to) {
            return Some(language);
        }
    }
    for (language, letters) in [(Vietnamese, "ơư"), (Polish, "łżźśń"), (Turkish, "ğı")] {
        // Azerbaijani has the Turkish letters and one more.
        if one_of(letters) && !one_of("ə") {
            return Some(language);
        }
    }
    let words: HashSet<_> = text.split(|letter: char| !letter.is_alphabetic()).collect();
    let count = |small: &str| small.split(' ').filter(|word| words.contains(word)).count();
    let mut found: Vec<_> = LATIN
        .into_iter()
        .filter(|(_, letters, ..)| {
            text.chars().all(|letter| {
                letter.is_ascii() || !letter.is_alphabetic() || letters.contains(letter)
            })
        })
        .map(|(language, _, own, small)| {
            let here = language.is_some_and(|language| locale.starts_with(language.code()));
            (2 * count(own) + count(small), here, language)
        })
        .collect();
    found.sort_by_key(|(points, here, _)| Reverse((*points, *here)));
    let (points, here, language) = *found.first()?;
    let next = found.get(1).map_or(0, |(points, ..)| *points);
    // The language of the page settles a tie, and a single word.
    (points > 0 && here || points > 1 && points > next)
        .then_some(language)
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_form_gets_what_it_asks_for() {
        let read = |data: Value| Request::read("x", &data).map(|one| one.want).ok();
        assert_eq!(read(json!({})), Some(Want::Song));
        assert_eq!(read(json!({"want": "lyrics"})), Some(Want::Lyrics));
        assert_eq!(read(json!({"instrumental": true})), Some(Want::Caption));
        assert_eq!(read(json!({"want": "chords"})), None);

        let data = json!({});
        let song = Request::read("深夜骑车回家", &data).unwrap();
        assert!(song.rules().ends_with("the lyrics in Simplified Chinese."));
        assert!(song.rules().contains(SHAPE));
        let data = json!({"want": "lyrics", "caption": "Folk", "lyrics": "Rain on the roof"});
        let change = Request::read("副歌更短", &data).unwrap();
        assert!(change.changes() && !change.rules().contains(SHAPE));
        assert!(change.rules().ends_with("in English."));
        assert_eq!(
            change.message(),
            "副歌更短\n\nThe description now:\nFolk\n\nThe lyrics now:\nRain on the roof"
        );
        let data = json!({"instrumental": true});
        let quiet = Request::read("雨天", &data).unwrap();
        assert!(quiet.message().contains("instrumental"));
        assert!(quiet.rules().contains(ENGLISH));
        let data = json!({"want": "caption", "tempo": 73.6});
        let cover = Request::read("Jazz", &data).unwrap();
        assert!(cover.message().contains("The tempo is 74 BPM unless"));
        // Somebody who expands their own description goes on reading it.
        let data = json!({"want": "caption"});
        let expanded = Request::read("城市流行，女声", &data).unwrap();
        assert!(expanded.rules().contains("always in Simplified Chinese"));
    }

    #[test]
    fn lyrics_are_in_the_language_of_the_idea_or_one_it_asks_for() {
        for (idea, locale, language) in [
            ("夏の終わり", "zh", Some(Japanese)),
            ("비 오는 날", "zh", Some(Korean)),
            ("寫給夏天的歌", "en", Some(Traditional)),
            ("写一首关于海的英文歌", "zh", Some(English)),
            ("粤语，讲旧街坊", "zh", Some(Cantonese)),
            ("una canción sobre el mar", "en", Some(Spanish)),
            ("une nuit d'été", "en", Some(French)),
            ("ein Lied über den Winter", "en", Some(German)),
            ("uma canção sobre o mar", "en", Some(Portuguese)),
            ("una canzone sul mare", "en", Some(Italian)),
            ("Spanish guitar ballad about rain", "es", Some(English)),
            ("a slow song in French", "en", Some(French)),
            ("rock", "zh", None),
            ("piosenka o miłości", "en", Some(Polish)),
            ("piosenka o deszczu na dachu", "pt-BR", Some(Polish)),
            ("een liedje over de zee", "en", Some(Dutch)),
            ("lagu tentang hujan di malam hari", "en", Some(Indonesian)),
            ("bài hát về mùa mưa", "en", Some(Vietnamese)),
            ("yağmur hakkında bir şarkı", "en", Some(Turkish)),
            ("пісня про море", "en", Some(Ukrainian)),
            ("песня о море", "en", Some(Russian)),
            ("песма о љубави", "en", None),
            ("أغنية عن البحر", "en", Some(Arabic)),
            ("बारिश पर एक गाना", "en", Some(Hindi)),
            ("en sång om havet", "fr", None),
            ("en sang om havet", "en", None),
            ("cântec despre ploaie și mare", "fr", None),
            // One word says enough only on a page in that language.
            ("canción triste", "en", Some(Spanish)),
            ("la pluie", "en", None),
            ("la pluie", "fr", Some(French)),
            ("la lluvia", "es", Some(Spanish)),
            ("a ballad in Polish", "en", Some(Polish)),
        ] {
            let data = json!({"locale": locale});
            assert_eq!(
                Request::read(idea, &data).unwrap().language(),
                language,
                "{idea}"
            );
        }
    }
}
