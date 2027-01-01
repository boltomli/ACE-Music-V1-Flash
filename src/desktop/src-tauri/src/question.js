// A question or a message of the client, drawn over whatever its window shows: the music page,
// the setup page, or the page of another version's service. question.rs evaluates this until it
// returns an answer, so a page that was loaded anew shows the question again.
//
// Returns "open" while it waits, the number of the button that was pressed, or -1 when the
// question was dismissed.
(question) => {
  const KEY = Symbol.for('ace-music-questions');
  const all = (window[KEY] ||= new Map());
  const known = all.get(question.id);
  if (known && (known.answer !== null || known.host.isConnected)) return known.answer ?? 'open';

  // The setup page allows no inline styles, and a sheet made here is none. The colors are the
  // page's own where it has them.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    dialog { box-sizing:border-box; width:min(480px,calc(100vw - 32px)); max-width:none; max-height:calc(100vh - 32px); margin:auto; padding:26px; overflow:auto; overflow-wrap:anywhere;
      border:1px solid var(--line,#2b2b2b); border-radius:24px; background:var(--surface,#131313); color:var(--text,#f6f6f6); font-size:14px; line-height:1.55; outline:none; box-shadow:0 24px 80px rgb(0 0 0 / .6); color-scheme:dark }
    dialog::backdrop { background:rgb(0 0 0 / .72) }
    dialog[open] { animation:rise .18s ease-out }
    dialog[open]::backdrop { animation:fade .18s ease-out }
    @keyframes rise { from { opacity:0; transform:translateY(8px) scale(.985) } }
    @keyframes fade { from { opacity:0 } }
    header { display:flex; align-items:center; gap:16px }
    img { flex:none; width:52px; height:52px; border-radius:13px }
    h2 { margin:0; font-size:18px; font-weight:700; line-height:1.35; letter-spacing:-.01em; text-wrap:balance }
    header p { margin:2px 0 0; color:var(--dim,#8e8e8e); font-size:13px; font-variant-numeric:tabular-nums }
    header p b { color:var(--text,#f6f6f6); font-weight:600 }
    .said { margin:18px 0 0; color:#c9c9c9; white-space:pre-line }
    .said + .said { margin-top:10px }
    footer { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:10px; margin-top:24px }
    button { height:38px; padding:0 18px; border:0; border-radius:999px; background:var(--raised,#1f1f1f); color:inherit; font:inherit; font-size:14px; white-space:nowrap; cursor:pointer }
    button:not(:disabled):hover { background:#2a2a2a }
    button:focus-visible { outline:2px solid var(--signal,#2f5bff); outline-offset:2px }
    button.main { background:var(--signal,#2f5bff); color:#fff; font-weight:600 }
    button.main:not(:disabled):hover { background:#4a70ff }
    button.aside { margin-inline-end:auto; padding-inline:4px; background:none; color:var(--dim,#8e8e8e) }
    button.aside:not(:disabled):hover { background:none; color:var(--text,#f6f6f6) }
    button:disabled { cursor:default; opacity:.4 }
    .bar { height:3px; margin-top:22px; border-radius:3px; background:var(--raised,#1f1f1f); overflow:hidden }
    .bar::before { content:""; display:block; width:35%; height:100%; border-radius:3px; background:var(--signal,#2f5bff); animation:sweep 1.3s ease-in-out infinite }
    @keyframes sweep { from { transform:translateX(-100%) } to { transform:translateX(290%) } }
    @media (prefers-reduced-motion:reduce) { dialog[open],dialog[open]::backdrop { animation:none } .bar::before { width:100%; animation:none; opacity:.6 } }`);

  // What an answered question still showed: its work ended without the client.
  for (const [id, old] of all) if (old.answer !== null) { old.host.remove(); all.delete(id); }

  const element = (tag, className, text) => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  };
  const host = element('div');
  const root = host.attachShadow({ mode: 'open' });
  root.adoptedStyleSheets = [sheet];
  const asked = { host, answer: null };
  const dialog = element('dialog');
  const [title, ...paragraphs] = question.text.split('\n\n');
  // The client's language need not be the page's.
  dialog.dir = /[\u0590-\u08ff]/.test(question.text) ? 'rtl' : 'ltr';
  dialog.tabIndex = -1;

  const header = element('header');
  const picture = element('img');
  picture.src = question.picture;
  picture.alt = '';
  const heading = element('h2', '', title);
  heading.id = 'title';
  dialog.setAttribute('aria-labelledby', 'title');
  const words = element('div');
  words.append(heading);
  if (question.versions) {
    const line = element('p');
    line.dir = 'ltr';
    line.append(`${question.versions[0]} → `, element('b', '', question.versions[1]));
    if (dialog.dir === 'rtl') line.style.textAlign = 'right';
    words.append(line);
  }
  header.append(picture, words);
  dialog.append(header, ...paragraphs.map((text) => element('p', 'said', text)));

  const answer = (choice) => {
    if (asked.answer !== null) return;
    asked.answer = choice;
    // The client ends in a moment, and until then the window says that it is at work.
    if (question.stays && choice === 0) {
      for (const button of buttons) button.disabled = true;
      dialog.append(element('div', 'bar'));
      dialog.focus();
      return;
    }
    dialog.close();
    host.remove();
  };
  // The first is what the question proposes and stands last; of three, the second stands aside.
  const buttons = question.buttons.map((label, index) => {
    const button = element('button', index === 0 ? 'main' : question.buttons.length > 2 && index === 1 ? 'aside' : '', label);
    button.type = 'button';
    button.onclick = () => answer(index);
    return button;
  });
  const footer = element('footer');
  footer.append(...buttons.slice(1), buttons[0]);
  dialog.append(footer);

  dialog.addEventListener('cancel', (event) => { event.preventDefault(); answer(-1); });
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation(); // the page has shortcuts of its own
    if (event.key === 'Enter' && root.activeElement === dialog && !question.grave) {
      event.preventDefault();
      answer(0);
    }
  });

  root.append(dialog);
  document.documentElement.append(host);
  all.set(question.id, asked);
  dialog.showModal();
  (question.grave ? buttons.at(-1) : dialog).focus();
  return 'open';
}
