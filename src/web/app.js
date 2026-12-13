import {renderTimeline} from "/stage-timeline.js";
import {AudioPlayer, clock, startsPlayback} from "/player.js";
import {Score} from "/score.js";
import {applyStatic, language, languageNames, languages, serverText, setLanguage, t} from "/i18n.js";
import {savePrompt, setupPrompts} from "/prompts.js";
import {setupProfile} from "/profile.js";

const $ = (id) => document.getElementById(id);
const STATES = ["idle","queued","running","pausing","paused","stopped","complete","failed"];
const statusText = (state) => STATES.includes(state) ? t("status."+state) : state;
const versions = new Map();
let active, epoch = 0, mode;
let modelReady = false;
let rawABC = "";
let reference = null;   // the song a cover follows: {id, title, seconds, abc}
const SONG_TYPE = "application/x-ace-song";   // a library song being dragged
// Language-model sampling: the defaults come from the service, once; the listener's changes stay.
let samplingDefaults=null;
function fillSampling(sampling){
  for(const [stage,values] of Object.entries(sampling)) for(const [name,value] of Object.entries(values)) {
    const field=$("form").elements.namedItem(`sampling.${stage}.${name}`);
    if(field) field.value=value;
  }
}
let scoreTimer, scorePending;
let scoreBusy = false;
let sheetTimings = [], sheetCursor, sheetEvent;
let view = "roll";
let seeking = false;
let submitted = 0;
let marks = new Set();
const waits = {audio:0,abc:0};
const metadataCells = new Map(["bpm","keyscale","timesignature","duration","language"].map((key)=>{
  const row=document.createElement("div"), dt=document.createElement("dt"), dd=document.createElement("dd");
  dt.dataset.i18n="meta."+key;
  row.append(dt,dd);
  $("metadata").append(row);
  return [key,dd];
}));
let currentState="idle", lastInfo, audioView=["paused",0,0];

// Server-side stages on one time axis (seconds since the request started).
let timeline = [], firstAudio, windowDecoded = false;
function timing(lane, label, event) {
  timeline.push({lane,label,stage:event.stage,start:Math.max(0,event.elapsed-event.seconds),end:event.elapsed,seconds:event.seconds});
  drawTimeline();
}
function drawTimeline() {
  renderTimeline($("timeline"), $("timing-summary"), timeline, firstAudio, currentState === "complete");
}
$("copy-log").onclick=async()=>{
  const lines=[...$("trace").children].map((item,index)=>`${index+1}. ${item.textContent}`);
  await navigator.clipboard.writeText(lines.join("\n"));
  $("copy-log").textContent=t("trace.copied");
  setTimeout(()=>{ $("copy-log").textContent=t("trace.copy"); },1500);
};

function trace(label, seconds) {
  const item=document.createElement("li");
  item.textContent=Number.isFinite(seconds)?`${label}: ${seconds.toFixed(2)} s`:label;
  $("trace").append(item);
}

function error(message) { $("notice").textContent = message ? serverText(message) : ""; }
function metric(kind, seconds) {
  if (active) api(`/api/sessions/${active.id}/metrics`,{kind,seconds}).catch(()=>{});
}
function mark(kind) {
  if (!submitted || marks.has(kind)) return;
  marks.add(kind);
  const seconds=(performance.now()-submitted)/1000;
  trace(t("trace."+kind),seconds);
  metric(kind,seconds);
}
function buffering(track, state) {
  if (state==="buffering" && !waits[track]) waits[track]=performance.now();
  if (state!=="buffering" && waits[track]) {
    if (state==="playing") metric(track+"_buffer",(performance.now()-waits[track])/1000);
    waits[track]=0;
  }
}

const ICON={
  play:'<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M7 4l14 8-14 8z"/></svg>',
  pause:'<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  previous:'<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M5 5h2.5v14H5zM20 5v14L9 12z"/></svg>',
  back:'<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h5M4.6 9A8 8 0 1 1 4 13"/><text x="12.2" y="15.6" text-anchor="middle" font-size="7" font-weight="700" fill="currentColor">10</text></svg>',
  restart:'<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h5M4.6 9A8 8 0 1 1 4 13"/></svg>',
  next:'<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M16.500 5H19v14h-2.500zM4 5l11 7-11 7z"/></svg>',
};
// While a song plays, the play bar glows with its low frequencies.
let pulsing=false, glow=0;
function pulse() {
  if(pulsing || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  pulsing=true;
  const frame=()=>{
    const level=player.requested ? Math.min(1,Math.max(0,(player.bass()-0.45)/0.5)) : 0;
    // Rise at once with a hit, fall back slowly.
    glow=level>glow ? level : glow*0.9;
    document.querySelector(".playbar").style.setProperty("--pulse",glow.toFixed(3));
    if(player.requested || glow>0.01) requestAnimationFrame(frame); else pulsing=false;
  };
  requestAnimationFrame(frame);
}
// The glow takes the colour of the brightest, most saturated part of the cover.
$("bar-cover").onload=()=>{
  const canvas=document.createElement("canvas"), context=canvas.getContext("2d");
  canvas.width=canvas.height=16;
  context.drawImage($("bar-cover"),0,0,16,16);
  const pixels=context.getImageData(0,0,16,16).data;
  let best=[255,255,255], score=-1;
  for(let i=0;i<pixels.length;i+=4) {
    const high=Math.max(pixels[i],pixels[i+1],pixels[i+2]), low=Math.min(pixels[i],pixels[i+1],pixels[i+2]);
    if((high-low)*high>score) { score=(high-low)*high; best=[pixels[i],pixels[i+1],pixels[i+2]]; }
  }
  document.querySelector(".playbar").style.setProperty("--glow",best.join(" "));
};
// Audio can be made from a finished, unedited score: a new version keeps the score as it is.
// An imported or edited score makes a new song instead (a cover), with the description and
// lyrics in the form.
let scoreShown=false;
// The model wrote this song's score: an uploaded song's score is SheetSage2's, though its
// options carry the default abc=true, and a retake has no model state to start from.
function modelScore() {
  return Boolean(active?.options?.abc&&!active.options.upload);
}
function showScoreActions() {
  const own=active&&active.status==="complete"&&rawABC&&!score.edited;
  $("score-audio").disabled=!modelReady||!(own||(score.edited&&score.source));
  $("song-score").disabled=!active||active.status!=="complete";
  showGenerate();
}
// With a reference song, the cover waits for that song's score.
function showGenerate() {
  const busy=["queued","running","pausing"].includes(currentState);
  $("generate").disabled=busy||!modelReady||Boolean(reference&&!reference.abc);
}
// Set when a cover was clicked: play as soon as the song's first audio is here.
let autoplay=false;
function showAudio(state, position, frontier) {
  audioView=[state,position,frontier];
  const isReady = frontier > 0;
  $("play").disabled = !isReady;
  $("replay").disabled = !isReady;
  $("back-audio").disabled = !isReady;
  $("seek").disabled = !isReady;
  // Replacing the icon under the pointer between press and release would swallow the click.
  const icon = player.requested ? "pause" : "play";
  if ($("play").dataset.icon !== icon) { $("play").dataset.icon = icon; $("play").innerHTML = ICON[icon]; }
  if (player.requested) pulse();
  // The cover of the song that is playing shows a pause mark.
  document.querySelectorAll(".cover-play").forEach((button)=>{
    button.dataset.playing=String(button.dataset.session===active?.id && player.requested);
  });
  $("audio-state").textContent = isReady ? t("player."+state) : t(active ? "now.waiting" : "now.empty");
  $("clock").textContent = clock(position);
  $("clock-total").textContent = clock(frontier);
  $("seek").style.setProperty("--played",`${frontier ? 100*position/frontier : 0}%`);
  $("frontier").textContent = isReady ? t("now.playable",{seconds:frontier.toFixed(1)}) : "";
  if (!seeking) { $("seek").max=frontier; $("seek").value=position; }
  $("cut").max=frontier;
  $("retake").disabled=!modelReady||!isReady;
  buffering("audio",state);
  if (state==="playing") mark("audio_first_render");
  if (state==="playing" && active) hearing(active.id);
}

function showScore(state, position, frontier) {
  $("play-score").dataset.icon=score.wanted?"pause":"play";
  labelGlyph($("play-score"),score.wanted?"score.pause":"score.play");
  $("score-position").textContent=`${clock(position)} / ${clock(frontier)}`;
  $("seek-score").max=frontier;
  $("seek-score").value=position;
  $("score-buffer").textContent=state==="buffering"?t("score.wait"):"";
  moveSheetCursor(position);
  buffering("abc",state);
  if (state==="playing") mark("abc_first_render");
}

function drawSheet() {
  if (!score.model || view!=="sheet") return;
  const sheet=$("sheet-view"), viewport=sheet.parentElement;
  const scrollTop=viewport.scrollTop;
  const [visual]=ABCJS.renderAbc(sheet, score.source, {
    responsive:"resize", staffwidth:640, selectTypes:["note"],
    clickListener:(element)=>{
      const event=sheetTimings.find((item)=>item.startCharArray?.includes(element.startChar));
      if(event) score.seek(event.milliseconds/1000);
    },
  });
  viewport.scrollTop=scrollTop;
  sheetTimings=(visual?.setTiming()||[]).filter((event)=>event.type==="event"&&Number.isFinite(event.left));
  sheetCursor=document.createElementNS("http://www.w3.org/2000/svg","line");
  sheetCursor.classList.add("sheet-cursor");
  sheetCursor.setAttribute("aria-hidden","true");
  sheetEvent=undefined;
  moveSheetCursor(score.position);
}

function moveSheetCursor(seconds) {
  if(view!=="sheet"||!sheetCursor||!sheetTimings.length) return;
  const event=sheetTimings.findLast((item)=>item.milliseconds<=seconds*1000)||sheetTimings[0];
  if(event===sheetEvent) return;
  const svg=event.elements?.flat().find((node)=>node?.ownerSVGElement)?.ownerSVGElement||$("sheet-view").querySelector("svg");
  if(!svg) return;
  const newLine=!sheetEvent||sheetEvent.line!==event.line;
  sheetEvent=event;
  sheetCursor.setAttribute("x1",event.left);
  sheetCursor.setAttribute("x2",event.left);
  sheetCursor.setAttribute("y1",event.top);
  sheetCursor.setAttribute("y2",event.top+event.height);
  if(sheetCursor.parentNode!==svg) svg.append(sheetCursor);
  if(newLine && score.wanted) {
    const viewport=$("sheet-view").parentElement;
    const bounds=viewport.getBoundingClientRect(), cursor=sheetCursor.getBoundingClientRect();
    if(cursor.bottom>bounds.bottom||cursor.top<bounds.top) viewport.scrollTop+=cursor.top-bounds.top-24;
  }
}

function onScore(model, edited) {
  if (document.activeElement!==$("abc-source") || edited) $("abc-source").value=model.source;
  $("roll-hint").hidden=model.notes.length>0;
  $("play-score").disabled=!model.limit;
  $("score-retake").disabled=!modelReady||edited||!model.bars||!modelScore();
  showScoreActions();
  showScore(score.wanted?"playing":"paused",score.position,model.limit);
  drawSheet();
  if (model.limit && !edited) mark("abc_playable");
}

const player = new AudioPlayer($("waveform"), showAudio);
const score = new Score($("roll"),showScore,onScore,error);
const scoreWorker = new Worker("/score-worker.js");

function requestScore(source, closed, token) {
  if (!source || score.edited || (score.finished && score.source===source)) return;
  scorePending={source,closed,epoch:token};
  scheduleScore();
}

function scheduleScore() {
  if (scoreBusy || scoreTimer || !scorePending) return;
  scoreTimer=setTimeout(()=>{
    scoreTimer=undefined;
    const pending=scorePending;
    scorePending=undefined;
    if (!pending || pending.epoch!==epoch) return;
    scoreBusy=true;
    scoreWorker.postMessage(pending);
  },scorePending.closed?0:130);
}

scoreWorker.onmessage=({data})=>{
  scoreBusy=false;
  if (data.epoch===epoch && !score.edited) {
    if (data.error && data.closed) error(data.error);
    if (data.model) score.updateModel(data.model,data.closed);
  }
  scheduleScore();
};

// The service names the page files it serves in every reply. When the service is updated
// and restarted under an open page, the page's code is older than the service's replies:
// it asks to be reloaded instead of misreading them.
let pageVersion=null;
function notePageVersion(response) {
  const version=response.headers.get("X-Page-Version");
  if (!version) return;
  if (pageVersion===null) { pageVersion=version; return; }
  if (version===pageVersion) return;
  const notice=$("page-update");
  notice.hidden=false;
  // In the top layer it shows above an open dialog; reopening it puts it above a newer one.
  try {
    if (notice.matches(":popover-open")) notice.hidePopover();
    notice.showPopover();
  } catch { /* without popovers it is an ordinary fixed bar */ }
}
$("page-reload").onclick=()=>location.reload();
// A page left open with nothing to do still notices, while it is on screen.
setInterval(()=>{
  if (document.visibilityState==="visible") fetch("/api/settings").then(notePageVersion).catch(()=>{});
},30000);

async function api(path, data) {
  const response=await fetch(path,data===undefined?{}:{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),
  });
  notePageVersion(response);
  if (!response.ok) {
    const message=(await response.json().catch(()=>({}))).error;
    const error=new Error(message||t("error.request",{status:response.status}));
    error.status=response.status;
    throw error;
  }
  return response;
}

const THUMB='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2 10h4v11H2zM8 21h9.2a2 2 0 0 0 1.9-1.4l2.6-7.5a2 2 0 0 0-1.9-2.6H14l.8-4.2a2.3 2.3 0 0 0-2.2-2.7L8 9.2z"/></svg>';
function stored(key) { try { return localStorage.getItem(key); } catch { return null; } }
function store(key, value) { try { localStorage.setItem(key,value); } catch { /* storage may be unavailable */ } }

// Two requests the page makes of its listener: star the repository, and try the hosted model.
// Each is shown at most NUDGE_LIMIT times, at most once a day, and never again once its link
// was pressed or "don't ask again" was chosen. A song counts as heard after NUDGE_HEARD seconds
// of playing; the 1st, 5th and 20th song heard ask for a star. Liking a song asks too, and
// disliking one points to the hosted model. The counts are kept in this browser.
const NUDGE_LINKS={star:"https://github.com/ACE-Music/ACE-Music-V1-Flash",online:"https://acemusic.ai/"};
const NUDGE_LIMIT=3, NUDGE_SONGS=[1,5,20], NUDGE_GAP=24*3600*1000, NUDGE_SECONDS=15, NUDGE_HEARD=30;
let nudgeTimer=0, nudgeKind="";
// Playing time of the song on the player, and the songs already counted on this page.
const listening={id:"",seconds:0,at:0}, heardHere=new Set();
function nudgeState() {
  try { return {songs:0,star:{shown:0},online:{shown:0},...JSON.parse(stored("nudges")||"{}")}; }
  catch { return {songs:0,star:{shown:0},online:{shown:0}}; }
}
function hideNudge() { clearTimeout(nudgeTimer); $("nudge").hidden=true; }
function nudge(kind, reason) {
  const state=nudgeState(), mine=state[kind];
  if (mine.done || mine.shown>=NUDGE_LIMIT || Date.now()-(mine.last||0)<NUDGE_GAP || !$("nudge").hidden) return;
  mine.shown+=1; mine.last=Date.now();
  store("nudges",JSON.stringify(state));
  nudgeKind=kind;
  $("nudge-text").textContent=t(`nudge.${kind}.${reason}`);
  $("nudge-go").textContent=t(`nudge.${kind}.go`);
  $("nudge-go").href=NUDGE_LINKS[kind];
  $("nudge").hidden=false;
  clearTimeout(nudgeTimer);
  nudgeTimer=setTimeout(hideNudge,NUDGE_SECONDS*1000);
}
function settleNudge() {
  const state=nudgeState();
  state[nudgeKind].done=true;
  store("nudges",JSON.stringify(state));
  hideNudge();
}
// Called while a song plays: adds the time since the last call, and counts the song once.
function hearing(id) {
  const now=performance.now();
  if (listening.id!==id) { listening.id=id; listening.seconds=0; listening.at=now; }
  // A long gap is a pause or a hidden page, not listening.
  listening.seconds+=Math.min(1,(now-listening.at)/1000);
  listening.at=now;
  if (listening.seconds>=NUDGE_HEARD && !heardHere.has(id)) { heardHere.add(id); songHeard(); }
}
function songHeard() {
  const state=nudgeState();
  state.songs+=1;
  store("nudges",JSON.stringify(state));
  if (state.songs>=NUDGE_SONGS[Math.min(state.star.shown,NUDGE_SONGS.length-1)]) nudge("star","song");
}
$("nudge-go").onclick=settleNudge;        // the link opens in its own tab
$("nudge-never").onclick=settleNudge;
$("nudge-later").onclick=hideNudge;
// Saving a song to a file is a good moment as well.
$("download").addEventListener("click",()=>nudge("star","song"));
// The header's own star link counts as the request answered.
document.querySelector(".top .star").onclick=()=>{ nudgeKind="star"; settleNudge(); };
let collections={workspaces:[],playlists:[]};
let workspace=stored("workspace")||"default", playlist="", sort=stored("sort")||"newest";
const workspaceName=(item)=>item.name||t("library.default_workspace");
function choice(value, text) {
  const option=document.createElement("option");
  option.value=value;
  option.textContent=text;
  return option;
}
function showCollections() {
  if(!collections.workspaces.some((item)=>item.id===workspace)) workspace="default";
  if(!collections.playlists.some((item)=>item.id===playlist)) playlist="";
  $("workspace").replaceChildren(...collections.workspaces.map((item)=>choice(item.id,workspaceName(item))));
  $("workspace").value=workspace;
  $("song-workspace").replaceChildren(...collections.workspaces.map((item)=>choice(item.id,workspaceName(item))));
  if(active?.song) $("song-workspace").value=active.song.workspace;
  $("playlist-filter").replaceChildren(choice("",t("library.all_songs")),...collections.playlists.map((item)=>choice(item.id,item.name)));
  $("playlist-filter").value=playlist;
  // Which playlists hold the current song.
  const items=$("song-playlist-items");
  items.replaceChildren();
  if(!collections.playlists.length) {
    const note=document.createElement("p");
    note.textContent=t("song.no_playlists");
    items.append(note);
  }
  for(const item of collections.playlists) {
    const label=document.createElement("label"), box=document.createElement("input"), name=document.createElement("span");
    box.type="checkbox";
    box.checked=Boolean(active)&&item.songs.includes(active.id);
    box.disabled=!active;
    box.onchange=()=>changeLibrary(box.checked?"add_song":"remove_song",{id:item.id,song:active.id}).catch((e)=>error(e.message));
    name.textContent=item.name;
    label.append(box,name);
    items.append(label);
  }
}
async function loadLibrary() {
  collections=await (await api("/api/library")).json();
  showCollections();
}
async function changeLibrary(action, values) {
  collections=await (await api("/api/library",{action,...values})).json();
  showCollections();
  loadHistory();
}
document.querySelectorAll("[data-library]").forEach((button)=>button.onclick=async()=>{
  const action=button.dataset.library, [verb,noun]=action.split("_");
  $("library-menu").open=false;
  const current=noun==="workspace"?collections.workspaces.find((item)=>item.id===workspace):collections.playlists.find((item)=>item.id===playlist);
  try {
    if(verb==="create") {
      const name=window.prompt(t("library.name"));
      if(!name) return;
      await changeLibrary(action,{name});
      // Show the new one.
      if(noun==="workspace") { workspace=collections.workspaces.at(-1).id; store("workspace",workspace); }
      else playlist=collections.playlists.at(-1).id;
      showCollections();
      loadHistory();
    } else if(current && verb==="rename") {
      const name=window.prompt(t("library.name"),noun==="workspace"?workspaceName(current):current.name);
      if(name) await changeLibrary(action,{id:current.id,name});
    } else if(current && verb==="delete") {
      await changeLibrary(action,{id:current.id});
    }
  } catch(e) { error(e.message); }
});
$("workspace").onchange=()=>{ workspace=$("workspace").value; store("workspace",workspace); loadHistory(); };
$("playlist-filter").onchange=()=>{ playlist=$("playlist-filter").value; loadHistory(); };
$("sort").value=sort;
$("sort").onchange=()=>{ sort=$("sort").value; store("sort",sort); loadHistory(); };
function showView(mode) {
  $("history-list").dataset.view=mode;
  document.querySelectorAll("[data-mode]").forEach((button)=>button.setAttribute("aria-pressed",String(button.dataset.mode===mode)));
}
document.querySelectorAll("[data-mode]").forEach((button)=>button.onclick=()=>{ store("view-mode",button.dataset.mode); showView(button.dataset.mode); });
showView(stored("view-mode")||"list");

// A click on a cover plays that song; on the playing song it pauses.
async function playSong(id) {
  try {
    if(active?.id===id) { await player.toggle(); return; }
    player.initialize().catch(()=>{});      // start the audio output inside the click
    autoplay=true;
    openVersion(await (await api(`/api/sessions/${id}`)).json());
  } catch(e) { error(e.message); }
}
// The song before or after the current one, in the order the library shows.
function neighbour(step) {
  const order=[...document.querySelectorAll("#history-list .cover-play")].map((button)=>button.dataset.session);
  return order[order.indexOf(active?.id)+step];
}

// The current song's title, rating, cover and place in the library.
function showSong() {
  const song=active?.song;
  $("song-head").hidden=$("song-place").hidden=!song;
  if(!song) {
    $("bar-cover-play").hidden=true;
    $("bar-like").disabled=$("bar-dislike").disabled=true;
    $("bar-title").textContent="";
    return;
  }
  $("song-cover").src=$("bar-cover").src=song.cover;
  $("bar-cover-play").hidden=false;
  $("bar-like").disabled=$("bar-dislike").disabled=false;
  $("bar-like").setAttribute("aria-pressed",String(song.rating>0));
  $("bar-dislike").setAttribute("aria-pressed",String(song.rating<0));
  $("previous").disabled=!neighbour(-1);
  $("next").disabled=!neighbour(1);
  if(document.activeElement!==$("song-title")) $("song-title").value=song.title;
  $("bar-title").textContent=song.title;
  $("song-like").setAttribute("aria-pressed",String(song.rating>0));
  $("song-dislike").setAttribute("aria-pressed",String(song.rating<0));
  $("song-workspace").value=song.workspace;
}
async function updateSong(id, changes) {
  const song=await (await api(`/api/sessions/${id}/song`,changes)).json();
  if(versions.has(id)) versions.get(id).song=song;
  if(active?.id===id) showSong();
  loadHistory();
}
// Pressing the rating a song already has clears it.
const rate=(id,current,value)=>updateSong(id,{rating:current===value?0:value}).then(()=>{
  if(current!==value) nudge(value>0?"star":"online",value>0?"like":"dislike");
}).catch((e)=>error(e.message));
for(const [name,value] of [["like",1],["dislike",-1]]) {
  for(const place of ["song","bar"]) {
    $(`${place}-${name}`).innerHTML=THUMB;
    $(`${place}-${name}`).onclick=()=>rate(active.id,active.song.rating,value);
  }
}
$("back-audio").innerHTML=ICON.back;
$("replay").innerHTML=ICON.restart;
$("previous").innerHTML=ICON.previous;
$("next").innerHTML=ICON.next;
$("previous").onclick=()=>{ const id=neighbour(-1); if(id) playSong(id); };
$("next").onclick=()=>{ const id=neighbour(1); if(id) playSong(id); };
$("song-cover-play").onclick=$("bar-cover-play").onclick=()=>player.toggle().catch((e)=>error(e.message));
$("song-title").onchange=()=>updateSong(active.id,{title:$("song-title").value.trim()}).catch((e)=>error(e.message));
$("song-title").onkeydown=(event)=>{ if(event.key==="Enter") $("song-title").blur(); };
$("song-workspace").onchange=()=>updateSong(active.id,{workspace:$("song-workspace").value}).catch((e)=>error(e.message));
// In a desktop webview window.confirm can return without displaying a prompt.
// Only the explicit confirmation button may send a deletion request.
const deleteDialog=$("delete-song-dialog");
function askDeleteSong(id, name, fromHistory=false) {
  deleteDialog.dataset.session=id;
  deleteDialog.dataset.source=fromHistory ? "history" : "player";
  $("delete-song-message").textContent=t("song.delete_confirm",{name});
  deleteDialog.showModal();
}
$("delete-song").onclick=()=>{
  if(active) askDeleteSong(active.id,$("song-title").value||active.song.title);
};
$("delete-song-cancel").onclick=()=>deleteDialog.close();
$("delete-song-confirm").onclick=async()=>{
  if(!deleteDialog.open) return;
  const {session:id,source}=deleteDialog.dataset;
  deleteDialog.close();
  // A history row can refer to a song with no loadable session. The service
  // rechecks queue membership when it receives the confirmed ID.
  if(source==="player" && (active?.id!==id || $("delete-song").disabled)) return;
  if(active?.id===id) $("delete-song").disabled=true;
  try {
    error("");
    await changeLibrary("delete_song",{id});
    versions.delete(id);
    if(reference?.id===id) { reference=null; showReference(); }
    if(active?.id===id) {
      autoplay=false;
      showSongFull(false);
      displayVersion(null);
    }
  } catch(e) {
    if(active?.id===id) changeState(active.status);
    error(e.message);
  }
};
$("change-cover").onclick=()=>$("cover-file").click();
$("cover-file").onchange=async(event)=>{
  const file=event.target.files[0];
  if(!file||!active) return;
  try {
    const response=await fetch(`/api/sessions/${active.id}/cover`,{method:"POST",headers:{"Content-Type":file.type},body:file});
    if(!response.ok) throw new Error(t("error.request",{status:response.status}));
    active.song=await response.json();
    showSong();
    loadHistory();
  } catch(e) { error(e.message); }
};

let historyTimer, historyRequest=0, historyOffset=0, historyDay, historyMore=false, historyLoading=false;
// Days the user folded away, by their heading text.
const folded=new Set();
function showDay(heading) {
  const closed=folded.has(heading.dataset.day);
  heading.querySelector("button").setAttribute("aria-expanded",String(!closed));
  let count=0;
  for(let row=heading.nextElementSibling; row && !row.classList.contains("day"); row=row.nextElementSibling) {
    row.hidden=closed;
    count++;
  }
  heading.querySelector(".day-count").textContent=count;
}
async function loadHistory(append=false) {
  const request=++historyRequest;
  if(!append) { historyOffset=0; historyDay=undefined; }
  historyLoading=true;
  const params=new URLSearchParams({q:$("history-query").value,offset:historyOffset,workspace,playlist,sort});
  try {
    const page=await (await api(`/api/sessions?${params}`)).json();
    if(request!==historyRequest) return;
    const list=$("history-list");
    if(!append) list.replaceChildren();
    for(const item of page.sessions) {
      // Group by day when the order is by time.
      const day=new Date(item.updated*1000).toLocaleDateString(language,{weekday:"long",month:"short",day:"numeric"});
      if(sort!=="liked" && day!==historyDay) {
        const heading=document.createElement("li"), toggle=document.createElement("button"), name=document.createElement("span"), count=document.createElement("span");
        heading.className="day";
        heading.dataset.day=historyDay=day;
        toggle.type="button";
        name.textContent=day;
        count.className="day-count";
        toggle.append(name,count);
        toggle.onclick=()=>{ folded.has(day)?folded.delete(day):folded.add(day); showDay(heading); };
        heading.append(toggle);
        list.append(heading);
      }
      const li=document.createElement("li"), open=document.createElement("button"), cover=document.createElement("img");
      const play=document.createElement("button"), mark=document.createElement("span");
      const title=document.createElement("span"), caption=document.createElement("span"), facts=document.createElement("span"), rating=document.createElement("span");
      li.className="song";
      li.dataset.rating=item.rating;
      li.draggable=true;
      li.addEventListener("dragstart",(e)=>{
        e.dataTransfer.setData(SONG_TYPE,JSON.stringify({id:item.id,title:item.title,seconds:item.seconds}));
        e.dataTransfer.setData("text/plain",item.title);
        e.dataTransfer.effectAllowed="copy";
      });
      open.type="button";
      open.className="song-open";
      open.dataset.session=item.id;
      open.setAttribute("aria-current",String(active?.id===item.id));
      cover.className="cover";
      cover.loading="lazy";
      cover.alt="";
      cover.src=item.cover;
      play.type="button";
      play.className="cover-play";
      play.dataset.session=item.id;
      play.dataset.playing=String(active?.id===item.id && player.requested);
      play.setAttribute("aria-label",`${t("now.play")}: ${item.title}`);
      mark.className="play-mark";
      mark.innerHTML=ICON.play+ICON.pause;
      play.append(cover,mark);
      play.onclick=()=>playSong(item.id);
      title.className="song-title";
      title.textContent=item.title;
      caption.className="song-caption";
      caption.textContent=item.caption;
      facts.className="song-facts";
      facts.textContent=item.status==="complete"?clock(item.seconds):`${clock(item.seconds)}  ${statusText(item.status)}`;
      open.append(title,caption,facts);
      open.onclick=async()=>{
        autoplay=false;
        try { openVersion(await (await api(`/api/sessions/${item.id}`)).json()); }
        catch(e) { error(e.message); }
      };
      li.append(play,open);
      list.append(li);
      if(item.orphaned) {
        // This song may have no checkpoint. Offer deletion without opening it.
        const remove=$("delete-song").cloneNode(true);
        remove.removeAttribute("id");
        remove.removeAttribute("data-i18n-attr");
        remove.disabled=false;
        remove.title=t("song.delete");
        remove.setAttribute("aria-label",`${remove.title}: ${item.title}`);
        remove.onclick=()=>askDeleteSong(item.id,item.title,true);
        li.append(remove);
        continue;
      }
      rating.className="song-rate";
      for(const [value,key] of [[1,"song.like"],[-1,"song.dislike"]]) {
        const button=document.createElement("button");
        button.type="button";
        button.className="rate";
        button.innerHTML=THUMB;
        button.dataset.value=value;
        button.title=t(key);
        button.setAttribute("aria-label",t(key));
        button.setAttribute("aria-pressed",String(item.rating===value));
        button.onclick=()=>rate(item.id,item.rating,value);
        rating.append(button);
      }
      li.append(rating);
    }
    historyOffset+=page.sessions.length;
    historyMore=page.more;
    list.querySelectorAll(".day").forEach(showDay);
    $("previous").disabled=!neighbour(-1);
    $("next").disabled=!neighbour(1);
    $("history-status").textContent=list.children.length?"":t($("history-query").value||playlist?"history.none":"history.empty");
  } catch(e) {
    if(request===historyRequest) $("history-status").textContent=serverText(e.message);
  }
  if(request===historyRequest) {
    historyLoading=false;
    // Keep loading while the list does not fill its box (folded days, tall windows).
    if(historyMore && nearEnd()) loadHistory(true);
  }
}

$("history-query").oninput=()=>{
  clearTimeout(historyTimer);
  historyTimer=setTimeout(()=>loadHistory(),180);
};
// The next page loads near the end of the list: of its own scroll box on wide windows,
// of the page where the list is as tall as its songs.
function nearEnd() {
  const list=$("history-list");
  if(getComputedStyle(list).overflowY==="visible") return list.getBoundingClientRect().bottom<window.innerHeight+300;
  return list.scrollTop+list.clientHeight>list.scrollHeight-300;
}
const loadMore=()=>{ if(historyMore && !historyLoading && nearEnd()) loadHistory(true); };
$("history-list").onscroll=loadMore;
window.addEventListener("scroll",loadMore,{passive:true});
window.addEventListener("resize",loadMore);
function flash(button, key) {
  const original=button.dataset.i18n;
  button.textContent=t(key);
  setTimeout(()=>{ button.textContent=t(original); },1500);
}
document.querySelectorAll("[data-copy]").forEach((button)=>button.onclick=async()=>{
  await navigator.clipboard.writeText($(button.dataset.copy).textContent);
  flash(button,"song.copied");
});
setupPrompts();
// Keep this song's description and lyrics as a prompt, named after the song.
$("song-prompt-save").onclick=()=>{
  if(active) savePrompt({caption:active.options.caption,lyrics:active.options.lyrics,name:$("song-title").value},$("song-prompt-save"));
};
$("reuse-inputs").onclick=()=>{
  if(!active) return;
  for(const [key,value] of Object.entries(active.options)) {
    const field=$("form").elements.namedItem(key);
    if(!field) continue;
    if(field.type==="checkbox") field.checked=Boolean(value);
    else if(key==="sampler" && ["euler","euler50"].includes(value)) field.value="euler16";
    else field.value=value??"";
  }
  if(active.options.sampling) fillSampling(active.options.sampling);
  $("form").elements.output.value=!active.options.abc?"audio":active.options.music?"both":"score";
  showOutput();
  flash($("reuse-inputs"),"history.reused");
};

function changeState(state) {
  currentState=state;
  $("status").dataset.state=state;
  $("status").textContent=statusText(state);
  const busy=["queued","running","pausing"].includes(state);
  showGenerate();
  $("delete-song").disabled=!active||busy;
  $("initialize-model").disabled=busy||!modelReady;
  $("weight-bits").disabled=busy||!modelReady;
  $("pause").disabled=!modelReady||(state!=="paused"&&state!=="running");
  // Pause and Stop are icon buttons: the symbol and the spoken name follow the state.
  const pauseName=t(state==="paused"?"compose.resume":"compose.pause");
  $("pause").dataset.icon=state==="paused"?"play":"pause";
  $("pause").title=pauseName; $("pause").setAttribute("aria-label",pauseName);
  if(active) active.status=state;
  showScoreActions();
  $("stop").disabled=state==="pausing"||(!busy&&state!=="paused");
}

// Plan values as the cards show them: length as m:ss, metre as a fraction (6 is 6/8), key as "G maj", language code in capitals.
function metaText(key,value) {
  const number=Number(value);
  if(key==="duration"&&Number.isFinite(number)) return clock(number);
  if(key==="timesignature"&&Number.isFinite(number)) return number===6?"6/8":`${number}/4`;
  if(key==="language") return String(value).toUpperCase();
  if(key==="keyscale") return String(value).replace(/\s*major$/i," maj").replace(/\s*minor$/i," min");
  return String(value);
}
function setMetadata(metadata) {
  for(const [key,cell] of metadataCells) {
    const value=metadata[key];
    const next=value==null||value===""?"—":metaText(key,value);
    if(cell.textContent!==next) cell.textContent=next;
  }
  // The language model may rewrite the description; show what the song was made from.
  if(metadata.caption) $("song-caption").textContent=metadata.caption;
}
function showLyrics() {
  // An uploaded song's description and lyrics are written by the user, in place.
  const editable=Boolean(active?.options?.upload);
  for(const [id,key] of [["song-caption","song.caption.placeholder"],["song-lyrics","song.lyrics.placeholder"]]) {
    $(id).contentEditable=editable?"plaintext-only":"false";
    $(id).dataset.editable=String(editable);
    $(id).dataset.placeholder=editable?t(key):"";
  }
  if(editable) $("song-caption").textContent=(active.options.caption||"").trim();
  const lyrics=active ? (active.options.lyrics||"").trim() : "";
  $("song-lyrics").textContent=lyrics||(editable?"":active?t("now.no_lyrics"):"");
}
for(const [id,key] of [["song-caption","caption"],["song-lyrics","lyrics"]]) {
  $(id).addEventListener("blur",async()=>{
    if(!active?.options?.upload) return;
    const value=$(id).innerText.trim();
    if(value===(active.options[key]||"").trim()) return;
    try {
      await updateSong(active.id,{[key]:value});
      active.options[key]=value;
      flash($(id).closest("section").querySelector(".copy"),"song.saved");
    } catch(e) { error(e.message); }
  });
}

// The states a song stays in until someone acts on it.
const SETTLED=["complete","paused","stopped","failed"];

// While catching up, the page follows the server's current status. Old status
// events still finish the audio stream, but must not change the controls.
async function consume(event, version, token, replay=false) {
  if (event.event==="status") {
    if(!replay) {
      version.status=event.status;
      changeState(event.status);
    }
    // A song that ended or paused before its first window was complete plays what it has.
    if (autoplay&&event.status!=="running"&&player.frontier>0) { autoplay=false; player.toggle(); }
    if (event.status==="complete"||event.status==="stopped") {
      player.finish();
      // The finished song gets its final cover, drawn from its audio.
      api(`/api/sessions/${version.id}`).then((response)=>response.json()).then((saved)=>{
        version.song=saved.song;
        if(active===version) showSong();
      }).catch(()=>{});
    }
    drawTimeline();
  }
  if (event.event==="metadata"||event.event==="metadata_preview") setMetadata(event.metadata);
  if (event.event==="abc") {
    // A score that is being written now comes into view by itself.
    if(submitted && !scoreShown) {
      scoreShown=true;
      $("score-panel").open=true;
      $("score-panel").scrollIntoView({behavior:"smooth",block:"start"});
    }
    rawABC=event.text.replace(/<\/?a?b?c?$/,"");
    requestScore(rawABC,false,token);
  }
  if (event.event==="abc_final") {
    rawABC=event.text;
    requestScore(rawABC,true,token);
  }
  if (event.event==="stage_end") {
    const label=event.stage==="plan"?t("trace.plan"):t("trace.stage",{stage:event.stage.toUpperCase()});
    trace(label,event.seconds);
    if(Number.isFinite(event.seconds)&&Number.isFinite(event.elapsed)) {
      // The music stage's coordinator elapsed includes queued audio rendering; last_music_elapsed
      // is when the LM actually emitted its last token.
      const elapsed=Number.isFinite(event.last_music_elapsed)?event.last_music_elapsed:event.elapsed;
      timing("lm",label,{...event,elapsed});
    }
    if (event.stage==="abc" && rawABC && ["stop","retained","given","transcribed"].includes(event.reason)) {
      requestScore(rawABC,true,token);
    }
  }
  if (event.event==="cache" && event.stage!=="plan") trace(t("trace.cache",{stage:event.stage.toUpperCase(),hit:event.hit ?? "?",candidate:event.candidate}));
  if (event.event==="dit") {
    const frames=event.model_frames?t("trace.dit.frames",{n:event.model_frames}):"";
    const guidance=event.cfg_scale>1?`, ${(event.guidance || "cfg").toUpperCase()} ${event.cfg_scale}`:"";
    const text=t(event.condition_cache_hit?"trace.dit.text.reused":"trace.dit.text.encoded");
    const label=t("trace.dit",{start:event.start,end:event.end,sampler:event.sampler.toUpperCase(),steps:event.steps});
    trace(label+frames+guidance+text,event.seconds);
    timing("dit",label,event);
  }
  if (event.event==="decoder") {
    const label=t("trace.decoder",{start:event.start,end:event.end});
    trace(label,event.seconds);
    timing("decoder",label,event);
    windowDecoded=true;
  }
  if (event.event==="first_pcm") { firstAudio=event.elapsed; drawTimeline(); }
  if (event.event==="error") error(event.message);
  if (event.event==="warning") trace(serverText(event.message));
  if (event.event==="fork") {
    trace(event.seconds===undefined?t("trace.retake.bar",{seed:event.seed}):t("trace.retake.seconds",{seconds:event.seconds.toFixed(2),seed:event.seed}));
    if (event.seconds!==undefined) {
      player.seek(event.seconds);
      $("cut").value=event.seconds.toFixed(2);
      player.cut=event.seconds;
      player.draw();
      showAudio(player.state,player.position,player.frontier);
    }
  }
  if (event.event==="audio") {
    for(let start=Math.max(event.start,Math.round(player.frontier*48000));start<event.end;start+=480000) {
      const end=Math.min(start+480000,event.end);
      const response=await api(`/api/sessions/${version.id}/pcm?start=${start}&end=${end}&mix=${version.mix}`);
      const values=new Float32Array(await response.arrayBuffer());
      if (token!==epoch) return;
      player.append(start,end,values);
      showAudio(player.state,player.position,player.frontier);
      if(autoplay&&startsPlayback(event,windowDecoded,end===event.end)) { autoplay=false; await player.toggle(); }
    }
    if (!event.retained) mark("audio_playable");
  }
}

async function watch(version, token, cursor=0, replay=false) {
  try {
    while(token===epoch) {
      const data=await (await api(`/api/sessions/${version.id}/events?since=${cursor}`)).json();
      if(token!==epoch) return;
      // A different client can resume the song while we download its history.
      if(replay && version.status!==data.status) changeState(data.status);
      for(const event of data.events) {
        await consume(event,version,token,replay);
        if(token!==epoch) return;
        cursor=event.seq;
        version.cursor=cursor;
      }
      if(data.events.length<256) {
        replay=false;
        if(SETTLED.includes(data.status)) {
          changeState(data.status);
          loadHistory();
          break;
        }
      }
      await new Promise((resolve)=>setTimeout(resolve,data.events.length>=256?0:220));
    }
  } catch(e) {
    if (token===epoch) {
      error(t("error.reconnect",{message:serverText(e.message)}));
      setTimeout(()=>{if(token===epoch) watch(version,token,cursor,replay);},1100);
    }
  }
}

function openVersion(version, fresh=false) {
  if (!versions.has(version.id)) versions.set(version.id,version);
  else Object.assign(versions.get(version.id),version);
  version=versions.get(version.id);
  version.cursor=0;
  version.trackLoad=null;
  version.mix=["complete","stopped"].includes(version.status) ? "track" : "preview";
  displayVersion(version,fresh);
  watch(version,epoch,0,SETTLED.includes(version.status));
}

// Opening a song and clearing a deleted song both retire the old player and event stream.
function displayVersion(version, fresh=false) {
  ++epoch;
  active=version;
  $("history-list").querySelectorAll("button[data-session]").forEach((button)=>{
    button.setAttribute("aria-current",String(button.dataset.session===version?.id));
  });
  const location=new URL(window.location.href);
  if(version) location.searchParams.set("session",version.id);
  else location.searchParams.delete("session");
  window.history.replaceState(null,"",location);
  $("download").dataset.session=version?.id||"";
  if(version) setDownloadFormat($("download-format").value);
  else $("download").removeAttribute("href");
  $("download-box").hidden=!version;
  $("seed").textContent=version?t("now.seed",{seed:version.options.seed}):"";
  $("trace").replaceChildren();
  timeline=[]; firstAudio=undefined; windowDecoded=false;
  drawTimeline();
  setMetadata({});
  $("song-caption").textContent=version?.options.caption||"";
  showSong();
  showCollections();
  showLyrics();
  $("abc-source").value="";
  $("sheet-view").replaceChildren();
  sheetTimings=[]; sheetCursor=sheetEvent=undefined;
  $("roll-hint").hidden=false;
  $("play-score").disabled=true;
  $("score-retake").disabled=true;
  $("cut").value=0;
  rawABC="";
  scoreShown=false;
  clearTimeout(scoreTimer); scoreTimer=undefined;
  scorePending=undefined;
  player.reset(); score.reset();
  score.batch=version?.options.score_batch||4;
  score.cap=version?.options.max_duration;
  showAudio("paused",0,0);
  marks=new Set(); waits.audio=waits.abc=0;
  submitted=fresh?performance.now():0;
  changeState(version?.status||"idle");
  $("reuse-inputs").disabled=!version;
}

async function control(action, payload={}) {
  if(!active||(!modelReady&&(action==="resume"||action==="retake"))) return;
  const token=epoch;
  try {
    error("");
    const response=await (await api(`/api/sessions/${active.id}/${action}`,payload)).json();
    if(token!==epoch) return;
    if(action==="retake") openVersion(response,true);
    else if(action==="resume" || (action==="stop" && response.status==="stopped")) {
      // Stopping a paused song is synchronous. Retire any pending PCM read
      // and continue from the last fully consumed event, including the stop.
      changeState(response.status);
      watch(active,++epoch,active.cursor,true);
    }
  } catch(e) {
    if(token===epoch) error(e.message);
  }
}

$("form").addEventListener("submit",(e)=>{
  e.preventDefault();
  // A cover plans the song from the form, then follows the reference song's score; it is as
  // long as that song unless the form asks for another length.
  if(!reference) { startSong(); return; }
  const extra={score:reference.abc,abc:true,music:true};
  if(!$("form").elements.duration.value) extra.duration=Math.round(reference.seconds*100)/100;
  startSong(extra);
});
// Start a new song from the form; `extra` replaces form values (a cover passes its score).
async function startSong(extra={}) {
  if(!modelReady) return;
  const form=$("form");
  // Cap long requests before the browser checks the rest of the form.
  for (const field of [form.elements.duration, form.elements.max_duration]) {
    if (field.validity.rangeOverflow) field.value = field.max;
  }
  if(!form.reportValidity()) return;
  try {
    error("");
    const values=Object.fromEntries(new FormData(form));
    values.abc=values.output!=="audio";
    values.music=values.output!=="score";
    delete values.output;
    values.workspace=workspace;
    values.streaming=form.elements.streaming.checked;
    Object.assign(values,extra);
    $("generate").disabled=true;
    // A streamed song starts playing by itself when its first audio arrives; the audio
    // output has to be started here, inside the click.
    autoplay=values.streaming&&values.music;
    if(autoplay) player.initialize().catch(()=>{});
    const before=performance.now();
    const version=await (await api("/api/sessions",values)).json();
    openVersion(version,true);
    submitted=before;
    loadHistory();       // a batch queues further songs; they are listed in the history
  } catch(err) { error(err.message); changeState(active?.status||"idle"); }
}
// Songs per run: the stepper beside Generate.
for(const step of document.querySelectorAll(".count .step")) step.onclick=()=>{
  const field=$("form").elements.batch;
  field.value=Math.min(+field.max,Math.max(+field.min,(+field.value||1)+ +step.dataset.step));
};
$("pause").onclick=()=>control(active?.status==="paused"?"resume":"pause");
$("stop").onclick=()=>control("stop");
// Keep the live stream playing until the listener starts, seeks or replays the finished song.
async function withReplayMix(action) {
  const version = active, token = epoch;
  try {
    if (version?.mix === "preview" && player.finished) {
      if (!version.trackLoad) {
        const frames = Math.round(player.frontier * 48000);
        version.trackLoad = (async () => {
          const chunks = [];
          for (let start = 0; start < frames; start += 480000) {
            const end = Math.min(start + 480000, frames);
            const response = await api(`/api/sessions/${version.id}/pcm?start=${start}&end=${end}&mix=track`);
            const samples = new Float32Array(await response.arrayBuffer());
            if (token !== epoch) return;
            chunks.push({kind:"chunk", start, end, samples});
          }
          player.replaceRecording(chunks);
          version.mix = "track";
        })().finally(() => { if (epoch === token) version.trackLoad = null; });
      }
      await version.trackLoad;
    }
    if (epoch === token) await action();
  } catch (e) {
    if (epoch === token) error(e.message);
  }
}

$("play").onclick=(event)=>{
  if (event.isTrusted && !player.requested) mark("audio_play_requested");
  if (player.requested) player.toggle().catch((e)=>error(e.message));
  else {
    const ready = player.initialize();
    withReplayMix(async () => { await ready; await player.toggle(); });
  }
};
$("replay").onclick=()=>{
  const ready = player.initialize();
  withReplayMix(async () => { await ready; await player.replay(); });
};
$("back-audio").onclick=()=>withReplayMix(()=>player.seek(player.position-10));
$("waveform").onclick=(event)=>{
  const bounds=$("waveform").getBoundingClientRect();
  const duration=player.finished?Math.max(1,player.frontier):Math.max(10,player.frontier);
  const position=(event.clientX-bounds.left)*duration/bounds.width;
  withReplayMix(()=>player.seek(position));
};
$("play-score").onclick=(event)=>{
  if (event.isTrusted && !score.wanted) mark("abc_play_requested");
  score.toggle().catch((e)=>error(e.message));
};
$("seek").onpointerdown=()=>{ seeking=true; };
$("seek").onpointerup=()=>{ seeking=false; };
$("seek").onpointercancel=()=>{ seeking=false; };
$("seek").oninput=(e)=>{
  const position=Number(e.target.value);
  withReplayMix(()=>player.seek(position));
  $("cut").value=(Math.floor(Number(e.target.value)*25/2)*2/25).toFixed(2);
  player.cut=Number($("cut").value);
  player.draw();
};
$("cut").oninput=()=>{
  player.cut=Number($("cut").value);
  player.draw();
};
$("seek-score").oninput=(e)=>score.seek(Number(e.target.value));

function seedForRetake() {
  const value=$("retake-seed").value;
  return value===""?crypto.getRandomValues(new Uint32Array(1))[0] % (2**31-1):Number(value);
}
$("retake").onclick=()=>control("retake",{seconds:Number($("cut").value),seed:seedForRetake()});
$("score-audio").onclick=()=>{
  // A score that is not the song's own writing (edited, imported, or transcribed from audio)
  // makes a new song from the form: a cover.
  if(score.edited||!modelScore()) {
    // A cover: the model plans the song from the form and then follows this score.
    startSong({score:score.source,abc:true,music:true});
    return;
  }
  // The audio starts by itself; its output has to be started inside this click.
  autoplay=true;
  player.initialize().catch(()=>{});
  control("retake",{abc_prefix:rawABC,seed:active.options.seed,music:true});
};
$("score-retake").onclick=()=>{
  try { control("retake",{abc_prefix:score.retakePrefix(),seed:seedForRetake()}); }
  catch(e) { error(e.message); }
};

document.querySelectorAll(".tabs [data-view]").forEach((tab)=>tab.onclick=()=>{
  view=tab.dataset.view;
  document.querySelectorAll(".tabs [data-view]").forEach((other)=>{
    const selected=other===tab;
    other.setAttribute("aria-selected",String(selected));
    $(other.dataset.view+"-view").hidden=!selected;
  });
  if(view==="sheet") drawSheet();
  if(view==="roll") score.draw();
});
$("import").onclick=()=>$("file").click();
$("file").onchange=async(e)=>{
  try {
    const file=e.target.files[0];
    if(!file) return;
    if(file.size>2_000_000) throw new Error(t("score.too_large"));
    score.update(await file.text(),true,true);
    if(!score.model) throw new Error(t("score.unparsed"));
    document.querySelector(".tabs [data-view=roll]").click();
  } catch(err) { error(err.message); }
};
$("apply-abc").onclick=()=>{
  try { score.update($("abc-source").value,true,true); }
  catch(e) { error(e.message); }
};

// The file a background service writes to; a service run in a terminal writes there instead.
// Declared before the first readiness is shown, which names it after a failed warmup.
let serviceLog=null;
const showServiceLog=()=>{
  const line=$("service-log");
  line.hidden=!serviceLog;
  line.textContent=serviceLog ? t("model.failed.log",{path:serviceLog}) : "";
};

// Icons for what the model chip reports: the language model's precision, its core passes,
// and the DiT's audio window.
const MODEL_ICONS={
  precision:'<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="4" width="8" height="8" rx="1.5"/><path d="M6 1.5v2.5M10 1.5v2.5M6 12v2.5M10 12v2.5M1.5 6H4M1.5 10H4M12 6h2.5M12 10h2.5"/></svg>',
  loop:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.2 8a5.2 5.2 0 1 1-1.5-3.7"/><path d="M12.4 1.8v2.9H9.5"/></svg>',
  window:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h-2v11h2M12.5 2.5h2v11h-2"/><path d="M5.5 7v2M8 4.5v7M10.5 6v4"/></svg>',
};
function showModelReadiness(info) {
  lastInfo=info;
  const readiness=info.readiness??"ready";
  modelReady=mode==="live"&&readiness==="ready";
  // What is loaded, as the service reports it: in the bar an icon and a short value each,
  // explained on hover; written out in full in the chip's menu.
  const parts=[], details=[];
  if(info.flash_precision) {
    parts.push(info.flash_precision);
    details.push({icon:"precision",text:info.flash_precision,tip:t("model.tip.precision",{value:info.flash_precision})});
  }
  if(info.loop_depth) {
    parts.push(t("model.loop_depth",{n:info.loop_depth}));
    details.push({icon:"loop",text:`×${info.loop_depth}`,tip:t("model.tip.loop_depth",{n:info.loop_depth})});
  }
  if(info.dit_window_frames) {
    // The DiT works on 25 frames per second of song.
    const seconds=(info.dit_window_frames/25).toLocaleString(language);
    parts.push(t("model.window",{n:info.dit_window_frames}));
    details.push({icon:"window",text:String(info.dit_window_frames),tip:t("model.tip.window",{n:info.dit_window_frames,seconds})});
  }
  $("backend").replaceChildren(...details.map(({icon,text,tip})=>{
    const part=document.createElement("span");
    part.className="model-part";
    part.title=tip;
    part.setAttribute("aria-label",tip);
    part.innerHTML=MODEL_ICONS[icon];
    part.append(text);
    return part;
  }));
  $("model-chip").dataset.state=readiness;
  $("model-state").textContent=t("model."+readiness);
  // In a narrow window the chip is only its lamp: the state is still there on hover.
  $("model-chip").querySelector("summary").title=t("model."+readiness);
  $("model-controls").hidden=!info.can_initialize;
  if(info.sampling_defaults && !samplingDefaults) { samplingDefaults=info.sampling_defaults; fillSampling(samplingDefaults); }
  const guidance=document.querySelector('input[name="cfg_scale"]');
  guidance.disabled=info.audio_backend==="pytorch";
  guidance.closest("label").hidden=guidance.disabled;
  $("wake-models").hidden=readiness!=="cold";
  $("model-readiness").textContent=modelReady?parts.join(t("list.separator")):
    t(({failed:"model.failed.note",cold:"model.cold",profiling:"model.profiling"})[readiness]||"model.warming.note")+
    (readiness==="failed" && serviceLog ? " "+t("model.failed.log",{path:serviceLog}) : "");
  changeState(active?.status||"idle");
  if(info.busy) $("initialize-model").disabled=$("weight-bits").disabled=true;
  $("retake").disabled=!modelReady||!player.frontier;
  $("score-retake").disabled=!modelReady||score.edited||!score.model?.bars||!modelScore();
  showScoreActions();
  // Settings cannot be open before the readout is set up, which is after the first info.
  if($("settings-dialog").open) renderRuntime();
}

$("initialize-model").onclick=async()=>{
  const bits=Number($("weight-bits").value);
  const expected=bits===16?"BF16":`${bits}-bit`;
  try {
    error("");
    showModelReadiness(await (await api("/api/model/initialize",{weight_bits:bits})).json());
    await waitForModel();
    const info=await (await api("/api/info")).json();
    if(info.flash_precision!==expected) error(t("model.initialize.failed",{precision:info.flash_precision}));
  } catch(e) { error(e.message); }
};

$("wake-models").onclick=async()=>{
  try {
    await api("/api/model/wake", {});
    showModelReadiness(await (await api("/api/info")).json());
    await waitForModel();
  } catch(e) { error(e.message); }
};

setupProfile(api, async () => {
  const info = await (await api("/api/info")).json();
  showModelReadiness(info);
  if (info.readiness === "profiling") void waitForModel();
});

async function waitForModel() {
  while(!modelReady) {
    await new Promise((resolve)=>setTimeout(resolve,1000));
    try {
      const info=await (await api("/api/info")).json();
      showModelReadiness(info);
      if(["cold","failed"].includes(info.readiness)) return;
    } catch {
      $("model-readiness").textContent=t("model.retry.note");
    }
  }
}

async function connectToModel() {
  for (;;) {
    try {
      return await (await api("/api/info")).json();
    } catch {
      $("model-readiness").textContent=t("model.wait.note");
      await new Promise((resolve)=>setTimeout(resolve,1000));
    }
  }
}

// Streaming is about audio; a score alone has nothing to stream.
function showOutput() { $("form").elements.streaming.disabled=$("form").elements.output.value==="score"; }
$("form").querySelectorAll("input[name=output]").forEach((input)=>{ input.onchange=showOutput; });

// The song column can take the whole window and go back.
function showSongFull(full) {
  document.body.classList.toggle("song-full",full);
  $("expand-song").setAttribute("aria-pressed",String(full));
  labelGlyph($("expand-song"),full?"now.collapse":"now.expand");
  document.querySelector(".stage").scrollTop=0;
  if(view==="roll") score.draw();
  if(view==="sheet") drawSheet();
}
// An icon button's name lives in its tooltip and accessible label, and follows the language.
function labelGlyph(button,key) {
  button.dataset.i18nAttr=`title:${key};aria-label:${key}`;
  button.title=t(key); button.setAttribute("aria-label",t(key));
}
$("expand-song").onclick=()=>showSongFull(!document.body.classList.contains("song-full"));
document.addEventListener("keydown",(event)=>{
  if(event.key==="Escape" && document.body.classList.contains("song-full")) showSongFull(false);
});

// The score canvases have no size while their panel is closed.
$("score-panel").addEventListener("toggle",()=>{
  try { localStorage.setItem("score-open",String($("score-panel").open)); } catch { /* storage may be unavailable */ }
  if(!$("score-panel").open) return;
  if(view==="sheet") drawSheet();
  if(view==="roll") score.draw();
});
try { if(localStorage.getItem("score-open")==="false") $("score-panel").open=false; } catch { /* storage may be unavailable */ }

for(const code of languages) {
  const option=document.createElement("option");
  option.value=code;
  option.lang = code;
  option.textContent = languageNames[code];
  $("language").append(option);
}
$("language").value=language;
// The language menu is as wide as the chosen language, not the longest one, so the top bar keeps
// one row. CSS field-sizing does this where the browser has it; elsewhere it is measured here.
function fitLanguageMenu() {
  const menu=$("language");
  if(CSS.supports("field-sizing","content")) return;
  const style=getComputedStyle(menu);
  const probe=document.createElement("span");
  probe.textContent=menu.selectedOptions[0]?.textContent||"";
  probe.style.cssText=`position:absolute;visibility:hidden;white-space:pre;font:${style.font}`;
  document.body.append(probe);
  const edges=["paddingLeft","paddingRight","borderLeftWidth","borderRightWidth"].reduce((sum,key)=>sum+parseFloat(style[key]),0);
  menu.style.width=`${Math.ceil(probe.getBoundingClientRect().width+edges)}px`;
  probe.remove();
}
fitLanguageMenu();
function renderText() {
  applyStatic();
  fitLanguageMenu();
  // Text that depends on state is set by the code that owns the state.
  if(lastInfo) showModelReadiness(lastInfo); else changeState(currentState);
  showAudio(...audioView);
  showScore(score.wanted?"playing":"paused",score.position,score.model?.limit||0);
  drawTimeline();
  showLyrics();
  showCollections();
  showServiceLog();
  if(mode==="live") loadHistory();
}
$("language").onchange=()=>{ setLanguage($("language").value); renderText(); };
applyStatic();
showAudio(...audioView);
drawTimeline();

try {
  const info=await connectToModel();
  mode=info.mode;
  player.playbackGain=info.playback_gain ?? 1;
  if(mode!=="live") { $("model-chip").dataset.state="offline"; $("model-state").textContent=t("model.offline"); }
  if(mode==="live") {
    showModelReadiness(info);
    if(info.flash_precision) $("weight-bits").value=info.flash_precision==="BF16"?"16":info.flash_precision.split("-")[0];
    setMetadata({});
    await loadLibrary();
    loadHistory();
    if(["warming","profiling"].includes(info.readiness)) void waitForModel();
    const session=new URLSearchParams(window.location.search).get("session");
    if(session && /^[0-9a-f]{32}$/.test(session)) {
      const version=await (await api(`/api/sessions/${session}`)).json();
      openVersion(version);
    }
  } else {
    // Retire the original local preview address without touching its sessions.
    if (window.location.hostname === "127.0.0.1" && window.location.port === "18765") {
      window.location.replace("http://127.0.0.1:18768/");
    }
    $("model-readiness").textContent=t("model.offline.note");
    $("generate").dataset.i18n="model.offline.button";
    $("generate").textContent=t("model.offline.button");
    error(t("model.offline.note"));
  }
} catch(e) {
  $("model-readiness").textContent=t("model.none.note");
  error(e.message);
}

// Download format: FLAC unless the listener picked another one before.
function setDownloadFormat(format){
  $("download-format").value=format;
  if ($("download").dataset.session) $("download").href=`/api/sessions/${$("download").dataset.session}/${format}`;
}
$("download-format").addEventListener("change",(event)=>{
  try { localStorage.setItem("download-format",event.target.value); } catch (error) {}
  setDownloadFormat(event.target.value);
});
{
  let saved=null;
  try { saved=localStorage.getItem("download-format"); } catch (error) {}
  setDownloadFormat(["flac","mp3","wav"].includes(saved) ? saved : "flac");
}

// The musical score panel can fill the window; the piano roll redraws itself when its size changes.
// The panel is enlarged with a class, so it works where the browser refuses native full screen
// (an embedded view, an iframe); native full screen is asked for on top of it.
function setScoreExpanded(on){
  const panel=$("score-panel");
  panel.classList.toggle("expanded",on);
  if (on) panel.open=true;
  document.body.classList.toggle("score-expanded",on);
  $("score-fullscreen").setAttribute("aria-pressed",String(on));
  labelGlyph($("score-fullscreen"),on ? "score.exit_fullscreen" : "score.fullscreen");
  if (on && panel.requestFullscreen) panel.requestFullscreen().catch(()=>{});
  if (!on && document.fullscreenElement) document.exitFullscreen();
  window.dispatchEvent(new Event("resize"));
}
$("score-fullscreen").onclick=event=>{
  event.preventDefault();
  setScoreExpanded(!$("score-panel").classList.contains("expanded"));
};
// Leaving native full screen (Esc) also restores the panel.
document.addEventListener("fullscreenchange",()=>{
  if (!document.fullscreenElement && $("score-panel").classList.contains("expanded")) setScoreExpanded(false);
});
document.addEventListener("keydown",event=>{
  if (event.key==="Escape" && $("score-panel").classList.contains("expanded")) setScoreExpanded(false);
});

// Covers. A song's score is its own, or SheetSage2's (installed by the user) for uploaded
// and audio-only songs; a cover is a new song that follows it.
let afterInstall=null;      // what to do once SheetSage2 has been installed
function showCover(state) {
  if(state.folder&&!$("cover-folder").value) $("cover-folder").value=state.folder;
  $("cover-setup-note").textContent=state.ready?"":state.error?serverText(state.error):"";
}
function askInstall(then) {
  afterInstall=then;
  api("/api/cover").then((response)=>response.json()).then(showCover).catch(()=>{});
  $("cover-install").showModal();
}
$("cover-close").onclick=()=>{ afterInstall=null; $("cover-install").close(); };
$("cover-check").onclick=async()=>{
  const folder=$("cover-folder").value.trim();
  if(!folder) return;
  $("cover-check").disabled=true;
  $("cover-setup-note").textContent=t("cover.setup.checking");
  try {
    const state=await (await api("/api/cover/setup",{folder})).json();
    showCover(state);
    if(state.ready) {
      $("cover-install").close();
      const then=afterInstall;
      afterInstall=null;
      if(then) then();
    }
  } catch(e) { $("cover-setup-note").textContent=serverText(e.message); }
  finally { $("cover-check").disabled=false; }
};
// The score of a library song, transcribed by SheetSage2 if it has none. Resolves to null when
// SheetSage2 still has to be installed: the action runs again after the install.
async function songScore(id, retry) {
  const response=await fetch(`/api/sessions/${id}/score`,{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  const body=await response.json().catch(()=>({}));
  if(response.status===409&&body.install) { error(""); askInstall(retry); return null; }
  if(!response.ok) throw new Error(body.error||t("error.request",{status:response.status}));
  return body;
}
// "Cover" on the current song: show its score, transcribing it first when it has none.
async function showSongScore() {
  if(!active) return;
  const id=active.id;
  $("song-score").disabled=true;
  error(t("cover.transcribing"));
  try {
    const result=await songScore(id,showSongScore);
    if(!result||active?.id!==id) return;
    rawABC=result.abc;
    score.update(result.abc,true,false);
    $("score-panel").open=true;
    $("score-panel").scrollIntoView({behavior:"smooth",block:"start"});
    error(t(result.source==="song"?"cover.own":"cover.ready",{took:result.transcribe_seconds}));
  } catch(e) { error(e.message); }
  finally { showScoreActions(); }
}
$("song-score").onclick=showSongScore;

// The reference slot in Create: drop a library song on it.
function showReference() {
  const slot=$("reference");
  slot.dataset.filled=String(Boolean(reference));
  $("reference-clear").hidden=!reference;
  $("output-choice").hidden=Boolean(reference);
  if(reference) $("reference-name").textContent=reference.title;
  else applyStatic(slot);
  if(!reference) $("reference-note").textContent="";
  showGenerate();
}
async function setReference(song) {
  reference={...song,abc:""};
  showReference();
  $("reference-note").textContent=t("cover.transcribing");
  try {
    const result=await songScore(song.id,()=>setReference(song));
    if(reference?.id!==song.id) return;
    if(!result) { reference=null; showReference(); return; }
    reference.abc=result.abc;
    reference.seconds=result.seconds;
    // The same melody usually carries the same words: bring the song's lyrics along when the
    // form has none yet.
    const lyrics=$("form").elements.lyrics;
    if(!lyrics.value.trim()) {
      const details=await api(`/api/sessions/${song.id}`).then((response)=>response.json()).catch(()=>null);
      if(details?.options?.lyrics) lyrics.value=details.options.lyrics;
    }
    $("reference-note").textContent=t("reference.ready",{seconds:Math.round(result.seconds)});
  } catch(e) {
    // Clear the slot first: clearing it also clears its note, which has to show the error.
    reference=null;
    showReference();
    $("reference-note").textContent=serverText(e.message);
  }
  showGenerate();
}
$("reference-clear").onclick=()=>{ reference=null; showReference(); };
$("reference").addEventListener("dragover",(e)=>{
  if(!e.dataTransfer.types.includes(SONG_TYPE)) return;
  e.preventDefault();
  $("reference").dataset.over="true";
});
$("reference").addEventListener("dragleave",()=>{ delete $("reference").dataset.over; });
$("reference").addEventListener("drop",(e)=>{
  delete $("reference").dataset.over;
  const data=e.dataTransfer.getData(SONG_TYPE);
  if(!data) return;
  e.preventDefault();
  setReference(JSON.parse(data));
});

// Upload a song into the library.
$("upload-song").onclick=()=>$("upload-file").click();
$("upload-file").onchange=async(e)=>{
  const file=e.target.files[0];
  e.target.value="";
  if(!file) return;
  $("upload-song").disabled=true;
  $("history-status").textContent=t("library.uploading",{name:file.name});
  try {
    const response=await fetch("/api/library/upload",{method:"POST",body:file,headers:{
      "Content-Type":file.type||"application/octet-stream","X-Filename":encodeURIComponent(file.name),
      "X-Workspace":encodeURIComponent(workspace||"default")}});
    if(!response.ok) throw new Error((await response.json().catch(()=>({}))).error||t("error.request",{status:response.status}));
    const version=await response.json();
    $("history-status").textContent="";
    loadHistory();
    autoplay=false;
    openVersion(version);
  } catch(err) { $("history-status").textContent=serverText(err.message); }
  finally { $("upload-song").disabled=false; }
};

// Settings: how the models run, where they are read from and where generated audio is
// kept. Saving restarts the service with them; the page reloads once it answers again.
const LAUNCH_SWITCHES=["low_vram","split_vocab","decoder_half"];
let launchPlan=null;
// The cap only applies while the audio models take turns.
const showAudioBudget=()=>{
  $("launch-audio_vram_gib").disabled=!$("launch-low_vram").checked;
};
const launchMode=()=>document.querySelector('input[name="launch-mode"]:checked')?.value;
// On Apple silicon only streamed or staged is chosen; the precision has its own switch.
const launchMlx=()=>launchPlan?.recommended?.runtime==="mlx";
// An empty precision, memory share or cache size keeps the recommendation's. The cache is
// entered in MiB; a byte count divided by a power of two converts back exactly.
const fillLaunch=(choices)=>{
  $("launch-precision").value=choices.precision ?? "";
  $("launch-staged").value=String(Boolean(choices.staged));
  LAUNCH_SWITCHES.forEach((name)=>{ $(`launch-${name}`).checked=Boolean(choices[name]); });
  $("launch-audio_vram_gib").value=choices.audio_vram_gib ?? "";
  $("launch-gpu_memory_utilization").value=choices.gpu_memory_utilization ?? "";
  $("launch-kv_cache_mib").value=choices.kv_cache_memory_bytes ? String(choices.kv_cache_memory_bytes/2**20) : "";
  showAudioBudget();
};
const recommendedChoices=()=>({...launchPlan.recommended,precision:"",gpu_memory_utilization:null,kv_cache_memory_bytes:null});
// The form edits what was saved; the runtime readout above it shows what this launch applied.
const savedChoices=(found)=>{
  const saved=found.saved||{};
  return {...found.recommended,...saved,precision:saved.precision,
    gpu_memory_utilization:saved.gpu_memory_utilization,kv_cache_memory_bytes:saved.kv_cache_memory_bytes};
};
const showLaunchMode=()=>{
  const manual=launchMode()==="manual";
  // The recommendation is shown, greyed, while it is the one in use.
  if (!manual && launchPlan?.recommended) fillLaunch(recommendedChoices());
  $("launch-manual").disabled=!manual;
};
// The GPU the models run on, as the service picks it: the first whose vendor has a plan.
// Windows lists an integrated adapter before the discrete one.
const planningGpu=(gpus=[])=>gpus.find((gpu)=>["nvidia","apple","amd","musa"].includes(gpu.vendor))||gpus[0];
const showLaunch=(found)=>{
  launchPlan=found;
  serviceLog=found.log||null;
  showServiceLog();
  // A failed warmup was shown before its log was known.
  if(lastInfo?.readiness==="failed") showModelReadiness(lastInfo);
  const depth=$("launch-loop-depth");
  depth.value=String(found.loop_depth ?? 2);
  depth.disabled=["cli","env"].includes(found.loop_depth_source);
  $("launch-settings").hidden=false;
  renderRuntime();
  // Depth still applies to runtimes without a hardware recommendation.
  if (!found.recommended) {
    document.querySelectorAll('input[name="launch-mode"]').forEach((input)=>{ input.closest("label").hidden=true; });
    $("launch-manual").hidden=true;
    return;
  }
  const plan=found.recommended;
  const gpu=planningGpu(found.hardware?.gpus);
  $("launch-device").textContent=gpu?.total_bytes ? `${gpu.name} · ${(gpu.total_bytes/2**30).toFixed(1)} GiB` : gpu?.name||"";
  const mlx=launchMlx();
  const parts=[...(mlx?[]:[plan.precision.toUpperCase()]),t(plan.staged?"settings.staged.short":"settings.streamed.short"),
    ...LAUNCH_SWITCHES.filter((name)=>plan[name]).map((name)=>t(`settings.${name}.short`))];
  $("launch-precision").closest("label").hidden=mlx;
  LAUNCH_SWITCHES.forEach((name)=>{ $(`launch-${name}`).closest("label").hidden=mlx; });
  $("launch-audio_vram_gib").closest("label").hidden=mlx;
  $("launch-vllm").hidden=mlx;
  $("launch-recommended").textContent=parts.join(" · ");
  // "Recommended" names the precision it stands for; the empty memory fields show theirs.
  const recommended=$("launch-precision").options[0];
  recommended.dataset.i18nValues=JSON.stringify({value:plan.precision.toUpperCase()});
  recommended.textContent=t("settings.precision.auto",{value:plan.precision.toUpperCase()});
  $("launch-gpu_memory_utilization").placeholder=plan.gpu_memory_utilization ? String(plan.gpu_memory_utilization) : "";
  $("launch-kv_cache_mib").placeholder=plan.kv_cache_memory_bytes ? String(plan.kv_cache_memory_bytes/2**20) : "";
  const saved=["manual","off"].includes(found.mode) ? found.mode : "auto";
  document.querySelector(`input[name="launch-mode"][value="${saved}"]`).checked=true;
  fillLaunch(saved==="manual" ? savedChoices(found) : recommendedChoices());
  showLaunchMode();
};
const launchChoices=()=>{
  if (!launchPlan) return undefined;
  const select=$("launch-loop-depth");
  const depth=select.disabled ? launchPlan.saved?.loop_depth : Number(select.value);
  if (!launchPlan.recommended) return {...launchPlan.saved,mode:launchPlan.mode,loop_depth:depth};
  const chosen=launchMode()||"auto";
  if (chosen!=="manual") return {mode:chosen,loop_depth:depth};
  // Saving replaces the whole launch object. Keep manual settings that
  // have no controls here, including an explicit false for the drafter.
  const manual={mode:"manual",loop_depth:depth,staged:$("launch-staged").value==="true"};
  for(const key of ["with_drafter","compile_audio"]) {
    const value=launchPlan.saved?.[key];
    if(typeof value==="boolean") manual[key]=value;
  }
  if (launchMlx()) return manual;
  const precision=$("launch-precision").value;
  const budget=Number($("launch-audio_vram_gib").value);
  const share=Number($("launch-gpu_memory_utilization").value);
  const cache=Number($("launch-kv_cache_mib").value);
  return {...manual,...(precision ? {precision} : {}),
    ...Object.fromEntries(LAUNCH_SWITCHES.map((name)=>[name,$(`launch-${name}`).checked])),
    ...($("launch-low_vram").checked && budget>0 ? {audio_vram_gib:budget} : {}),
    ...(share>0 ? {gpu_memory_utilization:share} : {}),
    ...(cache>0 ? {kv_cache_memory_bytes:Math.round(cache*2**20)} : {})};
};
document.querySelectorAll('input[name="launch-mode"]').forEach((input)=>{ input.onchange=showLaunchMode; });
$("launch-low_vram").addEventListener("change",showAudioBudget);

// Runtime and hardware: what this launch found, applied and loaded, from /api/launch,
// /api/info, /api/startup and /api/service/config. The choices below it change the next start.
const BACKEND_NAMES={vllm:"vLLM",mlx:"MLX",pytorch:"PyTorch",cpp:"C++",nanovllm:"nano-vLLM",transformers:"Transformers"};
let runtimeStartup=null, runtimeConfig=null, runtimeRequest=null;
const gibText=(bytes)=>(bytes/2**30).toFixed(1);
const secondsText=(seconds)=>`${seconds.toFixed(1)} s`;
// Saved manual choices this start did not use: a flag, an ACEMUSIC_ variable or a missing
// model folder came first. Only the fields the launch reports can be compared.
function appliedChoices(found, config) {
  // Explicit CLI budgets are strings in /api/service/config. The launcher
  // omits them from "applied" because it did not supply those arguments.
  const applied={...found?.applied};
  for(const key of ["gpu_memory_utilization","kv_cache_memory_bytes"]) {
    const value=Number(config?.[key.replaceAll("_","-")]);
    if(Number.isFinite(value) && value>0) applied[key]=value;
  }
  return applied;
}
function overriddenChoices(found, applied) {
  const saved=found?.saved;
  if (saved?.mode!=="manual") return [];
  return ["precision","staged",...LAUNCH_SWITCHES,"audio_vram_gib","gpu_memory_utilization","kv_cache_memory_bytes","compile_audio"]
    .filter((key)=>key in saved && key in applied && saved[key]!==applied[key]);
}
function runtimeFacts() {
  const info=lastInfo||{}, found=launchPlan||{}, startup=runtimeStartup||{};
  const applied=appliedChoices(found,runtimeConfig);
  const rows=[];
  const add=(key,value,state)=>{ if (value!=null && value!=="") rows.push({key,value,state}); };
  if (info.readiness) add("settings.runtime.status",t("model."+info.readiness),info.readiness);
  const gpu=planningGpu(found.hardware?.gpus);
  // The engine samples memory again when it starts; it names the GPU the same way.
  const sampledGpus=startup.hardware?.gpus||[];
  const sampled=sampledGpus.find((item)=>item.name===gpu?.name)||(sampledGpus.length===1||!gpu ? sampledGpus[0] : null);
  const name=gpu?.name||sampled?.name;
  if (name) add("settings.runtime.gpu",[name,gpu?.driver&&t("settings.runtime.driver",{version:gpu.driver}),
    found.hardware?.simulated&&t("settings.runtime.simulated")].filter(Boolean).join(" · "));
  const total=gpu?.total_bytes||sampled?.total_bytes;
  const free=gpu?.free_bytes ?? sampled?.available_bytes;
  const sampledFree=Boolean(total) && Number.isFinite(free);
  if (total) {
    const unified=found.hardware?.unified_memory ?? sampled?.memory_kind==="Unified memory";
    add(unified ? "settings.runtime.unified" : "settings.runtime.vram",
      sampledFree ? t("settings.runtime.free",{total:gibText(total),free:gibText(free)}) : `${gibText(total)} GiB`);
  }
  const lm=info.lm_backend||applied.language_model, audio=info.audio_backend||applied.audio;
  if (lm||audio) add("settings.runtime.backend",t("settings.runtime.backend.value",{
    lm:BACKEND_NAMES[lm]||lm||"—",
    audio:(BACKEND_NAMES[audio]||audio||"—")+(info.audio_device ? ` (${info.audio_device})` : "")}));
  const precision=info.flash_precision||applied.precision?.toUpperCase();
  add("settings.runtime.precision",precision);
  add("settings.loop_depth",found.loop_depth ?? info.loop_depth);
  // The options the service runs with say what this start did, also when nothing was planned.
  const staged=runtimeConfig?.staged!=null ? runtimeConfig.staged==="true" : applied.staged;
  if (staged!=null) add("settings.generation",t(staged ? "settings.staged.short" : "settings.streamed.short"));
  if (LAUNCH_SWITCHES.some((key)=>key in applied)) {
    const on=LAUNCH_SWITCHES.filter((key)=>applied[key]===true).map((key)=>t(`settings.${key}.short`));
    if (applied.audio_vram_gib) on.push(t("settings.runtime.audio_cap",{n:applied.audio_vram_gib}));
    add("settings.runtime.switches",on.length ? on.join(t("list.separator")) : t("settings.runtime.none"));
  }
  const memory=[];
  if (applied.gpu_memory_utilization) memory.push(t("settings.runtime.share",{percent:Math.round(applied.gpu_memory_utilization*100)}));
  if (applied.kv_cache_memory_bytes) memory.push(t("settings.runtime.kv",{n:Math.round(applied.kv_cache_memory_bytes/2**20)}));
  add("settings.runtime.vllm",memory.join(" · "));
  if (found.mode) {
    const chosen=found.mode==="off" ? "off" : found.applied ? found.mode : "unapplied";
    add("settings.runtime.config",[t(`settings.runtime.mode.${chosen}`),found.applied&&found.recommended?.tier].filter(Boolean).join(" · "));
  }
  const took=startup.seconds ?? info.warmup_seconds;
  if (Number.isFinite(took)) add("settings.runtime.startup",secondsText(took));
  const models=startup.models||[];
  if (models.length) add("settings.runtime.load",models.map((model)=>model.status==="failed"
    ? t("settings.runtime.load_failed",{name:model.name,error:serverText(model.error||"")})
    : `${model.name} ${model.status==="loaded"&&Number.isFinite(model.seconds) ? secondsText(model.seconds) : "…"}`).join(" · "),
    models.some((model)=>model.status==="failed") ? "failed" : "");
  const warmup=Object.entries(startup.warmup||{}).filter(([,item])=>item&&typeof item==="object");
  if (warmup.length) {
    const label={lm:"LM",dit:"DiT",decoder:t("settings.runtime.decoder")};
    add("settings.runtime.warmup",warmup.map(([component,item])=>`${label[component]||component} ${item.status==="warmed"&&Number.isFinite(item.seconds) ? secondsText(item.seconds) : "…"}`).join(" · "),
      warmup.some(([,item])=>item.status==="failed") ? "failed" : "");
  }
  const overridden=overriddenChoices(found,applied);
  return {rows,summary:[name,BACKEND_NAMES[lm]||lm,precision].filter(Boolean).join(" · "),sampledFree,overridden};
}
function renderRuntime() {
  const {rows,summary,sampledFree,overridden}=runtimeFacts();
  $("runtime-settings").hidden=!rows.length;
  $("runtime-summary").textContent=summary;
  $("runtime-facts").replaceChildren(...rows.map(({key,value,state})=>{
    const row=document.createElement("div"), term=document.createElement("dt"), detail=document.createElement("dd");
    term.textContent=t(key);
    detail.textContent=value;
    if (state) detail.dataset.state=state;
    row.append(term,detail);
    return row;
  }));
  $("runtime-notes").replaceChildren(...(launchPlan?.notes||[]).map((note)=>{
    const item=document.createElement("li");
    item.textContent=serverText(note);
    return item;
  }));
  $("runtime-overridden").hidden=!overridden.length;
  $("runtime-overridden").textContent=overridden.length ? t("settings.runtime.overridden",{names:overridden.join(", ")}) : "";
  $("runtime-sampled").hidden=!sampledFree;
}
// The launch and its hardware are fixed for a run; readiness and loading change, and are read
// again whenever the readout is shown or asked for.
function refreshRuntime() {
  runtimeRequest??=(async()=>{
    const read=(path)=>api(path).then((response)=>response.json()).catch(()=>null);
    const [info,startup,config]=await Promise.all([read("/api/info"),read("/api/startup"),runtimeConfig ?? read("/api/service/config")]);
    if (startup) runtimeStartup=startup;
    if (config) runtimeConfig=config;
    if (info && mode==="live") showModelReadiness(info);
    renderRuntime();
  })().finally(()=>{ runtimeRequest=null; });
  return runtimeRequest;
}
$("runtime-refresh").onclick=()=>refreshRuntime();
$("runtime-panel").addEventListener("toggle",()=>{
  store("runtime-open",String($("runtime-panel").open));
  if ($("runtime-panel").open) refreshRuntime();
});
if (stored("runtime-open")==="true") $("runtime-panel").open=true;
$("settings-open").onclick=()=>{ $("settings-dialog").showModal(); refreshRuntime(); };
// The desktop client opens the page with ?client=desktop; only there is there a tray.
if (new URLSearchParams(location.search).get("client")==="desktop") {
  api("/api/desktop").then((response)=>response.json()).then((desktop)=>{
    $("close-to-tray").checked=Boolean(desktop.close_to_tray);
    $("desktop-settings").hidden=false;
  }).catch(()=>{});
  // Saved at once: it changes only what closing the window does, not the service.
  $("close-to-tray").onchange=async(event)=>{
    try { await api("/api/desktop",{close_to_tray:event.target.checked}); }
    catch (failure) { event.target.checked=!event.target.checked; $("directories-note").textContent=serverText(failure.message); }
  };
}
$("settings-close").onclick=()=>$("settings-dialog").close();

// Whether a newer ACE Music is published (/api/update, which asks GitHub only when told to).
// In a browser the page asks once per service start and offers the release page. The desktop
// client checks at its own start and installs from a native dialog: there "Check now" opens
// /__desktop/update, which the client intercepts instead of loading.
const DESKTOP_CLIENT=new URLSearchParams(location.search).get("client")==="desktop";
const UPDATE_LATER_MS=24*3600*1000;
function showUpdateStatus(state) {
  $("update-auto").checked=Boolean(state.auto);
  const status=$("update-status");
  if (!state.checked) status.textContent="";
  else if (state.error) status.textContent=t("settings.updates.failed",{error:state.error});
  else if (state.available) status.textContent=t("update.available",{version:state.latest,current:state.current});
  else status.textContent=t("settings.updates.latest",{current:state.current});
}
function offerUpdate(state, asked=false) {
  const notice=$("app-update");
  if (DESKTOP_CLIENT || !state.available) { notice.hidden=true; return; }
  if (!asked && (state.latest===state.skipped || Date.now()-Number(stored("update-later")||0)<UPDATE_LATER_MS)) return;
  $("app-update-text").textContent=t("update.available",{version:state.latest,current:state.current});
  $("app-update-go").href=state.url;
  $("app-update-skip").onclick=async()=>{
    notice.hidden=true;
    await api("/api/update",{skip:state.latest}).catch(()=>{});
  };
  notice.hidden=false;
}
$("app-update-later").onclick=()=>{ store("update-later",String(Date.now())); $("app-update").hidden=true; };
$("app-update-go").addEventListener("click",()=>{ $("app-update").hidden=true; });
api("/api/update").then((response)=>response.json()).then(async(state)=>{
  $("update-settings").hidden=false;
  showUpdateStatus(state);
  if (!DESKTOP_CLIENT && state.auto && !state.checked) {
    state=await (await api("/api/update",{check:true})).json();
    showUpdateStatus(state);
  }
  offerUpdate(state);
}).catch(()=>{ /* a tunnel to another service has no update route */ });
$("update-auto").onchange=async(event)=>{
  try { showUpdateStatus(await (await api("/api/update",{auto:event.target.checked})).json()); }
  catch (failure) { event.target.checked=!event.target.checked; $("update-status").textContent=serverText(failure.message); }
};
$("update-check").onclick=async()=>{
  if (DESKTOP_CLIENT) { location.assign("/__desktop/update"); return; }
  const button=$("update-check");
  button.disabled=true;
  $("update-status").textContent=t("settings.updates.checking");
  try {
    const state=await (await api("/api/update",{check:true})).json();
    showUpdateStatus(state);
    offerUpdate(state,true);
  } catch (failure) {
    $("update-status").textContent=serverText(failure.message);
  } finally { button.disabled=false; }
};
api("/api/settings").then((response)=>response.json()).then((directories)=>{
  $("models-directory").value=directories.models;
  $("audio-directory").value=directories.audio;
  $("directories").hidden=false;
}).catch((failure)=>{
  // The tunnel serves generation and model status. Settings belong to its upstream service.
  if (failure.status===404) {
    const note=$("directories-note");
    note.dataset.i18n="settings.upstream";
    note.textContent=t("settings.upstream");
    $("save-directories").disabled=true;
  }
});
api("/api/launch").then((response)=>response.json()).then(showLaunch).catch(()=>{});
$("save-directories").onclick=async()=>{
  // The service takes any positive share and size; the fields hold them to what vLLM accepts.
  if (launchMode()==="manual" && !$("launch-vllm").hidden) {
    for (const field of [$("launch-gpu_memory_utilization"),$("launch-kv_cache_mib")]) if (!field.reportValidity()) return;
  }
  const launch=launchChoices();
  try {
    await api("/api/settings",{models:$("models-directory").value.trim(),audio:$("audio-directory").value.trim(),launch});
  } catch (failure) {
    $("directories-note").textContent=serverText(failure.message);
    return;
  }
  $("save-directories").disabled=true;
  // Launch choices are read when the service starts: this restart is what applies them.
  $("directories-note").textContent=t(launch ? "settings.launch.saved" : "settings.restarting");
  const wait=setInterval(async()=>{
    const answer=await fetch("/api/settings").catch(()=>null);
    if (answer?.ok && (await answer.json()).models) { clearInterval(wait); window.location.reload(); }
  },1500);
};

// Stopping the service from the page, for people who never open a terminal. The desktop
// client has its own "Stop service and quit" in the tray menu, which also closes the window.
if (new URLSearchParams(location.search).get("client")==="desktop") $("service-settings").hidden=true;
$("stop-service").onclick=async()=>{
  if (!confirm(t("settings.stop.confirm"))) return;
  $("stop-service").disabled=true;
  try {
    await api("/api/shutdown",{});
  } catch (failure) {
    $("stop-service").disabled=false;
    $("directories-note").textContent=serverText(failure.message);
    return;
  }
  $("settings-dialog").close();
  // Nothing on the page works without the service, so this notice stays until a reload.
  $("stopped-dialog").addEventListener("cancel",(event)=>event.preventDefault());
  $("stopped-dialog").showModal();
};

$("sampling-reset").onclick=()=>{ if(samplingDefaults) fillSampling(samplingDefaults); };
