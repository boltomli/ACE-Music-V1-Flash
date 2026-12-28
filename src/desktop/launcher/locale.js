// The interface languages, each named in itself, for the music page and the desktop setup page.
const LANGUAGE_NAMES = {
  "en": "English",
  "de": "Deutsch",
  "zh": "简体中文",
  "ja": "日本語",
  "ko": "한국어",
  "es": "Español",
  "fr": "Français",
  "pt-BR": "Português (Brasil)",
  "ru": "Русский",
  "ar": "العربية",
  "hi": "हिन्दी"
};

// Setup and the artwork picker share the editorial copy from src/tools/sdcpp/families.json; Setup also
// shows that of src/tools/llamacpp/families.json.
// Only translate exact matches. Unknown descriptions retain their original wording.
const germanPictureDescriptions = {
  "Turns an idea into a description and lyrics, and expands or changes them.": "Macht aus einer Idee eine Beschreibung und einen Songtext, erweitert oder ändert sie.",
  "More detailed lyrics, for computers with more memory.": "Ausführlichere Songtexte, für Computer mit mehr Arbeitsspeicher.",
  "The best lyrics in our trials. It needs a computer with a lot of memory.": "Die besten Songtexte in unseren Tests. Benötigt sehr viel Arbeitsspeicher.",
  "Four steps to a finished picture; the smallest download of the fast models.": "Vier Schritte zum Bild. Kleinster Download der schnellen Modelle.",
  "The undistilled klein: slower, with more variety between seeds.": "klein ohne Destillation. Langsamer, dafür mehr Vielfalt bei wechselndem Seed.",
  "The larger klein, still in four steps, with finer detail.": "Das größere klein mit feineren Details in nur vier Schritten.",
  "The full 32B FLUX.2, for computers with a great deal of memory.": "FLUX.2 mit allen 32 Mrd. Parametern für Rechner mit sehr viel Speicher.",
  "Black Forest Labs' newest small model, with clean detail.": "Das neueste kleine Modell von Black Forest Labs mit klaren Details.",
  "The undistilled FLUX.3 Klein: slower, with more variety between seeds.": "FLUX.3 Klein ohne Destillation. Langsamer, dafür mehr Vielfalt je nach Seed.",
  "The first fast FLUX, in four steps.": "Das erste schnelle FLUX-Modell. Vier Schritte pro Bild.",
  "The model most FLUX styles were made for.": "Für dieses Modell wurden die meisten FLUX-Stile entwickelt.",
  "Realistic pictures with natural light, in eight steps.": "Realistische Bilder mit natürlichem Licht in acht Schritten.",
  "The undistilled Z-Image: slower, with a wider range of styles.": "Z-Image ohne Destillation. Langsamer, dafür mehr Stilvielfalt.",
  "A 20B model that follows long descriptions closely.": "20 Mrd. Parameter. Setzt lange Beschreibungen präzise um.",
  "A third of the size of Qwen-Image, and newer.": "Neuer als Qwen-Image und nur ein Drittel so groß.",
  "Qwen-Image 2.1 in eight steps.": "Qwen-Image 2.1 in acht Schritten.",
  "A 5B model with a 9B reader for detailed descriptions.": "5 Mrd. Parameter plus ein 9B-Textmodell für genaue Beschreibungen.",
  "Baidu's 8B model in eight steps, good with posters.": "Baidus 8B-Modell in acht Schritten. Gut für Poster.",
  "The undistilled ERNIE-Image.": "ERNIE-Image ohne Destillation.",
  "Strong taste in color and composition, in eight steps.": "Ausdrucksstarke Farben und Bildkomposition in acht Schritten.",
  "An open community model grown out of FLUX.1 schnell.": "Offenes Community-Modell auf Basis von FLUX.1 schnell.",
  "A small model for anime and illustration.": "Kleines Modell für Anime und Illustrationen.",
  "Anime and illustration in ten steps.": "Anime und Illustrationen in zehn Schritten.",
  "Meituan's 6B model, strong in Chinese and English descriptions.": "Meituans 6B-Modell für chinesische und englische Beschreibungen.",
  "Made for lettering and layout.": "Für Schriftzüge und Layouts entwickelt.",
  "A light 4B model in four steps.": "Kompaktes 4B-Modell in vier Schritten.",
  "A 10B model distilled to a few steps.": "10B-Modell, durch Destillation auf wenige Schritte optimiert.",
  "One file does everything: no separate text model or decoder.": "Alles in einer Datei. Kein separates Textmodell und kein zusätzlicher Decoder.",
  "Known for design, posters and lettering.": "Bekannt für Design, Poster und Schriftzüge.",
  "Bria's 8B model.": "8B-Modell von Bria.",
  "Four steps, with a 20B reader for the description.": "Vier Schritte mit einem 20B-Textmodell für die Beschreibung.",
  "Made for posters and graphic design; needs a lot of memory.": "Für Poster und Grafikdesign. Benötigt viel Speicher.",
  "A mixture of experts: 17B parameters, about 2B at work in each step.": "Expertenmodell mit 17 Mrd. Parametern, davon etwa 2 Mrd. pro Schritt aktiv.",
  "Draws pixels directly, without a decoder.": "Erzeugt Pixel direkt ohne Decoder.",
  "A very small model with a painterly look.": "Sehr kleines Modell mit malerischem Stil.",
  "A small research model that draws at 512 pixels.": "Kleines Forschungsmodell für Bilder mit 512 Pixeln.",
  "Stability AI's 2.5B model, all in one file.": "Modell von Stability AI mit 2,5 Mrd. Parametern in einer Datei.",
  "Stability AI's 8B model.": "8B-Modell von Stability AI.",
  "The base of thousands of community styles.": "Grundlage für Tausende von Community-Stilen.",
  "SDXL in four steps, at 512 pixels.": "SDXL in vier Schritten mit 512 Pixeln.",
  "SDXL at half the size.": "SDXL in halber Größe.",
  "The classic, at 512 pixels, for computers with little memory.": "Der Klassiker mit 512 Pixeln für Rechner mit wenig Speicher.",
  "Five seconds of video in three steps, from words or from a picture.": "Fünf Sekunden Video aus Text oder Bild in drei Schritten.",
  "The same model with more than twice the detail and smoother motion, at four times the wait.": "Gleiches Modell mit mehr als doppelt so vielen Details und flüssigerer Bewegung bei vierfacher Wartezeit.",
  "The most detailed of these, at 720p, and closest to a picture it begins with; it moves less. For 16 GB of graphics memory or more.": "Höchste Detailtreue bei 720p. Bleibt dem Startbild am nächsten, mit weniger Bewegung. Ab 16 GB Grafikspeicher."
};

function pictureDescription(text, code) {
  return code === 'de' && Object.hasOwn(germanPictureDescriptions, text) ? germanPictureDescriptions[text] : text;
}

// Resolve a saved choice first, then the browser's ranked language preferences.
function preferredLanguage(codes, storageKey) {
  let saved;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage is optional. */ }
  const choices = [saved, ...(navigator.languages || []), navigator.language];
  for (const choice of choices) {
    if (typeof choice !== "string") continue;
    const base = choice.toLowerCase().split("-")[0];
    const match = codes.find(code => code.toLowerCase().split("-")[0] === base);
    if (match) return match;
  }
  return "en";
}
