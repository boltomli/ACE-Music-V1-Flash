// The page's own markup as a small tree of nodes, for tests that run parts of app.js against it.
// It knows what those parts use of the DOM and nothing else; there is no layout and no styling.
const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'col']);

class Node {
  constructor(tag, attributes = {}) {
    Object.assign(this, { tag, attributes, childNodes: [], parentNode: null, disabled: 'disabled' in attributes, hidden: 'hidden' in attributes,
      id: attributes.id || '', className: attributes.class || '', name: attributes.name || '', type: attributes.type || '', dataset: {}, text: '', held: undefined });
    for (const [key, value] of Object.entries(attributes))
      if (key.startsWith('data-')) this.dataset[key.slice(5).replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] = value;
    this.checked = this.defaultChecked = 'checked' in attributes;
    this.defaultValue = attributes.value ?? '';
    if (tag === 'input') this.value = this.defaultValue;
    if (tag === 'textarea') this.value = '';
    if (tag === 'option') this.value = this.defaultValue;
    for (const key of ['min', 'max', 'step']) if (key in attributes) this[key] = attributes[key];
    const node = this;
    this.classList = { toggle(name, on) { const rest = node.className.split(' ').filter((one) => one && one !== name); node.className = (on ? [...rest, name] : rest).join(' '); } };
  }
  // Whatever is written to a field is text in it.
  get value() { return this.held; }
  set value(value) { this.held = value == null ? '' : String(value); }
  get children() { return this.childNodes.filter((node) => node.tag !== '#text' && node.tag !== '#comment'); }
  get childElementCount() { return this.children.length; }
  get options() { return this.tag === 'select' ? this.children : undefined; }
  get textContent() { return this.childNodes.length ? this.childNodes.map((node) => node.textContent).join('') : this.text; }
  set textContent(text) { this.childNodes = []; this.text = text; }
  get nextSibling() { const all = this.parentNode?.childNodes || []; return all[all.indexOf(this) + 1]; }
  get nextElementSibling() { const all = this.parentNode.children; return all[all.indexOf(this) + 1]; }
  remove() { if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((node) => node !== this); this.parentNode = null; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentNode = this; this.childNodes.push(node); } }
  add(option) { this.append(option); }
  place(node, after) { node.remove(); node.parentNode = this.parentNode; const all = this.parentNode.childNodes; all.splice(all.indexOf(this) + after, 0, node); }
  before(node) { this.place(node, 0); }
  after(node) { this.place(node, 1); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener() {}
  matches(selector) { return parts(selector).some((part) => fits(this, part)); }
  closest(selector) { for (let at = this; at; at = at.parentNode) if (at.tag && at.matches(selector)) return at; return null; }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > :is(')) return this.children.filter((node) => node.matches(selector.slice(13, -1)));
    const found = [];
    for (const node of this.children) { if (node.matches(selector)) found.push(node); found.push(...node.querySelectorAll(selector)); }
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  /** The fields by name, as the elements of a form; radio buttons of a name have one value. */
  get elements() {
    const form = this;
    return new Proxy({}, { get(_, name) {
      const [first, ...more] = form.querySelectorAll('input,select,textarea').filter((node) => node.name === name);
      if (first?.type !== 'radio') return first;
      return { get value() { return [first, ...more].find((node) => node.checked)?.value ?? ''; }, set value(value) { for (const node of [first, ...more]) node.checked = node.value === value; } };
    } });
  }
}

/** A list of selectors, without cutting the ones inside :has(). */
function parts(selector) { return selector.split(/,(?![^(]*\))/); }
function fits(node, selector) {
  const inside = /^(.*):has\((.+)\)$/.exec(selector.trim());
  if (inside) return fits(node, inside[1]) && Boolean(node.querySelector(inside[2]));
  for (const [, tag, name, attribute, value] of selector.trim().matchAll(/^([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="?([^\]"]*)"?)?\]/g)) {
    if (tag && node.tag !== tag) return false;
    if (name && !node.className.split(' ').includes(name)) return false;
    if (!attribute) continue;
    const held = attribute.startsWith('data-') ? node.dataset[attribute.slice(5).replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] : attribute === 'name' ? node.name : node.attributes[attribute];
    if (held === undefined || value !== undefined && held !== value) return false;
  }
  return true;
}

function parse(html) {
  const root = new Node('#root');
  let at = root;
  for (const [, comment, close, tag, attributes, closed, text] of html.matchAll(/(<!--[\s\S]*?-->|<!\w[^>]*>)|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g)) {
    if (comment) continue;
    if (text !== undefined) { if (text.trim()) { const node = new Node('#text'); node.text = text; at.append(node); } continue; }
    if (close) { if (at.tag !== tag) throw Error(`</${tag}> closes <${at.tag} id="${at.id}">`); at = at.parentNode; continue; }
    const node = new Node(tag, Object.fromEntries([...attributes.matchAll(/([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g)].map(([, name, double, single]) => [name, double ?? single ?? ''])));
    at.append(node);
    if (!closed && !VOID.has(tag)) at = node;
  }
  for (const menu of root.querySelectorAll('select')) menu.value = menu.children[0]?.value ?? '';
  return root;
}

module.exports = { Node, parse };
