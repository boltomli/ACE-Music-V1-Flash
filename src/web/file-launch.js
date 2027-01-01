// The source-file help must also work before the local HTTP server is running.
(() => {
  const copy = {
    de: [
      "Du hast die Quelldatei geöffnet. Starte den lokalen Dienst, um die Bibliothek zu öffnen, Benchmarks auszuführen und vollständige Berichte zu lesen.",
      "Lokalen Leistungsbericht öffnen",
      "Falls du einen anderen Port verwendest, öffne die im Terminal angezeigte Adresse."
    ],
    zh: [
      "你打开了工作台的源文件。启动本机服务后，可以查看曲库、开始测速和阅读完整报告。",
      "打开本机工作台的性能评测",
      "使用自定义端口时，请打开终端显示的地址。"
    ],
    ja: [
      "ソースファイルを開いています。ローカルサービスを起動すると、ライブラリ、性能測定、詳細レポートを利用できます。",
      "ローカルの性能測定ページを開く",
      "別のポートを選んだ場合は、ターミナルに表示されたアドレスを開いてください。"
    ],
    ko: [
      "소스 파일을 열었습니다. 로컬 서비스를 시작하면 곡 보관함을 열고 성능을 측정하거나 전체 보고서를 확인할 수 있습니다.",
      "로컬 성능 측정 페이지 열기",
      "다른 포트를 선택했다면 터미널에 표시된 주소로 접속하세요."
    ],
    es: [
      "Has abierto el archivo fuente. Inicia el servicio local para abrir tu biblioteca, medir el rendimiento del equipo y consultar el informe completo.",
      "Abrir el perfil de rendimiento local",
      "Si has elegido otro puerto, abre la dirección que aparece en el terminal."
    ],
    fr: [
      "Vous avez ouvert le fichier source. Démarrez le service local pour consulter votre bibliothèque, mesurer les performances de votre ordinateur et lire le rapport complet.",
      "Ouvrir le profil de performances local",
      "Si vous avez choisi un autre port, ouvrez l’adresse affichée dans le terminal."
    ],
    pt: [
      "Você abriu o arquivo-fonte. Inicie o serviço local para acessar a biblioteca, medir o desempenho do computador e consultar o relatório completo.",
      "Abrir o perfil de desempenho local",
      "Se escolheu outra porta, abra o endereço exibido no terminal."
    ],
    ru: [
      "Открыт исходный файл. Запустите локальную службу, чтобы открыть библиотеку, измерить производительность компьютера и просмотреть полный отчёт.",
      "Открыть локальный отчёт о производительности",
      "Если вы выбрали другой порт, откройте адрес, указанный в терминале."
    ],
    ar: [
      "فتحتَ ملف المصدر. شغّل الخدمة المحلية لفتح مكتبتك وقياس أداء جهازك وقراءة التقرير الكامل.",
      "فتح صفحة قياس الأداء المحلي",
      "إذا اخترت منفذًا آخر، فافتح العنوان الظاهر في الطرفية."
    ],
    hi: [
      "आपने स्रोत फ़ाइल खोली है। अपनी लाइब्रेरी खोलने, कंप्यूटर का प्रदर्शन मापने और पूरी रिपोर्ट पढ़ने के लिए स्थानीय सेवा शुरू करें।",
      "स्थानीय प्रदर्शन रिपोर्ट खोलें",
      "यदि आपने कोई दूसरा पोर्ट चुना है, तो टर्मिनल में दिखाया गया पता खोलें।"
    ],
    tr: [
      "Kaynak dosyayı açtın. Kütüphaneni açmak, performans testleri çalıştırmak ve raporların tamamını okumak için yerel servisi başlat.",
      "Yerel performans profilini aç",
      "Başka bir bağlantı noktası kullanıyorsan terminalde gösterilen adresi aç."
    ],
    vi: [
      "Bạn đã mở file nguồn. Hãy khởi động dịch vụ trên máy này để mở thư viện, đo hiệu năng và đọc báo cáo đầy đủ.",
      "Mở trang đo hiệu năng trên máy này",
      "Nếu dùng cổng khác, hãy mở địa chỉ hiển thị trong terminal."
    ]
  };
  const preferences = navigator.languages || [navigator.language];
  const base = preferences.map(tag => tag.toLowerCase().split("-")[0])
    .find(code => code === "en" || Object.hasOwn(copy, code)) || "en";
  document.documentElement.lang = ({zh: "zh-CN", pt: "pt-BR"})[base] || base;
  document.documentElement.dir = base === "ar" ? "rtl" : "ltr";
  if (copy[base]) {
    ["file-intro", "file-open", "file-port"].forEach((id, index) => {
      document.getElementById(id).textContent = copy[base][index];
    });
  }
})();
