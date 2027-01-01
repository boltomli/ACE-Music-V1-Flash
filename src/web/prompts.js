// Prompt library: the built-in examples and the user's saved prompts, in one window.
//
// The dice in Create draws a random prompt from what the window's filters select (source,
// language, style family, search), so a filter set once keeps the dice on, say, Japanese
// rock. It draws what belongs to the form that is shown: an idea without lyrics for the
// simple one, a description with its lyrics for the advanced one. "Use" fills the same
// fields. Saved prompts live on the service
// (/api/prompts) so the page, the command line and agents share them.
import {confirmed} from "/ask.js";
import {language as uiLanguage, t} from "/i18n.js";

const $ = (id) => document.getElementById(id);
const FILTERS = "prompt-filters";
let examples = [], mine = [];
let filters = {source:"examples", collection:"", language:"", family:"", query:""};
let previous = null;
let page = {simple:false, sings:true, writes:()=>true, random(){}, take(){}, filled(){}};

// Benchmark song labels use the same genre metadata as the prompt library.
export function exampleFamily(id) {
  return examples.find(example=>example.id===id)?.family || "";
}

function stored() { try { return JSON.parse(localStorage.getItem(FILTERS)||"null"); } catch { return null; } }
function remember() { try { localStorage.setItem(FILTERS,JSON.stringify(filters)); } catch { /* storage may be off */ } }

// A language code as a name in the page's language ("Japanese"), instrumental as a word.
function languageName(code) {
  if(!code) return "";
  if(code==="instrumental") return t("prompts.instrumental");
  try { return new Intl.DisplayNames([uiLanguage],{type:"language"}).of(code)||code; } catch { return code; }
}

function collectionRows() {
  if(filters.source==="mine") return mine;
  return filters.collection ? examples.filter(row=>row.collection===filters.collection) : examples;
}

function pool() {
  const rows = collectionRows();
  const query = filters.query.trim().toLowerCase();
  return rows.filter((row)=>(!filters.language||row.language===filters.language)
    && (!filters.family||row.family===filters.family||row.style===filters.family)
    && (!query||[row.name,row.caption,row.lyrics,row.style,row.family,row.collection].some((v)=>String(v||"").toLowerCase().includes(query))));
}

const sung = (row) => Boolean(row.lyrics?.trim());
// Whether a prompt belongs to the form that is shown. A model that does not sing needs no lyrics.
const fits = (row) => page.simple ? !sung(row) : !page.sings||sung(row);
const pick = (rows) => rows[Math.floor(Math.random()*rows.length)];

function fill(row) {
  previous=row.id;
  $("random").title=[row.name||row.id, row.style, languageName(row.language)].filter(Boolean).join(" · ");
  if(page.simple&&!sung(row)) { page.take(row.caption, row.language ? row.language==="instrumental" : undefined); return; }
  const form=$("form");
  // A new prompt should not silently reuse a previous song's plan.
  if(form.elements.plan_caption?.value || form.elements.language?.value) $("plan-clear").click();
  form.elements.caption.value=row.caption;
  form.elements.lyrics.value=row.lyrics||"";
  page.filled();
}

export function randomPrompt() {
  const rows=[pool(),collectionRows()].flatMap((all)=>[all.filter(fits),all]).find((all)=>all.length);
  if(!rows) return;
  fill(pick(rows.length>1?rows.filter((row)=>row.id!==previous):rows));
}

// An idea for the simple form, in the page's language unless the filters ask for another.
// The form makes one up itself where there is none, and for a song without a voice.
function randomIdea() {
  const near=(row)=>filters.source==="mine"||filters.language||(page.writes()&&row.language===uiLanguage);
  const rows=pool().filter((row)=>fits(row)&&near(row)&&row.id!==previous);
  if(rows.length) { fill(pick(rows)); return; }
  $("random").title=t("compose.random");
  page.random();
}

// Language and style options of the current source, most common first.
function options(select, key, label, name=(v)=>v) {
  const rows = key==="collection" ? examples : collectionRows();
  const counts=new Map();
  for(const row of rows) if(row[key]) counts.set(row[key],(counts.get(row[key])||0)+1);
  const current=filters[key];
  select.replaceChildren(new Option(t(label),""),
    ...[...counts].sort((a,b)=>b[1]-a[1]||String(a[0]).localeCompare(b[0]))
      .map(([value,count])=>new Option(`${name(value)}  ${count}`,value)));
  select.value=counts.has(current)?current:"";
  filters[key]=select.value;
}

function tag(text) { const span=document.createElement("span"); span.className="tag"; span.textContent=text; return span; }

function card(row) {
  const item=document.createElement("li");
  item.className="prompt";
  const open=document.createElement("button");
  open.type="button"; open.className="prompt-open"; open.setAttribute("aria-expanded","false");
  const tags=document.createElement("span"); tags.className="prompt-tags";
  if(row.collection) tags.append(tag(row.collection));
  if(row.style||row.family) tags.append(tag(row.style||row.family));
  if(row.language) tags.append(tag(languageName(row.language)));
  const text=document.createElement("span"); text.className="prompt-caption"; text.textContent=row.caption;
  // A saved prompt's own name, when it says more than the description's first words.
  const named=filters.source==="mine"&&row.name&&!row.caption.startsWith(row.name);
  if(named) { const name=document.createElement("strong"); name.className="prompt-name"; name.textContent=row.name; open.append(tags,name,text); }
  else open.append(tags,text);
  const use=document.createElement("button");
  use.type="button"; use.className="prompt-use"; use.textContent=t("prompts.use");
  use.onclick=()=>{ fill(row); $("prompt-library").close(); };
  const detail=document.createElement("div"); detail.className="prompt-detail"; detail.hidden=true;
  const lyrics=document.createElement("pre"); lyrics.textContent=row.lyrics||t("prompts.no_lyrics");
  detail.append(lyrics);
  if(filters.source==="mine") detail.append(editor(row));
  open.onclick=()=>{
    const shown=detail.hidden;
    detail.hidden=!shown; open.setAttribute("aria-expanded",String(shown)); item.classList.toggle("open",shown);
  };
  const actions=document.createElement("div"); actions.className="prompt-actions";
  actions.append(use);
  if(filters.source==="mine") {
    const remove=document.createElement("button");
    remove.type="button"; remove.className="quiet glyph"; remove.title=t("prompts.delete"); remove.setAttribute("aria-label",t("prompts.delete"));
    remove.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5"/></svg>';
    remove.onclick=async()=>{ if(await confirmed(t("prompts.delete_confirm",{name:row.name}))) await change({action:"delete",id:row.id}); };
    actions.append(remove);
  }
  item.append(open,actions,detail);
  return item;
}

// A saved prompt's name and tags, editable in place; delete asks first.
function editor(row) {
  const box=document.createElement("div"); box.className="prompt-edit";
  const fields={};
  for(const [key,label] of [["name","prompts.name"],["language","prompts.language_code"],["style","prompts.style"]]) {
    const field=document.createElement("label");
    const span=document.createElement("span"); span.textContent=t(label);
    const input=document.createElement("input"); input.value=row[key]||"";
    field.append(span,input); box.append(field); fields[key]=input;
  }
  const save=document.createElement("button"); save.type="button"; save.textContent=t("prompts.save_changes");
  save.onclick=async()=>{
    await change({action:"update",id:row.id,...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]))});
  };
  const actions=document.createElement("div"); actions.className="prompt-edit-actions"; actions.append(save);
  box.append(actions);
  return box;
}

function render() {
  const collection=$("prompt-collection");
  collection.hidden=filters.source==="mine";
  if(!collection.hidden) options(collection,"collection","prompts.all_sources");
  options($("prompt-language"),"language","prompts.all_languages",languageName);
  options($("prompt-family"),"family","prompts.all_styles");
  for(const button of document.querySelectorAll("#prompt-source button"))
    button.setAttribute("aria-pressed",String(button.dataset.source===filters.source));
  const rows=pool();
  $("prompt-list").replaceChildren(...rows.map(card));
  $("prompt-count").textContent=t("prompts.count",{n:rows.length});
  $("prompt-empty").hidden=rows.length>0;
  $("prompt-empty").textContent=t(filters.source==="mine"?"prompts.empty_mine":"prompts.empty");
  remember();
}

async function load() {
  try { mine=(await (await fetch("/api/prompts")).json()).prompts||[]; } catch { mine=[]; }
}

async function change(data) {
  const response=await fetch("/api/prompts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const reply=await response.json();
  if(!response.ok) throw new Error(reply.error||response.status);
  await load();
  render();
  return reply;
}

// Mark an icon button as done for a moment (its name says what happened).
function done(button,key) {
  const title=button.title;
  button.classList.add("done"); button.title=t(key);
  setTimeout(()=>{ button.classList.remove("done"); button.title=title; },1500);
}

export async function savePrompt(values, button) {
  if(!String(values.caption||"").trim()) return;
  await change({action:"save",...values});
  done(button,"prompts.saved");
}

/** `form` tells whether the simple form is shown and whether something is sung, makes up an idea or takes one, and is told when the advanced form was filled. */
export function setupPrompts(form) {
  page=form;
  filters={...filters,...(stored()||{})};
  // Keep the original benchmark IDs and the CLI's 200 examples unchanged.
  const ready=Promise.all(["/examples.json","/step-examples.json","/wsb.json"].map(async path=>{
    try {
      const reply=await fetch(path);
      return reply.ok ? await reply.json() : [];
    } catch { return []; }
  })).then(groups=>{
    examples=groups.flat().map(row=>({collection:"Flash",...row}));
    if(!examples.some(row=>row.collection===filters.collection)) filters.collection="";
  });
  load();
  $("random").onclick=async()=>{ await ready; if(page.simple) randomIdea(); else randomPrompt(); };
  $("prompt-random").onclick=()=>{ randomPrompt(); $("prompt-library").close(); };
  $("prompts-open").onclick=async()=>{
    await Promise.all([ready,load()]);
    $("prompt-query").value=filters.query;
    render();
    $("prompt-library").showModal();
  };
  $("prompt-close").onclick=()=>$("prompt-library").close();
  $("prompt-library").addEventListener("click",(event)=>{ if(event.target===$("prompt-library")) $("prompt-library").close(); });
  for(const button of document.querySelectorAll("#prompt-source button"))
    button.onclick=()=>{ filters.source=button.dataset.source; filters.language=filters.family=""; render(); };
  $("prompt-language").onchange=(event)=>{ filters.language=event.target.value; render(); };
  $("prompt-collection").onchange=(event)=>{ filters.collection=event.target.value; render(); };
  $("prompt-family").onchange=(event)=>{ filters.family=event.target.value; render(); };
  $("prompt-query").oninput=(event)=>{ filters.query=event.target.value; render(); };
  $("prompt-save").onclick=()=>{
    const {caption,lyrics}=$("form").elements;
    savePrompt(page.simple?{caption:$("idea").value,lyrics:""}:{caption:caption.value,lyrics:lyrics.value},$("prompt-save"));
  };
}
