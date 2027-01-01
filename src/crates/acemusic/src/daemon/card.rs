//! Who uses the graphics card. The music models come first, then pictures, and last the
//! language models that write words, which can also do that on the processor.
use super::{App, pictures::Hold};
use acemusic::{
    addons::API_MODEL,
    language::{self, Model},
};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// How long Ollama may take to finish a reply and unload its model.
const PATIENCE: Duration = Duration::from_secs(60);

/// The Ollama model this service used last. Ollama keeps it on the graphics card after a reply.
#[derive(Default)]
pub(super) struct Guest {
    used: Mutex<Option<Model>>,
    leaving: Arc<AtomicUsize>,
}

impl Guest {
    pub(super) fn came(&self, model: &Model) {
        if model.kind == language::Kind::Ollama && model.here() {
            *self.used.lock().unwrap() = Some(model.clone());
        }
    }

    pub(super) fn make_way(&self) {
        let Some(model) = self.used.lock().unwrap().take() else {
            return;
        };
        self.leaving.fetch_add(1, Ordering::AcqRel);
        let leaving = self.leaving.clone();
        thread::spawn(move || {
            let since = Instant::now();
            language::unload(&model);
            while language::loaded(&model) && since.elapsed() < PATIENCE {
                thread::sleep(Duration::from_millis(250));
            }
            leaving.fetch_sub(1, Ordering::AcqRel);
        });
    }

    fn gone(&self) -> bool {
        self.leaving.load(Ordering::Acquire) == 0
    }
}

impl App {
    /// Free the graphics card for work that comes first: a picture being drawn stops until
    /// later, and the language model goes unless it is writing.
    pub(super) fn make_way(&self) {
        self.pictures.make_way();
        self.writers_make_way();
    }

    fn writers_make_way(&self) {
        self.writer.make_way();
        self.guest.make_way();
    }

    /// Ask the language models to leave, and whether they have. To be asked again until they have.
    pub(super) fn writers_gone(&self) -> bool {
        self.writers_make_way();
        self.writer.gone(false) && self.guest.gone()
    }

    /// Wait until the language models have left. Only after the work that needs the card is marked
    /// as running (`card_taken`): the next reply is then written without it.
    pub(super) fn clear_writers(&self) {
        while !self.writers_gone() && !self.closing.load(Ordering::Acquire) {
            thread::sleep(Duration::from_millis(100));
        }
    }

    /// The card for work that nothing else marks as running, for as long as this lives.
    pub(super) fn take_card(&self) -> Hold<'_> {
        let held = self.pictures.hold();
        self.clear_writers();
        held
    }

    pub(super) fn warming(&self) -> bool {
        self.info.lock().unwrap()["readiness"] == "warming"
    }

    /// Whether songs are made elsewhere, so that they need nothing of this computer.
    pub(super) fn songs_online(&self) -> bool {
        self.launch["model"] == API_MODEL
    }

    /// Whether the card belongs to something that takes more of its memory as it goes, so that a
    /// language model has to write without it.
    pub(super) fn card_taken(&self) -> bool {
        // Apple silicon has one memory for everything: writing on the processor saves none.
        self.launch["hardware"]["unified_memory"] != true
            && (self.warming()
                || self.pictures.working()
                || !self.separations.idle()
                || self.profiles.lock().unwrap().active()
                || (self.assigned.load(Ordering::Acquire) && !leaves_room(&self.launch)))
    }
}

/// Whether a song needs no more memory than the models hold already. Resident Flash has claimed all
/// of its own by the end of its warm-up; models that take turns on the card come and go.
fn leaves_room(launch: &serde_json::Value) -> bool {
    let applied = &launch["applied"];
    launch["model"] == API_MODEL
        || (launch["model"].as_str().unwrap_or("flash") == "flash"
            && applied["staged"] == false
            && applied["low_vram"] != true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_song_leaves_room_only_beside_models_that_stay() {
        for (launch, room) in [
            (
                json!({"applied": {"staged": false, "low_vram": false}}),
                true,
            ),
            (
                json!({"applied": {"staged": false, "low_vram": true}}),
                false,
            ),
            (
                json!({"applied": {"staged": true, "low_vram": false}}),
                false,
            ),
            // Nothing was planned: nothing is known.
            (json!({"applied": null}), false),
            // Its memory grows with the length of the song.
            (
                json!({"model": "ace-step-1.5", "applied": {"staged": false}}),
                false,
            ),
            (json!({"model": API_MODEL, "applied": {}}), true),
        ] {
            assert_eq!(leaves_room(&launch), room, "{launch}");
        }
    }
}
