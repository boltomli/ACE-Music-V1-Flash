//! The web page's files, compiled into the program, and a version that changes when any of them does.

/// Every file `static_file` serves.
const STATIC_PATHS: [&str; 127] = [
    "/",
    "/app.js",
    "/ask.js",
    "/steady.js",
    "/stage-timeline.js",
    "/profile.js",
    "/i18n.js",
    "/locale.js",
    "/licenses.js",
    "/translations.js",
    "/score.js",
    "/spin.js",
    "/spin-words.js",
    "/spin-mix.js",
    "/spin-view.js",
    "/spin-swirl.js",
    "/spin-film.js",
    "/studio.js",
    "/timed-lyrics.js",
    "/studio-roll.js",
    "/studio-synth.js",
    "/score-worker.js",
    "/project.js",
    "/project-edit.js",
    "/project-beats.js",
    "/project-joins.js",
    "/project-pace.js",
    "/project-pen.js",
    "/project-lines.js",
    "/project-bin.js",
    "/project-cuts.js",
    "/project-export.js",
    "/project-files.js",
    "/project-loud.js",
    "/project-menu.js",
    "/project-type.js",
    "/project-color.js",
    "/project-adjust.js",
    "/project-compound.js",
    "/project-hear.js",
    "/project-recorder.js",
    "/project-record.js",
    "/project-captions.js",
    "/project-keys.js",
    "/project-reverse.js",
    "/project-convert.js",
    "/project-sound.js",
    "/project-picture.js",
    "/project-stage.html",
    "/project-stage.js",
    "/project-crew.js",
    "/project-scene.js",
    "/project-code.js",
    "/project-text.js",
    "/project-studio.js",
    "/project-mixer.js",
    "/project-effects.js",
    "/project-lanes.js",
    "/project-list.js",
    "/project-make.js",
    "/project-models.js",
    "/project-panel.js",
    "/project-save.js",
    "/project.css",
    "/mediabunny.js",
    "/visuals.js",
    "/visuals-tab.js",
    "/report.js",
    "/visuals-song.js",
    "/assistants.js",
    "/local-ai.js",
    "/assistant.js",
    "/assistant-text.js",
    "/assistant-cards.js",
    "/song-words.js",
    "/song-options.js",
    "/visuals-make.js",
    "/make-video.html",
    "/mini.html",
    "/mini.css",
    "/mini.js",
    "/desktop-mini.js",
    "/pets.js",
    "/pets.css",
    "/pet-card.css",
    "/visuals-edit.js",
    "/visuals-media.js",
    "/visuals-timeline.js",
    "/visuals-themes.js",
    "/visuals-gl.js",
    "/visuals-real.js",
    "/visuals-pictures.js",
    "/visuals-data.js",
    "/visuals-analysis.js",
    "/visuals-worker.js",
    "/visuals-mp4.js",
    "/visuals-export.js",
    "/visuals.css",
    "/visuals-themes.jpg",
    "/pictures.js",
    "/video-models.js",
    "/providers.js",
    "/language-providers.js",
    "/encoder.js",
    "/clip-frames.js",
    "/style-guide.js",
    "/style-guide.jpg",
    "/pictures-styles.jpg",
    "/player.js",
    "/compare.js",
    "/editor.js",
    "/passage.js",
    "/worklet.js",
    "/style.css",
    "/examples.json",
    "/step-examples.json",
    "/step-examples.LICENSE",
    "/wsb.json",
    "/prompts.js",
    "/abcjs.js",
    "/model-picker.css",
    "/ace-step.png",
    "/yue-mark.svg",
    "/acemusic-api.png",
    "/v1.webp",
    "/v1.1.webp",
    "/logo.jpg",
];

/// A name for the page files this program serves, sent with every reply. A page that was
/// loaded from another build sees it change and asks to be reloaded; a restart or a
/// rebuild with the same page files keeps it.
pub(super) fn page_version() -> &'static str {
    use sha2::{Digest, Sha256};
    static VERSION: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    VERSION.get_or_init(|| {
        let mut hasher = Sha256::new();
        for path in STATIC_PATHS {
            let (_, bytes) = static_file(path).expect("every listed path is served");
            hasher.update(path.as_bytes());
            hasher.update((bytes.len() as u64).to_le_bytes());
            hasher.update(bytes);
        }
        hasher.finalize()[..8]
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    })
}

pub(super) fn static_file(path: &str) -> Option<(&'static str, &'static [u8])> {
    Some(match path {
        "/" => (
            "text/html; charset=utf-8",
            include_bytes!("../../../../web/index.html"),
        ),
        "/app.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/app.js"),
        ),
        "/report.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/report.js"),
        ),
        "/spin-film.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/spin-film.js"),
        ),
        "/spin-words.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/spin-words.js"),
        ),
        "/spin.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/spin.js"),
        ),
        "/spin-mix.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/spin-mix.js"),
        ),
        "/spin-view.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/spin-view.js"),
        ),
        "/spin-swirl.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/spin-swirl.js"),
        ),
        "/studio.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/studio.js"),
        ),
        "/timed-lyrics.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/timed-lyrics.js"),
        ),
        "/studio-roll.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/studio-roll.js"),
        ),
        "/studio-synth.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/studio-synth.js"),
        ),
        "/stage-timeline.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/stage-timeline.js"),
        ),
        "/profile.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/profile.js"),
        ),
        "/licenses.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../desktop/launcher/licenses.js"),
        ),
        "/locale.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../desktop/launcher/locale.js"),
        ),
        "/translations.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/translations.js"),
        ),
        "/i18n.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/i18n.js"),
        ),
        "/score.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/score.js"),
        ),
        "/visuals-song.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-song.js"),
        ),
        "/language-providers.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/language-providers.js"),
        ),
        "/local-ai.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/local-ai.js"),
        ),
        "/assistant.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/assistant.js"),
        ),
        "/assistant-text.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/assistant-text.js"),
        ),
        "/assistant-cards.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/assistant-cards.js"),
        ),
        "/song-words.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/song-words.js"),
        ),
        "/song-options.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/song-options.js"),
        ),
        "/assistants.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/assistants.js"),
        ),
        "/visuals-make.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-make.js"),
        ),
        "/mini.html" => (
            "text/html; charset=utf-8",
            include_bytes!("../../../../web/mini.html"),
        ),
        "/mini.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../web/mini.css"),
        ),
        "/mini.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/mini.js"),
        ),
        "/desktop-mini.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/desktop-mini.js"),
        ),
        "/pets.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/pets.js"),
        ),
        "/pets.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../web/pets.css"),
        ),
        "/pet-card.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../web/pet-card.css"),
        ),
        "/make-video.html" => (
            "text/html; charset=utf-8",
            include_bytes!("../../../../web/make-video.html"),
        ),
        "/project-stage.html" => (
            "text/html; charset=utf-8",
            include_bytes!("../../../../web/project-stage.html"),
        ),
        "/visuals-edit.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-edit.js"),
        ),
        "/visuals-media.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-media.js"),
        ),
        "/visuals-timeline.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-timeline.js"),
        ),
        "/project.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project.js"),
        ),
        "/project-edit.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-edit.js"),
        ),
        "/project-beats.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-beats.js"),
        ),
        "/project-joins.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-joins.js"),
        ),
        "/project-pace.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-pace.js"),
        ),
        "/project-color.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-color.js"),
        ),
        "/project-adjust.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-adjust.js"),
        ),
        "/project-pen.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-pen.js"),
        ),
        "/project-lines.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-lines.js"),
        ),
        "/project-bin.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-bin.js"),
        ),
        "/project-cuts.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-cuts.js"),
        ),
        "/project-files.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-files.js"),
        ),
        "/project-export.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-export.js"),
        ),
        "/project-loud.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-loud.js"),
        ),
        "/project-menu.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-menu.js"),
        ),
        "/project-type.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-type.js"),
        ),
        "/project-compound.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-compound.js"),
        ),
        "/project-hear.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-hear.js"),
        ),
        "/project-recorder.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-recorder.js"),
        ),
        "/project-record.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-record.js"),
        ),
        "/project-captions.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-captions.js"),
        ),
        "/project-keys.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-keys.js"),
        ),
        "/project-reverse.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-reverse.js"),
        ),
        "/project-convert.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-convert.js"),
        ),
        "/project-sound.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-sound.js"),
        ),
        "/project-picture.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-picture.js"),
        ),
        "/project-stage.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-stage.js"),
        ),
        "/project-crew.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-crew.js"),
        ),
        "/project-scene.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-scene.js"),
        ),
        "/project-code.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-code.js"),
        ),
        "/project-studio.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-studio.js"),
        ),
        "/project-mixer.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-mixer.js"),
        ),
        "/project-text.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-text.js"),
        ),
        "/project-effects.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-effects.js"),
        ),
        "/project-lanes.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-lanes.js"),
        ),
        "/project-list.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-list.js"),
        ),
        "/project-models.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-models.js"),
        ),
        "/project-make.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-make.js"),
        ),
        "/project-panel.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-panel.js"),
        ),
        "/project-save.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/project-save.js"),
        ),
        "/project.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../web/project.css"),
        ),
        "/mediabunny.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/vendor/mediabunny-read.min.js"),
        ),
        "/visuals.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals.js"),
        ),
        "/visuals-themes.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-themes.js"),
        ),
        "/visuals-real.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-real.js"),
        ),
        "/visuals-data.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-data.js"),
        ),
        "/visuals-gl.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-gl.js"),
        ),
        "/visuals-analysis.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-analysis.js"),
        ),
        "/visuals-worker.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-worker.js"),
        ),
        "/visuals-mp4.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-mp4.js"),
        ),
        "/visuals-export.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-export.js"),
        ),
        "/visuals.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../web/visuals.css"),
        ),
        "/visuals-tab.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-tab.js"),
        ),
        "/visuals-pictures.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/visuals-pictures.js"),
        ),
        "/pictures.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/pictures.js"),
        ),
        "/video-models.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/video-models.js"),
        ),
        "/encoder.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/encoder.js"),
        ),
        "/providers.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/providers.js"),
        ),
        "/clip-frames.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/clip-frames.js"),
        ),
        "/style-guide.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/style-guide.js"),
        ),
        "/style-guide.jpg" => (
            "image/jpeg",
            include_bytes!("../../../../web/style-guide.jpg"),
        ),
        "/pictures-styles.jpg" => (
            "image/jpeg",
            include_bytes!("../../../../web/pictures-styles.jpg"),
        ),
        "/visuals-themes.jpg" => (
            "image/jpeg",
            include_bytes!("../../../../web/visuals-themes.jpg"),
        ),
        "/score-worker.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/score-worker.js"),
        ),
        "/player.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/player.js"),
        ),
        "/compare.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/compare.js"),
        ),
        "/editor.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/editor.js"),
        ),
        "/passage.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/passage.js"),
        ),
        "/worklet.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/worklet.js"),
        ),
        "/style.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../web/style.css"),
        ),
        "/examples.json" => (
            "application/json; charset=utf-8",
            include_bytes!("../../../../../acemusic/data/examples.json"),
        ),
        "/step-examples.json" => (
            "application/json; charset=utf-8",
            include_bytes!("../../../../web/step-examples.json"),
        ),
        "/step-examples.LICENSE" => (
            "text/plain; charset=utf-8",
            include_bytes!("../../../../web/step-examples.LICENSE"),
        ),
        "/wsb.json" => (
            "application/json; charset=utf-8",
            include_bytes!(concat!(env!("OUT_DIR"), "/wsb.json")),
        ),
        "/ask.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/ask.js"),
        ),
        "/steady.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/steady.js"),
        ),
        "/prompts.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/prompts.js"),
        ),
        "/abcjs.js" => (
            "text/javascript; charset=utf-8",
            include_bytes!("../../../../web/vendor/abcjs-basic-min.js"),
        ),
        "/model-picker.css" => (
            "text/css; charset=utf-8",
            include_bytes!("../../../../desktop/launcher/model-picker.css"),
        ),
        "/ace-step.png" => (
            "image/png",
            include_bytes!("../../../../desktop/launcher/ace-step.png"),
        ),
        "/yue-mark.svg" => (
            "image/svg+xml",
            include_bytes!("../../../../desktop/launcher/yue-mark.svg"),
        ),
        "/acemusic-api.png" => (
            "image/png",
            include_bytes!("../../../../desktop/launcher/acemusic-api.png"),
        ),
        "/v1.webp" => ("image/webp", include_bytes!("../../../../web/v1.webp")),
        "/v1.1.webp" => ("image/webp", include_bytes!("../../../../web/v1.1.webp")),
        "/logo.jpg" => ("image/jpeg", include_bytes!("../../../../web/logo.jpg")),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_version_names_every_served_file() {
        assert!(STATIC_PATHS.iter().all(|path| static_file(path).is_some()));
        assert_eq!(page_version().len(), 16);
        assert_eq!(page_version(), page_version());
    }
}
