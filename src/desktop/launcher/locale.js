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
  "hi": "हिन्दी",
  "tr": "Türkçe",
  "vi": "Tiếng Việt"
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

const vietnamesePictureDescriptions = {
  "Turns an idea into a description and lyrics, and expands or changes them.": "Biến một ý tưởng thành mô tả và lời bài hát, rồi mở rộng hoặc sửa chúng.",
  "More detailed lyrics, for computers with more memory.": "Lời bài hát chi tiết hơn, cho máy có nhiều bộ nhớ hơn.",
  "The best lyrics in our trials. It needs a computer with a lot of memory.": "Lời bài hát hay nhất trong các lần thử của chúng tôi. Cần máy có thật nhiều bộ nhớ.",
  "Four steps to a finished picture; the smallest download of the fast models.": "Bốn bước là xong một bức hình; bản tải nhỏ nhất trong các mô hình nhanh.",
  "The undistilled klein: slower, with more variety between seeds.": "Bản klein chưa chưng cất: chậm hơn, đa dạng hơn giữa các seed.",
  "The larger klein, still in four steps, with finer detail.": "Bản klein lớn hơn, vẫn bốn bước, chi tiết mịn hơn.",
  "The full 32B FLUX.2, for computers with a great deal of memory.": "FLUX.2 32B đầy đủ, cho máy có thật nhiều bộ nhớ.",
  "Black Forest Labs' newest small model, with clean detail.": "Mô hình nhỏ mới nhất của Black Forest Labs, chi tiết sạch.",
  "The undistilled FLUX.3 Klein: slower, with more variety between seeds.": "FLUX.3 Klein chưa chưng cất: chậm hơn, đa dạng hơn giữa các seed.",
  "The first fast FLUX, in four steps.": "FLUX nhanh đầu tiên, trong bốn bước.",
  "The model most FLUX styles were made for.": "Mô hình mà hầu hết phong cách FLUX được làm cho nó.",
  "Realistic pictures with natural light, in eight steps.": "Hình chân thực với ánh sáng tự nhiên, trong tám bước.",
  "The undistilled Z-Image: slower, with a wider range of styles.": "Z-Image chưa chưng cất: chậm hơn, nhiều phong cách hơn.",
  "A 20B model that follows long descriptions closely.": "Mô hình 20B bám sát các mô tả dài.",
  "A third of the size of Qwen-Image, and newer.": "Chỉ bằng một phần ba Qwen-Image, và mới hơn.",
  "Qwen-Image 2.1 in eight steps.": "Qwen-Image 2.1 trong tám bước.",
  "A 5B model with a 9B reader for detailed descriptions.": "Mô hình 5B kèm bộ đọc 9B cho mô tả chi tiết.",
  "Baidu's 8B model in eight steps, good with posters.": "Mô hình 8B của Baidu trong tám bước, hợp làm poster.",
  "The undistilled ERNIE-Image.": "ERNIE-Image chưa chưng cất.",
  "Strong taste in color and composition, in eight steps.": "Gu màu sắc và bố cục mạnh, trong tám bước.",
  "An open community model grown out of FLUX.1 schnell.": "Mô hình cộng đồng mở phát triển từ FLUX.1 schnell.",
  "A small model for anime and illustration.": "Mô hình nhỏ cho anime và minh họa.",
  "Anime and illustration in ten steps.": "Anime và minh họa trong mười bước.",
  "Meituan's 6B model, strong in Chinese and English descriptions.": "Mô hình 6B của Meituan, mạnh về mô tả tiếng Trung và tiếng Anh.",
  "Made for lettering and layout.": "Làm cho chữ nghệ thuật và bố cục.",
  "A light 4B model in four steps.": "Mô hình 4B nhẹ trong bốn bước.",
  "A 10B model distilled to a few steps.": "Mô hình 10B được chưng cất còn vài bước.",
  "One file does everything: no separate text model or decoder.": "Một file làm tất cả: không cần mô hình chữ hay bộ giải mã riêng.",
  "Known for design, posters and lettering.": "Nổi tiếng về thiết kế, poster và chữ nghệ thuật.",
  "Bria's 8B model.": "Mô hình 8B của Bria.",
  "Four steps, with a 20B reader for the description.": "Bốn bước, kèm bộ đọc 20B cho phần mô tả.",
  "Made for posters and graphic design; needs a lot of memory.": "Làm cho poster và thiết kế đồ họa; cần nhiều bộ nhớ.",
  "A mixture of experts: 17B parameters, about 2B at work in each step.": "Hỗn hợp chuyên gia: 17B tham số, khoảng 2B hoạt động mỗi bước.",
  "Draws pixels directly, without a decoder.": "Vẽ trực tiếp từng pixel, không qua bộ giải mã.",
  "A very small model with a painterly look.": "Mô hình rất nhỏ với vẻ hội họa.",
  "A small research model that draws at 512 pixels.": "Mô hình nghiên cứu nhỏ vẽ ở 512 pixel.",
  "Stability AI's 2.5B model, all in one file.": "Mô hình 2.5B của Stability AI, tất cả trong một file.",
  "Stability AI's 8B model.": "Mô hình 8B của Stability AI.",
  "The base of thousands of community styles.": "Nền tảng của hàng nghìn phong cách cộng đồng.",
  "SDXL in four steps, at 512 pixels.": "SDXL trong bốn bước, ở 512 pixel.",
  "SDXL at half the size.": "SDXL với một nửa kích thước.",
  "The classic, at 512 pixels, for computers with little memory.": "Bản kinh điển, ở 512 pixel, cho máy ít bộ nhớ.",
  "Five seconds of video in three steps, from words or from a picture.": "Năm giây video trong ba bước, từ chữ hoặc từ một bức hình.",
  "The same model with more than twice the detail and smoother motion, at four times the wait.": "Cùng mô hình đó nhưng chi tiết hơn gấp đôi và chuyển động mượt hơn, đổi lại chờ lâu gấp bốn.",
  "The most detailed of these, at 720p, and closest to a picture it begins with; it moves less. For 16 GB of graphics memory or more.": "Chi tiết nhất trong nhóm này, ở 720p, và bám sát bức hình bắt đầu nhất; chuyển động ít hơn. Cho bộ nhớ đồ họa 16 GB trở lên."
};

function pictureDescription(text, code) {
  const table = code === 'de' ? germanPictureDescriptions : code === 'vi' ? vietnamesePictureDescriptions : null;
  return table && Object.hasOwn(table, text) ? table[text] : text;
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
