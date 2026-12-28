//! Native menu and dialog labels follow the desktop language, including before the webview
//! opens: the language chosen on the setup page, else the operating system's.

use std::collections::HashMap;
use std::sync::Mutex;

/// The settings field that keeps the language chosen on the setup page.
pub const SETTING: &str = "interface_language";

fn catalog() -> HashMap<String, HashMap<String, String>> {
    serde_json::from_str(include_str!("menu_text.json")).expect("valid native menu catalog")
}

/// Find the first supported preference. Portuguese uses the Brazilian translation.
pub fn for_languages(locales: impl IntoIterator<Item = String>) -> HashMap<String, String> {
    let mut catalog = catalog();
    for locale in locales {
        let base = locale
            .split(['-', '_'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        let key = if base == "pt" { "pt-BR" } else { &base };
        if let Some(labels) = catalog.remove(key) {
            return labels;
        }
    }
    catalog.remove("en").expect("English menu labels")
}

/// Whether the setup page may choose this language: one of the catalog's own codes.
pub fn supported(code: &str) -> bool {
    catalog().contains_key(code)
}

/// The labels in use, replaced when the setup page chooses another language.
pub struct Current(pub Mutex<HashMap<String, String>>);

impl Current {
    /// One label, with `{error}` replaced by the given text.
    pub fn text(&self, key: &str, error: &str) -> String {
        self.fill(key, &[("error", error)])
    }

    /// One label, with each `{name}` replaced by its value.
    pub fn fill(&self, key: &str, values: &[(&str, &str)]) -> String {
        let mut text = self.0.lock().unwrap()[key].clone();
        for (name, value) in values {
            text = text.replace(&format!("{{{name}}}"), value);
        }
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn regional_languages_and_fallback() {
        assert_eq!(
            for_languages(["sv-SE".into(), "ko-KR".into()])["quit"],
            "종료"
        );
        assert_eq!(for_languages(["de-CH".into()])["quit"], "Beenden");
        assert_eq!(for_languages(["pt_PT".into()])["quit"], "Sair");
        assert_eq!(for_languages(["sv-SE".into()])["quit"], "Quit");
        // A saved choice is the exact catalog code and comes before the system's languages.
        assert_eq!(
            for_languages(["pt-BR".into(), "ko-KR".into()])["quit"],
            "Sair"
        );
        assert!(supported("pt-BR") && !supported("pt") && !supported("constructor"));
    }

    #[test]
    fn every_language_has_every_label() {
        let catalog = catalog();
        let english = &catalog["en"];
        for (language, labels) in &catalog {
            let mut missing: Vec<_> = english
                .keys()
                .filter(|key| !labels.contains_key(*key))
                .collect();
            missing.sort();
            assert!(missing.is_empty(), "{language} lacks {missing:?}");
            assert_eq!(labels.len(), english.len(), "{language}");
        }
    }

    #[test]
    fn update_text_names_both_versions() {
        let current = Current(Mutex::new(for_languages(["en".into()])));
        let text = current.fill(
            "update_available",
            &[("version", "0.2.0"), ("current", "0.1.0")],
        );
        assert!(text.starts_with("ACE Music 0.2.0 is available; this is 0.1.0."));
    }

    #[test]
    fn dialog_text_carries_the_cause() {
        let current = Current(Mutex::new(for_languages(["zh".into()])));
        assert_eq!(current.text("stop_failed", "超时"), "无法停止服务：超时");
    }
}
