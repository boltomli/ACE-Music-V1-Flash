import {renderTimeline} from "/stage-timeline.js";
import {AudioPlayer, clock, playbackContext, startsPlayback} from "/player.js";
import {TakeAudition} from "/compare.js";
import {RegionPicker, snap, lineAfterEdit, sungLines} from "/editor.js";
import {Passage} from "/passage.js";
import {Score, inspectABC} from "/score.js";
import {Spin} from "/spin.js";
import {SpinView} from "/spin-view.js";
import {confirmed, entered} from "/ask.js";
import {steady} from "/steady.js";
import {applyStatic, language, languageNames, languages, serverText, setLanguage, t, unloaded} from "/i18n.js";
import {savePrompt, setupPrompts} from "/prompts.js";
import {setupProfile} from "/profile.js";
import {Assistants} from "/assistants.js";
import {LocalAi} from "/local-ai.js";
import {Assistant} from "/assistant.js";
import {SongWords} from "/song-words.js";
import {TimedLyrics} from "/timed-lyrics.js";
import {audioRows, changed, modelOptions, wordName} from "/song-options.js";
import {Providers} from "/providers.js";
import {LanguageProviders} from "/language-providers.js";
import {EncoderSetup, missing as encoderMissing} from "/encoder.js";
import {setupReport, showLogs, showProblem} from "/report.js";

const $ = (id) => document.getElementById(id);
const STATES = ["idle","queued","running","pausing","paused","stopped","complete","failed"];
const statusText = (state) => STATES.includes(state) ? t("status."+state) : state;
const versions = new Map();
let active, epoch = 0, mode;
let modelReady = false;
let rawABC = "";
let reference = null;   // Source audio for 1.5, an ABC score for Flash and YuE2.
const sourceClips={voice:null,style:null};   // the songs whose clips sing and colour the new one
let preparingClips = false;   // The clips of the chosen singer and style are being made.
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
  dt.textContent=t(dt.dataset.i18n);
  row.hidden=true;
  row.append(dt,dd);
  $("metadata").append(row);
  return [key,dd];
}));
let currentState="idle", lastInfo, audioView=["paused",0,0];
let launchPlan=null;                // how the service was started, once it is known
// The small window of the desktop client, in place of the minimized main one.
let mini, pets, savedPet;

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

// A request the service refused or a song that failed is a fault: it is shown over the page and can
// be reported. Everything else said here is an answer or advice and stays under Generate.
let fault="";
function error(message,retry) {
  const failed=Boolean(message)&&message===fault;
  fault="";
  if(message && unloaded(message)) serviceLost();      // which takes this back when the service answers
  $("notice").dataset.kind="error";
  $("notice").textContent = message&&!failed ? serverText(message) : "";
  if(failed) problem(serverText(message),retry);
}
// An online model without its key is not a fault to report: the way on is to enter the key.
function problem(message,retry) {
  if(message===serverText("Enter an ACE Music API key first")) { needsKey=true; enterSongKey(); return; }
  showProblem(message,retry);
  if(message===serverText(NO_ROOM)) smallerModels().then((names)=>{
    if(names&&$("problem-text").textContent===message) $("problem-text").textContent+="\n"+t("model.smaller.names",{models:names});
  }).catch(()=>{});
}
const NO_ROOM="There is not enough memory for this model. Close other programs, or choose a smaller model or a shorter length";
/** Up to three models of audio.cpp that take less than the one in use: smaller ones of its family, then those that are recommended for the same work. */
async function smallerModels() {
  const {models}=await (await api("/api/models")).json(), now=models.find(({id})=>id===lastInfo?.audiocpp);
  const {size}=await import("/pictures.js");
  const akin=(one)=>Boolean(one.family)&&one.family===now.family;
  return models.filter((one)=>one.size&&one.size<now?.size*.9&&one.kind===now.kind&&!one.reason&&(akin(one)||one.recommended))
    .sort((a,b)=>akin(b)-akin(a)||b.size-a.size).slice(0,3).map((one)=>`${one.name} (${size(one.size)})`).join(", ");
}
// Progress and results, in the same place but not in the colour of a failure.
function notice(message) { error(message); $("notice").dataset.kind="info"; }
// Browsers offer the AudioWorklet that streams the audio only to https or localhost pages;
// elsewhere the player plays from a buffer, and the page says why.
function secureAudioNotice() { if (!window.AudioWorkletNode) error(t("player.insecure")); }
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
const motion=$("reduce-motion");
motion.checked=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
try {
  const saved=localStorage.getItem("reduce-motion");
  if(saved!==null) motion.checked=saved==="true";
} catch { /* Use the system preference if storage is unavailable. */ }

// Only opt in to instant vertical wheel steps. Leave pinch zoom, horizontal
// gestures, native input controls and scrolling at the boundary to the browser.
function instantWheel(event) {
  if(event.defaultPrevented || !event.cancelable || event.ctrlKey || event.shiftKey ||
     event.deltaX || !event.deltaY || event.target.closest("select,input")) return;
  for(let node=event.target;node;node=node.parentElement) {
    const max=node.scrollHeight-node.clientHeight;
    if(max<=0 || !/^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) continue;
    const scale=event.deltaMode===1?18:event.deltaMode===2?node.clientHeight:1;
    const next=Math.min(max,Math.max(0,node.scrollTop+event.deltaY*scale));
    if(next===node.scrollTop) continue;
    event.preventDefault();
    node.scrollTo({top:next,behavior:"instant"});
    break;
  }
}

function motionPreference() {
  document.documentElement.classList.toggle("reduce-motion",motion.checked);
  if(motion.checked) document.addEventListener("wheel",instantWheel,{passive:false});
  else document.removeEventListener("wheel",instantWheel);
}
motion.onchange=()=>{
  motionPreference();
  try { localStorage.setItem("reduce-motion",String(motion.checked)); } catch { /* session only */ }
};
motionPreference();

// Position reports are frequent. Leave unchanged controls and labels alone.
function setText(element, text) {
  if (element.textContent!==text) element.textContent=text;
}
function setFlag(element, name, value) {
  if (element[name]!==value) element[name]=value;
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
// The score shown was transcribed from the song's audio by SheetSage2.
let scoreTranscribed=false;
// The model wrote this song's score: an uploaded song's score is SheetSage2's, though its
// options carry the default abc=true, and a retake has no model state to start from. A
// generated song whose model wrote no complete bar is transcribed too, and that score is not
// a prefix of the model's own either.
function planOnly(version) {
  const options=version?.options;
  return options?.abc===false && options.music===false && !options.upload;
}
function modelScore() {
  return Boolean(active?.options?.abc&&!active.options.upload&&!scoreTranscribed);
}
// An upload has no latents or music tokens until it is encoded.
const needsEncoding=version=>Boolean(version?.options?.upload&&!version.song?.encoded);
// Songs whose encoder is running, by ID: the user can open another song meanwhile.
const encoding=new Set();
function showScoreActions() {
  const whole=wholeSongModel();
  const recordedWhole=["ace-step-1.5","yue2","ace-step-1.0","audiocpp","acemusic-api"].includes(active?.options?.model);
  // A Flash retake needs a Flash latent even after changing the active service.
  $("retake-panel").hidden=!active||whole||recordedWhole||planOnly(active);
  showSection();
  const nonMusic=["tts","sfx"].includes(active?.options?.audio_kind);
  $("song-score").hidden=nonMusic||planOnly(active)||!coverable();
  $("song-score").title=t(whole?"reference.label":"song.make_cover.title");
  $("score-panel").hidden=nonMusic||planOnly(active)||(whole&&!modelScore());
  $("score-panel").toggleAttribute("data-empty",!active&&!score.source.trim());
  const own=active&&active.status==="complete"&&rawABC&&!score.edited;
  if(scoreTranscribed) $("score-retake").disabled=true;
  $("score-audio").disabled=wholeSongModel()||!modelReady||!(own||(score.edited&&score.source));
  $("song-score").disabled=!active||active.status!=="complete";
  $("song-remix").hidden=$("song-score").hidden||!flashModel();
  $("song-remix").disabled=$("song-score").disabled;
  for(const id of ["song-singer","song-style"]) {
    $(id).hidden=nonMusic||planOnly(active)||!flashModel();
    $(id).disabled=$("song-score").disabled;
  }
  // Any finished song with audio can be separated, uploads included.
  $("song-project").hidden=planOnly(active);
  $("song-studio").hidden=$("song-visuals").hidden=$("song-spin").hidden=nonMusic||planOnly(active);
  if(previewTask==="visuals") visualsTab?.show();
  $("song-project").disabled=$("song-studio").disabled=$("song-visuals").disabled=!active||!["complete","stopped"].includes(active.status);
  $("song-spin").disabled=active?.status!=="complete"||!spinReady();
  showGenerate();
}
// What the edit panel does: one mode at a time, each with only the controls it needs.
const editMode=()=>document.querySelector('#edit-mode input:checked').value;
const editPoint=()=>["continue","insert"].includes(editMode());
// The length slider follows a selected part until it is moved.
let ownLength=false;
let playUntil=0;
const editor=new RegionPicker($("edit-wave"),{
  onSelect({start,end}) {
    // The first steps of a song cannot be replaced; only its continuation from 0 can.
    $("cut").value=(editMode()==="rewrite"?Math.max(start,.08):start).toFixed(2);
    $("retake-until").value=end.toFixed(2);
    showSection();
  },
  onPoint(at) { at=snap(at,compareDuration()); $("cut").value=at.toFixed(2); player.seek(at); showSection(); },
  onSeek(at) { player.seek(at); },
});
function listenEnd() {
  return editPoint()?Math.min(Number($("cut").value)+4,compareDuration()):Number($("retake-until").value);
}
function drawEditor() {
  if(playUntil&&player.position>=playUntil) { playUntil=0; player.pause(); }
  const icon=playUntil&&player.requested?"pause":"play";
  if($("edit-listen").dataset.icon!==icon) {
    $("edit-listen").dataset.icon=icon;
    $("edit-listen").innerHTML=ICON[icon];
    labelGlyph($("edit-listen"),icon==="pause"?"edit.pause":"edit.listen");
  }
  editor.show({peaks:player.peaks,duration:player.frontier>0?player.duration:0,position:player.position});
}
function showSection() {
  // A changed selection plays to its new end, or from its start if it was paused.
  if(playUntil) playUntil=player.requested?listenEnd():0;
  const mode=editMode(), point=editPoint(), region=mode==="rewrite"||mode==="cut";
  const from=Number($("cut").value), until=Number($("retake-until").value)||0, picked=until>from;
  const running=encoding.has(active?.id), finished=active?.status==="complete";
  const able=!wholeSongModel()&&modelReady&&!running, cpp=lastInfo?.audio_backend==="cpp";
  for(const [id,modes] of Object.entries({
    "edit-length":["rewrite","insert"],"edit-lyrics":["rewrite","continue","insert"],"variation":["vary"],"edit-next":["rewrite","insert"],
    "replace-section":["rewrite","insert","cut"],"retake":["continue"],"rerender":["vary"],
    "cut-row":["rewrite","continue","insert","cut"],"until-row":["rewrite","cut"],"duration-row":["continue"],
  })) $(id).hidden=!modes.includes(mode);
  if(mode==="rewrite"&&!picked) $("edit-length").hidden=true;
  // An insertion needs a length; a rewritten part keeps its own unless the options change it.
  if(mode==="insert") $("edit-lyrics").before($("edit-length"));
  else $("edit-next").before($("edit-length"));
  if(cpp) $("variation").hidden=true;
  showNextLine();
  const length=$("retake-length");
  length.max=Math.max(60,Math.ceil(until-from));
  if(!ownLength) length.value=mode==="rewrite"&&picked?Math.round(until-from):8;
  $("edit-length-value").textContent=t("edit.seconds",{n:mode==="rewrite"&&!ownLength&&picked?(until-from).toFixed(1):length.value});
  // The line under the waveform says what to do until something is chosen, then what is chosen.
  const chosen=region?picked:point&&from>0;
  const blocked=!finished&&mode!=="continue"?"edit.unfinished":cpp&&mode!=="continue"&&mode!=="vary"?"edit.cpp":"";
  $("edit-hint").textContent=t(blocked||`edit.hint.${mode}`);
  $("edit-hint").hidden=chosen&&!blocked;
  $("edit-wave").hidden=mode==="vary";
  $("replace-section").textContent=t(`edit.${mode}`);
  $("replace-section").disabled=!able||!finished||cpp||(region?!picked:!from);
  $("retake").disabled=!able||!(player.frontier>0);
  $("rerender").disabled=!able||!finished;
  $("variation-value").textContent=`${$("variation-strength").value}%`;
  $("edit-span").textContent=!chosen?"":region?`${clock(from)}–${clock(until)} · ${t("edit.seconds",{n:(until-from).toFixed(1)})}`:clock(from);
  $("edit-span").hidden=$("edit-listen").hidden=!chosen;
  player.cut=mode==="vary"?0:from;
  player.until=region?until:0;
  player.draw();
  editor.show({mode,start:from,end:region?until:0});
}
document.querySelectorAll("#edit-mode input").forEach((input)=>input.onchange=()=>{
  // A point starts at the playhead; a part that was selected stays selected.
  if(editPoint()&&!Number($("cut").value)) $("cut").value=snap(player.position,player.frontier).toFixed(2);
  ownLength=false;
  showSection();
});
// While the selection plays, the button pauses it; the next press goes on from there.
$("edit-listen").onclick=()=>{
  if(playUntil&&player.requested) { player.pause(); return; }
  if(playUntil&&player.position<playUntil) { player.setPlaying(true).catch((e)=>error(e.message)); return; }
  const from=Number($("cut").value);
  // Before a point, what leads up to it; a part from its start to its end.
  player.seek(editPoint()?Math.max(0,from-4):from);
  playUntil=listenEnd();
  player.setPlaying(true).catch((e)=>error(e.message));
};
function editStatus(message, working=false) {
  $("edit-status").textContent=message?serverText(message):"";
  $("edit-status").classList.toggle("working",working);
}
// Every edit goes through here. An uploaded song is encoded before its first one.
async function editSong(payload,again=true) {
  const version=active;
  editStatus("");
  // After the encoder has been downloaded the edit goes on once, unless another song is open.
  const next=again?()=>{ if(active===version) editSong(payload,false); }:null;
  if(needsEncoding(version)&&!await encodeSong(version,next)) return;
  if(active!==version) return;
  await control("retake",payload,editStatus);
}
// What writes the words of a new song, in the simple form and in the advanced one.
let songWords=null;
// Whether the plan of a preview is shown to be changed, and the seed that came with it.
let planOpen=false, planSeed="";
// Only score-based covers wait for transcription.
function showGenerate() {
  const busy=["queued","running","pausing"].includes(currentState);
  $("plan-preview").disabled=$("plan-again").disabled=busy||!modelReady||Boolean(reference)||wholeSongModel();
  $("export-form").disabled=Boolean(reference);
  $("generate").disabled=busy||!modelReady||preparingClips||Boolean(reference&&!reference.direct&&!reference.abc);
  $("sources").inert=preparingClips;
  // The words of the simple form are written before its song is begun, and Stop ends that too.
  if(songWords?.blocked) $("generate").disabled=true;
  $("stop").disabled=songWords?.writing!=="idea"&&(currentState==="pausing"||(!busy&&currentState!=="paused"));
}
// Set when a cover was clicked: play as soon as the song's first audio is here.
let autoplay=false;
// The song and play state the play bar and the covers show.
let shownPlaying="";
// A song that has finished arrives in pieces; its length is known before the last piece.
let storedLength=0;
function knownLength(seconds) {
  storedLength=Math.max(storedLength,seconds);
  player.length=Math.max(player.length,storedLength);
}
function showAudio(state, position, frontier) {
  audioView=[state,position,frontier];
  const isReady = frontier > 0;
  const length = Math.max(frontier, storedLength);
  if (player.requested && compareAudition.hearing === "source") compareAudition.release();
  const jump = compareAudition.seek(position, length, player.requested && compareAudition.hearing === "take");
  if (jump != null) player.seek(jump);
  syncCompare();
  setFlag($("play"),"disabled",!isReady);
  setFlag($("replay"),"disabled",!isReady);
  setFlag($("back-audio"),"disabled",!isReady);
  setFlag($("seek"),"disabled",!isReady);
  // Replacing the icon under the pointer between press and release would swallow the click.
  const icon = player.requested ? "pause" : "play";
  if ($("play").dataset.icon !== icon) { $("play").dataset.icon = icon; $("play").innerHTML = ICON[icon]; }
  // The cover of the song that is playing shows a pause mark. Library rows built later
  // set their own mark.
  const now=`${active?.id}:${player.requested}`;
  if (now!==shownPlaying) {
    shownPlaying=now;
    document.querySelector(".playbar").dataset.playing=String(player.requested);
    document.querySelectorAll(".cover-play").forEach((button)=>{
      button.dataset.playing=String(button.dataset.session===active?.id && player.requested);
    });
  }
  spin?.heard(state,position,frontier);
  timedLyrics.follow(position,player.requested);
  setText($("audio-state"), isReady ? t("player."+state) : active ? t(planOnly(active)?"sampling.plan":"now.waiting") : "");
  setText($("clock"), clock(position));
  setText($("clock-total"), clock(length));
  // The slider lies over the waveform, so both span the same seconds.
  const span = frontier ? player.duration : 0;
  const played=`${span ? (100*position/span).toFixed(1) : 0}%`;
  if ($("seek").style.getPropertyValue("--played")!==played) $("seek").style.setProperty("--played",played);
  setText($("frontier"), isReady && active?.status!=="complete" ? t("now.playable",{seconds:length.toFixed(1)}) : "");
  if (!seeking) {
    if (Number($("seek").max)!==span) $("seek").max=span;
    if (Number($("seek").value)!==position) $("seek").value=position;
  }
  if (Number($("cut").max)!==length) { $("cut").max=$("retake-until").max=length; showSection(); }
  drawEditor();
  buffering("audio",state);
  if (state==="playing") mark("audio_first_render");
  if (state==="playing" && active) hearing(active.id);
  // Last, because it reads the words above.
  mini?.send();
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
  $("export-abc").disabled=$("export-sheet").disabled=!model.source.trim();
  $("score-retake").disabled=wholeSongModel()||!modelReady||edited||!model.bars||!modelScore();
  showScoreActions();
  showScore(score.wanted?"playing":"paused",score.position,model.limit);
  drawSheet();
  if (model.limit && !edited) mark("abc_playable");
}

let spin;            // set further down, when everything it uses exists
const timedLyrics = new TimedLyrics({api, fail:(e)=>error(e.message), seek:(at)=>player.seek(at),
  save:(text,song)=>saveText(text,song.song?.title||song.id,"lrc","text/plain"),
  setup:new URLSearchParams(location.search).get("client")==="desktop"?()=>location.assign("/__desktop/setup?task=studio"):null});
const player = new AudioPlayer($("waveform"), showAudio);
const compareClip = { node: null, context: null };
function stopCompareClip() {
  try { compareClip.node?.stop(); } catch { /* already stopped */ }
  compareClip.node = null;
}
function playCompareClip(samples) {
  stopCompareClip();
  if (!samples?.length) return;
  compareClip.context ??= playbackContext();
  if (!compareClip.gain) {
    compareClip.gain = compareClip.context.createGain();
    compareClip.gain.connect(compareClip.context.destination);
  }
  // The song player already multiplies the listener level by the service gain.
  compareClip.gain.gain.value = player.volume * player.playbackGain;
  const frames = samples.length / 2;
  const buffer = compareClip.context.createBuffer(2, frames, 48000);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  for (let i = 0; i < frames; i++) { left[i] = samples[2 * i]; right[i] = samples[2 * i + 1]; }
  const node = compareClip.context.createBufferSource();
  node.buffer = buffer;
  node.loop = compareAudition.loop;
  node.connect(compareClip.gain);
  node.start();
  compareClip.node = node;
}
const compareAudition = new TakeAudition({
  fetchPcm: (id, range) => readPcm({id}, epoch, range.start, range.end, "track"),
  output: { play: playCompareClip, stop: stopCompareClip },
});
function compareDuration() { return Math.max(player.frontier, storedLength); }
function syncCompare() {
  const view = compareAudition.view(compareDuration());
  $("compare").hidden = view.hidden;
  if (view.hidden) return;
  $("compare-switch").textContent = t(view.hearing === "source" ? "compare.source" : "compare.this");
  $("compare-loop").setAttribute("aria-pressed", String(compareAudition.loop));
}
const score = new Score($("roll"),showScore,onScore,error);
const scoreWorker = new Worker("/score-worker.js");

// Some mobile browsers report a running AudioContext even when its output is silent.
// Only export an MP3 on request. A blob lets the system player seek without making
// byte-range requests against the service's one-shot download endpoint.
function setupNativePlayback() {
  const panel = $("native-player");
  const audio = $("native-audio");
  const status = $("native-status");
  let request, url;

  function clear() {
    request?.abort();
    request = null;
    status.textContent = "";
    audio.hidden = true;
    if (url) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
      url = null;
    }
  }

  // The native controls require a deliberate tap. Never start both outputs.
  audio.onplay = () => {
    if (url && !audio.paused) {
      autoplay = false;
      player.pause();
    }
  };
  player.beforePlay = () => {
    if (!audio.paused) audio.pause();
  };
  panel.ontoggle = async () => {
    clear();
    if (!panel.open || panel.hidden || !active) return;
    const current = new AbortController();
    request = current;
    status.textContent = t("player.preparing");
    try {
      const response = await fetch(`/api/sessions/${active.id}/mp3`, {signal:current.signal});
      if (!response.ok) throw new Error(t("error.request", {status:response.status}));
      const blob = await response.blob();
      if (current.signal.aborted) return;
      url = URL.createObjectURL(blob);
      audio.src = url;
      audio.hidden = false;
      status.textContent = "";
    } catch (e) {
      if (!current.signal.aborted) status.textContent = e.message;
    }
  };
  return () => {
    panel.open = false;
    clear();
  };
}
const resetNativePlayback = setupNativePlayback();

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
  }).catch(()=>{ serviceLost(); throw new Error(t("error.service_gone")); });
  notePageVersion(response);
  if (!response.ok) {
    const message=(await response.json().catch(()=>({}))).error;
    const error=new Error(message||t("error.request",{status:response.status}));
    error.status=response.status;
    fault=error.message;
    throw error;
  }
  return response;
}

// The service was stopped or is restarting: say so, and pick up again when it answers.
let answered=false, lost=false;     // answered: it has told its state once
async function serviceLost() {
  if(!answered || lost) return;
  lost=true;
  $("model-chip").dataset.state="offline";
  $("model-state").textContent=$("model-chip").querySelector("summary").title=t("model.offline");
  $("model-readiness").textContent=t("error.service_gone");
  while(lost) {
    await new Promise((resolve)=>setTimeout(resolve,2000));
    const info=await fetch("/api/info").then((response)=>response.ok?response.json():null).catch(()=>null);
    if(info) { lost=false; showModelReadiness(info); if($("notice").textContent===t("error.service_gone")) error(""); if(!modelReady) waitForModel(); loadHistory(); assistant.back(); loadLaunch().catch(()=>{}); if($("settings-dialog").open && !$("settings-providers").hidden) showProviders(); }
  }
}
document.addEventListener("visibilitychange",()=>{ if(!document.hidden && answered) fetch("/api/info").catch(serviceLost); });

const THUMB='<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2 10h4v11H2zM8 21h9.2a2 2 0 0 0 1.9-1.4l2.6-7.5a2 2 0 0 0-1.9-2.6H14l.8-4.2a2.3 2.3 0 0 0-2.2-2.7L8 9.2z"/></svg>';
function stored(key) { try { return localStorage.getItem(key); } catch { return null; } }
function store(key, value) { try { localStorage.setItem(key,value); } catch { /* storage may be unavailable */ } }

function setupVolume() {
  const control = $("volume-control");
  const button = $("volume-button");
  const panel = $("volume-panel");
  const slider = $("volume");
  const mute = $("volume-mute");
  // Remember the last audible level, including across reloads while muted.
  const saved = Number(stored("playback-volume"));
  let audible = Number.isInteger(saved) && saved > 0 && saved <= 100 ? saved : 100;

  function apply(level) {
    slider.value = level;
    slider.setAttribute("aria-valuetext", level + "%");
    $("volume-value").textContent = level + "%";
    button.dataset.level = !level ? "off" : level <= 50 ? "low" : "high";
    mute.setAttribute("aria-pressed", String(level === 0));
    player.setVolume(level / 100);
    $("native-audio").muted = level === 0;
    $("native-audio").volume = level / 100;
    score.setVolume(level / 100);
    if (compareClip.gain) compareClip.gain.gain.value = (level / 100) * player.playbackGain;
  }
  function change(level) {
    if (level > 0) {
      audible = level;
      store("playback-volume", String(level));
    }
    store("playback-muted", String(level === 0));
    apply(level);
  }
  apply(stored("playback-muted") === "true" ? 0 : audible);
  slider.oninput = () => change(slider.valueAsNumber);
  mute.onclick = () => change(slider.valueAsNumber ? 0 : audible);

  function expand(open) {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) slider.focus({preventScroll:true});
  }
  button.onclick = () => expand(panel.hidden);
  control.onkeydown = (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.stopPropagation();
      expand(false);
      button.focus({preventScroll:true});
    }
  };
  function dismiss(event) {
    if (!panel.hidden && !control.contains(event.target)) expand(false);
  }
  document.addEventListener("pointerdown", dismiss);
  document.addEventListener("focusin", dismiss);
}
setupVolume();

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
  if (!$("spin").hidden) return;       // it would lie over the player's buttons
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
$("download").addEventListener("click",event=>{
  nudge("star","song");
  // Give the native Save As dialog a title before the first HTTP request.
  const link=event.currentTarget;
  if (DESKTOP_CLIENT && link.href) {
    link.hash=new URLSearchParams({title:active?.song?.title||""}).toString();
  }
});
// The header's own star link counts as the request answered.
document.querySelector(".top .star").onclick=()=>{ nudgeKind="star"; settleNudge(); };
let collections={workspaces:[],playlists:[]};
// `workspace` is what the library shows. After Spin it shows Spin's songs for a while; `home` is
// then the workspace chosen before, where songs made on this page still go.
let home="";
const ownWorkspace=()=>home||workspace;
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
  const chosen=home&&collections.workspaces.find((item)=>item.id===home);
  $("spin-shelf").hidden=!chosen;
  if(chosen) $("spin-shelf-back").textContent=t("library.spin.back",{name:workspaceName(chosen)});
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
      const name=await entered(t("library.name"));
      if(!name) return;
      await changeLibrary(action,{name});
      // Show the new one.
      if(noun==="workspace") { home=""; workspace=collections.workspaces.at(-1).id; store("workspace",workspace); }
      else playlist=collections.playlists.at(-1).id;
      showCollections();
      loadHistory();
    } else if(current && verb==="rename") {
      const name=await entered(t("library.name"),noun==="workspace"?workspaceName(current):current.name);
      if(name) await changeLibrary(action,{id:current.id,name});
    } else if(current && verb==="delete") {
      await changeLibrary(action,{id:current.id});
    }
  } catch(e) { error(e.message); }
});
$("workspace").onchange=()=>{ home=""; workspace=$("workspace").value; store("workspace",workspace); showCollections(); loadHistory(); };
/** Leaving Spin: the songs it wrote are what one looks for now. */
async function showSpinSongs() {
  const id=await spinWorkspace();
  if(id===workspace || !collections.workspaces.some((item)=>item.id===id)) { loadHistory(); return; }
  home=ownWorkspace();
  workspace=id;
  playlist=""; $("history-query").value="";
  showCollections();
  loadHistory();
}
/** Back to the workspace that was chosen, also when a song is made there. */
function leaveSpinSongs() {
  if(!home) return;
  workspace=home; home="";
  showCollections();
  loadHistory();
}
$("spin-shelf-back").onclick=leaveSpinSongs;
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
/** Deleted elsewhere, or the songs folder is another one: nothing of it can be played any more. */
function songGone(id, title) {
  title ||= versions.get(id)?.song?.title || rendered.get(id)?.title || id.slice(0,8);
  versions.delete(id);
  forgetSource(id);
  if(active?.id===id && !spin?.on) { autoplay=false; displayVersion(null); }
  error(t("song.gone",{name:title}));
  loadHistory();
}
let opening=0;      // the last click on a song: an answer to an earlier one comes too late
async function openSong(id, play) {
  const turn=++opening;
  try {
    const version=await (await api(`/api/sessions/${id}`)).json();
    if(turn!==opening) return;
    autoplay=play;
    openVersion(version);
  } catch(e) { if(turn!==opening) return; if(e.status===404) songGone(id); else error(e.message); }
}
async function playSong(id) {
  secureAudioNotice();
  if(active?.id===id) {
    opening++;
    try { await player.toggle(); } catch(e) { error(e.message); }
    return;
  }
  player.initialize().catch((e)=>console.error(e));      // start the audio output inside the click
  await openSong(id,true);
}
// The song before or after the current one, in the order the library shows.
function neighbour(step) {
  if(spin?.on) return step>0||spin.at>0 ? "spin" : undefined;
  const order=[...document.querySelectorAll("#history-list .cover-play")].map((button)=>button.dataset.session);
  return order[order.indexOf(active?.id)+step];
}

// The current song's title, rating, cover and place in the library.
function showSong() {
  const song=active?.song;
  $("song-head").hidden=$("song-place").hidden=$("song-actions").hidden=!song;
  $("no-song").hidden=Boolean(song);
  if(!song) {
    $("song-comment").value="";
    $("song-comment").disabled=true;
    $("bar-cover-play").hidden=true;
    $("bar-like").disabled=$("bar-dislike").disabled=true;
    $("bar-title").textContent="";
    return;
  }
  for(const field of ["title","comment"]) {
    const box=$(`song-${field}`);
    if(document.activeElement!==box) box.value=songText(active,field);
  }
  $("song-comment").disabled=false;
  $("song-cover").src=$("bar-cover").src=song.cover;
  $("bar-cover-play").hidden=false;
  $("bar-like").disabled=$("bar-dislike").disabled=false;
  $("bar-like").setAttribute("aria-pressed",String(song.rating>0));
  $("bar-dislike").setAttribute("aria-pressed",String(song.rating<0));
  $("previous").disabled=!neighbour(-1);
  $("next").disabled=!neighbour(1);
  $("bar-title").textContent=song.title;
  mini?.send();
  spin?.view.show();
  $("song-like").setAttribute("aria-pressed",String(song.rating>0));
  $("song-dislike").setAttribute("aria-pressed",String(song.rating<0));
  $("song-workspace").value=song.workspace;
}
// Changes to one song are sent one after another, so an older reply never replaces a
// newer change.
const songUpdates=new Map();
function updateSong(id, changes) {
  const update=(songUpdates.get(id)??Promise.resolve()).catch(()=>{}).then(async()=>{
    const song=await (await api(`/api/sessions/${id}/song`,changes)).json();
    if(versions.has(id)) versions.get(id).song=song;
    if(active?.id===id) showSong();
    loadHistory();
  });
  songUpdates.set(id,update);
  return update;
}

// The texts of a song the listener edits in place; description and lyrics only for an
// uploaded song. Typed text is kept under its song until the service has saved it, so it
// survives a failed save and never reaches another song.
const SONG_TEXT=["title","comment","caption","lyrics"];
const typedTexts=new Map();
const textKey=(id,field)=>`${id}/${field}`;
const songText=(version,field)=>typedTexts.get(textKey(version.id,field))?.text
  ?? (field==="title"||field==="comment" ? version.song?.[field] : version.options?.[field]?.trim()) ?? "";
async function saveSongText(id, field) {
  const key=textKey(id,field), typed=typedTexts.get(key);
  if(!typed||typed.sending) return;
  typed.sending=true;
  try {
    const value=typed.text.trim();
    await updateSong(id,{[field]:value});
    const options=versions.get(id)?.options;
    if(options&&(field==="caption"||field==="lyrics")) options[field]=value;
    if(typedTexts.get(key)!==typed) return;
    typedTexts.delete(key);
    if(active?.id!==id) return;
    showSong();
    if(field==="lyrics") showLyrics();
    if(field==="comment") {
      $("song-comment-state").textContent=t("song.saved");
      setTimeout(()=>{ if($("song-comment-state").textContent===t("song.saved")) $("song-comment-state").textContent=""; },1500);
    } else if(field!=="title") flash($(`song-${field}`).closest("section").querySelector(".copy"),"song.saved");
  } catch(e) {
    typed.sending=false;
    // Newer text has its own save, and deleting the song drops its text.
    if(typedTexts.get(key)===typed) error(e.message);
  }
}
function dropSongText(id) { for(const field of SONG_TEXT) typedTexts.delete(textKey(id,field)); }
// The current song is about to change. A box that kept the focus would take the next keys
// for the new song, and a page in the background gets no blur event, so save here too.
function leaveSongText() {
  $("song-comment-state").textContent="";
  for(const field of SONG_TEXT) {
    $(`song-${field}`).blur();
    saveSongText(active.id,field);
  }
}
// Text is saved when its box is left; a comment also a moment after typing stops.
let commentTimer=0;
for(const field of SONG_TEXT) {
  const box=$(`song-${field}`);
  box.addEventListener("input",()=>{
    if(!active) return;
    const {id}=active;
    typedTexts.set(textKey(id,field),{text:box.value??box.innerText,sending:false});
    if(field!=="comment") return;
    clearTimeout(commentTimer);
    $("song-comment-state").textContent="";
    commentTimer=setTimeout(()=>saveSongText(id,field),900);
  });
  box.addEventListener("blur",()=>{ if(active) saveSongText(active.id,field); });
}
// Closing or reloading the page does not wait for a reply, so these requests outlive it.
window.addEventListener("pagehide",()=>{
  for(const [key,{text}] of typedTexts) {
    const [id,field]=key.split("/");
    fetch(`/api/sessions/${id}/song`,{method:"POST",keepalive:true,
      headers:{"Content-Type":"application/json"},body:JSON.stringify({[field]:text.trim()})}).catch(()=>{});
  }
});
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
$("previous").onclick=()=>{ if(spin.on) { spin.back(); return; } const id=neighbour(-1); if(id) playSong(id); };
$("next").onclick=()=>{ if(spin.on) { spin.advance(); return; } const id=neighbour(1); if(id) playSong(id); };
$("song-cover-play").onclick=$("bar-cover-play").onclick=()=>player.toggle().catch((e)=>error(e.message));
$("song-title").onkeydown=(event)=>{ if(event.key==="Enter") $("song-title").blur(); };
// The system player opens from the song's menu and closes by its own heading.
$("song-silent").onclick=()=>{ $("native-player").open=true; $("native-player").scrollIntoView({block:"nearest"}); };
$("song-workspace").onchange=()=>updateSong(active.id,{workspace:$("song-workspace").value}).catch((e)=>error(e.message));
// In a desktop webview window.confirm can return without displaying a prompt.
// Only the explicit confirmation button may send a deletion request.
const deleteDialog=$("delete-song-dialog");
const pendingDeletes = new Map();

// Windows can keep the song folder locked until the range response has
// finished. Pausing playback alone doesn't stop the page loading more audio.
async function readPcm(version, token, start, end, mix) {
  const { id } = version;
  if (pendingDeletes.has(id)) await pendingDeletes.get(id);
  if (token !== epoch) return;

  const reads = version.pcmReads ??= new Set();
  const request = api(`/api/sessions/${id}/pcm?start=${start}&end=${end}&mix=${mix}`)
    .then(response => response.arrayBuffer());
  reads.add(request);
  try {
    return new Float32Array(await request);
  } finally {
    reads.delete(request);
  }
}

function askDeleteSong(id, name, fromHistory=false) {
  deleteDialog.dataset.session=id;
  deleteDialog.dataset.source=fromHistory ? "history" : "player";
  $("delete-song-title").textContent=t("song.delete");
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
  if(source==="bulk") { await bulkDelete(); return; }
  // A history row can refer to a song with no loadable session. The service
  // rechecks queue membership when it receives the confirmed ID.
  if(source==="player" && (active?.id!==id || $("delete-song").disabled)) return;
  await deleteSong(id);
};

async function deleteSong(id) {
  if (pendingDeletes.has(id)) return false;
  if(active?.id===id) $("delete-song").disabled=true;
  const pending = removeSong(id);
  pendingDeletes.set(id, pending);
  try {
    return await pending;
  } finally {
    pendingDeletes.delete(id);
  }
}

async function removeSong(id) {
  try {
    error("");
    // Drain only this song's current requests. Later ranges wait for the
    // deletion result and continue on the same player if deletion fails.
    await Promise.allSettled(versions.get(id)?.pcmReads ?? []);
    await changeLibrary("delete_song",{id});
    versions.delete(id);
    dropSongText(id);
    forgetSource(id);
    if(active?.id===id) {
      autoplay=false;
      showSongFull(false);
      displayVersion(null);
    }
    return true;
  } catch(e) {
    if(active?.id===id) changeState(active.status);
    error(e.message);
    return false;
  }
}
// The service has a new cover for a song: show it wherever that song is shown.
async function coverChanged(id) {
  const {song}=await (await api(`/api/sessions/${id}`)).json();
  const version=versions.get(id) || (active?.id===id ? active : null);
  // Only the cover: a title being typed is newer here than in the reply.
  if(version?.song) version.song.cover=song.cover;
  if(active?.id===id) showSong();
  loadHistory();
  return song;
}
let pictures;
$("change-cover").onclick=()=>openPictures(active);
async function openPictures(version,choice) {
  if(!version?.song) return;
  try {
    const {Pictures}=await import("/pictures.js");
    pictures ||= new Pictures({api,
      changed:coverChanged,
      upload:async(id,file)=>{
        const response=await fetch(`/api/sessions/${id}/cover`,{method:"POST",headers:{"Content-Type":file.type},body:file});
        if(!response.ok) throw new Error(t("error.request",{status:response.status}));
        await pictures.moved();
      },
      film:openFilm, settings:openProviders,
      problem:showProblem});
    await pictures.open(version,choice);
  } catch(e) { error(e.message); }
}

// What the library shows: everything, or one kind of result, or those of one model.
let libraryKind="", libraryModel="";
for(const button of $("kind-filter").children) button.onclick=()=>{ libraryKind=button.dataset.kind; libraryModel=""; showKind(); loadHistory(); };
function showKind() { for(const button of $("kind-filter").children) button.setAttribute("aria-pressed",String(button.dataset.kind===libraryKind)); }
showKind();
$("model-filter").onchange=()=>{ libraryModel=$("model-filter").value; loadHistory(); };
function showModelFilter(models) {
  const names=models.map((one)=>[one.name||generationModel(one)?.label||one.key,one.key]).sort((a,b)=>a[0].localeCompare(b[0]));
  $("model-filter").replaceChildren(new Option(t("library.model.all"),""),...names.map(([name,key])=>new Option(name,key)));
  $("model-filter").value=libraryModel;
  $("model-filter").hidden=names.length<2&&!libraryModel;
}
/** Drawn pictures or clips of a video model, those of one request together, or an exported film. */
function mediaRow(item) {
  const image=item.media==="image", drawn=Boolean(item.pictures), clip=drawn&&!image, li=document.createElement("li"), show=()=>showMedia(item);
  li.className="song media";
  li.dataset.media=item.media;
  const thumb=document.createElement("button"), cover=document.createElement(clip?"video":"img"), open=document.createElement("button");
  thumb.type=open.type="button";
  thumb.className="media-thumb"; open.className="song-open";
  cover.className="cover"; cover.loading="lazy"; cover.alt="";
  cover.src=image?item.pictures[0].url:clip?`${item.pictures[0].url}#t=0.1`:item.song.cover;
  if(clip) Object.assign(cover,{muted:true,playsInline:true,preload:"metadata"});
  thumb.setAttribute("aria-label",`${t("library.kind."+item.media)}: ${item.title}`);
  thumb.append(cover);
  if(!image) { const mark=document.createElement("span"); mark.className="play-mark"; mark.innerHTML=ICON.play; thumb.append(mark); }
  const [title,caption,facts,kind]=["song-title","song-caption","song-facts","media-kind"].map((name)=>Object.assign(document.createElement("span"),{className:name}));
  title.textContent=item.title; title.dir="auto";
  caption.textContent=drawn?item.caption:t("visuals.title"); caption.dir="auto";
  kind.textContent=t(clip?"library.kind.clip":"library.kind."+item.media)+(drawn&&item.pictures.length>1?` × ${item.pictures.length}`:"");
  facts.append(kind,...drawn?[Object.assign(document.createElement("span"),{className:"song-source",dir:"ltr",textContent:item.model_name})]:[`${(item.bytes/1e6).toLocaleString(language,{maximumFractionDigits:1})} MB`]);
  open.append(title,caption,facts);
  thumb.onclick=open.onclick=show;
  li.append(thumb,open);
  return li;
}
function showMedia(item) {
  const image=item.media==="image", drawn=Boolean(item.pictures), address=`/api/sessions/${item.song.id}`, name=item.title.replace(/[\\/:*?"<>|]/g," ").trim()||"ACE Music";
  const view=(picture)=>{
    const node=document.createElement(image?"img":"video");
    if(!image) Object.assign(node,{controls:true,autoplay:true,playsInline:true,loop:drawn,onplay:()=>player.pause()}); else node.alt=item.caption||"";
    node.src=drawn?picture.url:`${address}/video?at=${Math.round(item.updated)}`;
    $("media-view").replaceChildren(node);
    $("media-save").href=drawn?picture.url:`${address}/video`;
    $("media-save").download=`${name}.${image?"jpg":drawn?picture.url.split(".").pop():"mp4"}`;
    for(const one of $("media-strip").children) one.setAttribute("aria-pressed",String(one.dataset.name===picture?.name));
  };
  $("media-title").textContent=item.title;
  $("media-caption").textContent=drawn?item.caption:"";
  $("media-strip").replaceChildren(...drawn&&item.pictures.length>1?item.pictures.map((picture,i)=>{
    const button=document.createElement("button"), small=document.createElement(image?"img":"video");
    button.type="button"; button.dataset.name=picture.name; button.setAttribute("aria-label",`${i+1}/${item.pictures.length}`);
    small.src=image?picture.url:`${picture.url}#t=0.1`;
    if(image) small.alt=""; else Object.assign(small,{muted:true,playsInline:true,preload:"metadata"});
    button.append(small); button.onclick=()=>view(picture);
    return button;
  }):[]);
  view(item.pictures?.[0]);
  const song=async()=>{ $("media").close(); return (await api(address)).json(); };
  const then=(work)=>async()=>{ try { work(await song()); } catch(e) { error(e.message); } };
  $("media-song").onclick=then((one)=>openVersion(one));
  $("media-edit").textContent=t(image?"library.media.pictures":"library.media.video");
  $("media-edit").onclick=then((one)=>image?openPictures(one):openFilm(one));
  if(!$("media").open) $("media").showModal();
}
$("media-close").onclick=()=>$("media").close();
$("media").onclick=(event)=>{ if(event.target===$("media")) $("media").close(); };
$("media").onclose=()=>$("media-view").replaceChildren();
$("pictures").addEventListener("close",()=>loadHistory());

let historyTimer, historyRequest=0, historyOffset=0, historyDay, historyMore=false, historyLoading=false;

// Read the song's saved options, never the service's current model. Older
// Flash recordings may omit the model name.
function songSource(options, compact=false) {
  const tag=document.createElement("span");
  tag.className="song-source";
  if(options.upload!=null) {
    tag.dataset.model="upload";
    tag.textContent=t("library.uploaded");
    return tag;
  }
  const model=options.model || "flash";
  const info=generationModel({...options, model});
  tag.dataset.model=model;
  if(options.api_model) tag.dataset.api=options.api_model;
  tag.dir="ltr";
  tag.textContent=compact && info?.brief ? info.brief : info?.label || model;
  const details=[info?.label || model];
  if(model==="ace-step-1.5") {
    if(options.step_lm) details.push(options.step_lm+" LM");
    if(options.step_vae==="official") details.push(t("settings.official")+" VAE");
    if(options.step_vae==="scragvae") details.push("ScragVAE");
  }
  for (const adapter of [options.lora,options.dit_lora]) {
    if (!adapter?.name) continue;
    const label=adapter.name+" × "+adapter.scale;
    tag.dataset.lora="true";
    details.push((adapter===options.lora?"LoRA · ":"DiT LoRA · ")+label);
    if (!compact) tag.textContent+=" · "+label;
  }
  tag.title=details.join(" · ");
  return tag;
}

function showSongSource(options) {
  const source=$("song-source");
  source.replaceChildren();
  if(options) source.append(songSource(options));
  // Uploaded audio and songs made online have an internal placeholder seed, not a generation seed.
  $("seed").textContent=options?.seed!=null && options.upload==null && options.model!=="acemusic-api" ? t("now.seed",{seed:options.seed}) : "";
}

// The library can show speech while a music model is loaded, and vice versa.
function showTaskDetails(options, info) {
  const current=info?.audio_kind||"music";
  const kind=options ? options.audio_kind||"music" : current;
  const music=kind==="music";
  const heading=$("now-title");
  heading.dataset.i18n=music?"now.title":"task."+kind;
  heading.textContent=t(heading.dataset.i18n);
  const label=$("song-caption").closest("section").querySelector("h3");
  label.dataset.i18n=kind==="tts"?"task.text":kind==="sfx"?"task.effect":"meta.caption";
  label.textContent=t(label.dataset.i18n);
  $("song-lyrics").closest("section").hidden=!music;
  for(const id of ["metadata","export-inputs","song-prompt-save"]) $(id).hidden=!music;
  $("reuse-inputs").hidden=kind!==current;
}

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
  const request=++historyRequest, offset=append?historyOffset:0;
  let arrived=false;
  historyLoading=true;
  const params=new URLSearchParams({q:$("history-query").value,offset,workspace,playlist,sort,source:1,media:1,kind:libraryKind,model:libraryModel});
  try {
    const page=await (await api(`/api/sessions?${params}`)).json();
    if(request!==historyRequest) return;
    const list=$("history-list");
    showModelFilter(page.models||[]);
    if(!append) { list.replaceChildren(); resetRendered(); historyDay=undefined; }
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
      if(item.media) { list.append(mediaRow(item)); continue; }
      const li=document.createElement("li"), open=document.createElement("button"), cover=document.createElement("img");
      const play=document.createElement("button"), mark=document.createElement("span");
      const title=document.createElement("span"), caption=document.createElement("span"), facts=document.createElement("span"), rating=document.createElement("span");
      li.className="song";
      li.dataset.rating=item.rating;
      li.dataset.session=item.id;
      const check=document.createElement("input");
      check.type="checkbox";
      check.className="song-check";
      check.setAttribute("aria-label",`${t("library.select")}: ${item.title}`);
      li.prepend(check);
      noteRendered(item);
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
      caption.textContent=(item.caption||"")+([...item.caption||""].length===120?"…":"");     // the list holds the first 120
      facts.className="song-facts";
      facts.append(clock(item.seconds));
      if(item.source) facts.append(songSource(item.source,true));
      if(item.status!=="complete") facts.append(statusText(item.status));
      open.append(title,caption,facts);
      if(item.comment) {
        // The listener's comment, on its own line under the facts.
        const note=document.createElement("span");
        note.className="song-note";
        note.dir="auto";
        note.textContent=item.comment;
        note.title=item.comment;
        open.append(note);
      }
      open.onclick=()=>openSong(item.id,false);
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
      // A finished song can be deleted from its row, without opening it first. The service
      // refuses a song that is still being made, so its row offers no button.
      if(SETTLED.includes(item.status)) {
        const remove=$("delete-song").cloneNode(true);
        remove.removeAttribute("id");
        remove.removeAttribute("data-i18n-attr");
        remove.className="glyph rate row-delete";
        remove.disabled=false;
        remove.title=t("song.delete");
        remove.setAttribute("aria-label",`${remove.title}: ${item.title}`);
        remove.onclick=()=>askDeleteSong(item.id,item.title,true);
        rating.append(remove);
      }
      li.append(rating);
    }
    historyOffset=offset+page.sessions.length;
    historyMore=page.more;
    arrived=true;
    list.querySelectorAll(".day").forEach(showDay);
    syncSelectionUI();
    $("previous").disabled=!neighbour(-1);
    $("next").disabled=!neighbour(1);
    $("history-status").textContent=list.children.length?"":t($("history-query").value||playlist||libraryKind||libraryModel?"history.none":"history.empty");
  } catch(e) {
    if(request===historyRequest) {
      $("history-status").textContent=serverText(e.message);
      // The songs that are shown stay; what follows them may belong to another list now.
      if(!append) historyMore=false;
    }
  }
  if(request===historyRequest) {
    historyLoading=false;
    // Keep loading while the list does not fill its box (folded days, tall windows).
    if(arrived && historyMore && nearEnd()) loadHistory(true);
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
  const label=button.querySelector("span[data-i18n]")||button, original=label.dataset.i18n;
  label.textContent=t(key);
  setTimeout(()=>{ label.textContent=t(original); },1500);
}
// Menus: one is open at a time. A click elsewhere, Escape or a choice closes it; a choice that
// answers in its own place ("Saved") is given the time to be read.
const menus=()=>document.querySelectorAll("details.menu[open]");
document.addEventListener("click",(event)=>{
  const chosen=event.target.closest(".menu-items button:not([data-mode])"), here=event.target.closest("details.menu");
  for(const menu of menus()) if(menu!==here) menu.open=false;
  if(chosen&&here) setTimeout(()=>{ here.open=false; },["song-prompt-save","reuse-inputs"].includes(chosen.id)?1200:0);
});
document.addEventListener("keydown",(event)=>{
  if(event.key!=="Escape") return;
  for(const menu of menus()) { menu.open=false; menu.querySelector("summary").focus(); event.stopPropagation(); }
},true);
for(const menu of document.querySelectorAll("details.menu")) menu.addEventListener("toggle",()=>{
  if(menu.open) menu.querySelector(".menu-items").scrollIntoView({block:"nearest"});
});
document.querySelectorAll("[data-copy]").forEach((button)=>button.onclick=async()=>{
  await navigator.clipboard.writeText($(button.dataset.copy).textContent);
  flash(button,"song.copied");
});
// Keep this song's description and lyrics as a prompt, named after the song.
$("song-prompt-save").onclick=()=>{
  if(active) savePrompt({caption:active.options.caption,lyrics:active.options.lyrics,name:$("song-title").value})
    .then(()=>flash($("song-prompt-save"),"prompts.saved")).catch((e)=>error(e.message));
};
// A portable input file is deliberately separate from session checkpoints and
// local references. Import fills Create; it never starts a model or submits a job.
const INPUT_FILE_FORMAT="acemusic-generation-inputs";
function directInputs(source) {
  return source && typeof source==="object" && !Array.isArray(source) &&
    (!source.model||source.model==="flash") && !source.upload && !source.score && !source.reference_id && !source.voice && !source.style;
}
function showInputExport(version) {
  const button=$("export-inputs");
  const unsupported=version&&!directInputs(version.options);
  button.disabled=!version||unsupported||(planOnly(version)&&!version.plan);
  button.title=unsupported?t("inputs.direct_only"):"";
}
function portableInputs(source) {
  if(!directInputs(source)) throw new Error(t("inputs.direct_only"));
  const invalid=()=>{ throw new Error(t("inputs.invalid")); };
  const out={};
  for(const key of ["caption","lyrics","keyscale","timesignature","sampler"]) {
    if(!Object.hasOwn(source,key)) continue;
    const value=source[key];
    if(value!==null&&typeof value!=="string") invalid();
    out[key]=value;
  }
  if(typeof out.caption!=="string"||!out.caption.trim()||
     typeof out.lyrics!=="string"||[...out.caption,...out.lyrics].length>4096) invalid();
  for(const key of ["timesignature","keyscale"]) {
    if(out[key] && /[\r\n]|<\/?think>|<\|[^|]*\|>/.test(out[key])) invalid();
  }
  if(Object.hasOwn(source,"language")) {
    if(typeof source.language!=="string"||!/^[a-z]{2,3}$/i.test(source.language)) invalid();
    out.language=source.language.toLowerCase();
  }
  if(Object.hasOwn(source,"plan_caption")) {
    if(typeof source.plan_caption!=="string") invalid();
    const caption=source.plan_caption.trim().replace(/\s+/g," ");
    if(!caption||[...caption].length>2048||/^(n\/a|none|null)$/i.test(caption)||
       /<\/?think>|<\|[^|]*\|>/.test(caption)) invalid();
    out.plan_caption=caption;
  }
  if(Object.hasOwn(source,"plan_caption_prompt")) {
    if(typeof source.plan_caption_prompt!=="boolean"||(source.plan_caption_prompt&&!out.plan_caption)) invalid();
    out.plan_caption_prompt=source.plan_caption_prompt;
  }
  for(const key of ["abc","music","streaming"]) {
    if(!Object.hasOwn(source,key)||typeof source[key]!=="boolean") invalid();
    out[key]=source[key];
  }
  if(!out.abc&&!out.music) invalid();
  const ranges={seed:[0,Number.MAX_SAFE_INTEGER],concurrency:[1,4],duration:[.08,600],
    max_duration:[.08,600],bpm:[.08,300],steps:[1,100],cfg_scale:[1,20],hissyfilter:[0,1],
    redo:[12,32],score_batch:[4,8]};
  for(const [key,[min,max]] of Object.entries(ranges)) {
    if(!Object.hasOwn(source,key)) continue;
    const value=source[key];
    if(value===null&&["duration","max_duration","bpm"].includes(key)) { out[key]=null; continue; }
    if(!Number.isFinite(value)||value<min||value>max||
       (["seed","concurrency","steps","redo","score_batch"].includes(key)&&!Number.isInteger(value))) invalid();
    out[key]=value;
  }
  if(out.plan_caption_prompt) {
    // The model's prompt limit includes both headings. Trim lyric lines as the service does.
    const lyrics=out.lyrics.split(/\r?\n/).map(line=>line.trim()).join("\n");
    const prompt="# Caption\n"+out.plan_caption+"\n\n# Lyric\n"+lyrics+"\n";
    if([...prompt].length>4096) invalid();
  }
  if(!Number.isSafeInteger(out.seed)||
     (out.redo!==undefined&&![12,16,32].includes(out.redo))||
     (out.score_batch!==undefined&&![4,8].includes(out.score_batch))||
     (out.sampler!==undefined&&!["midpoint","ab3","euler","euler50","euler16"].includes(out.sampler))) invalid();
  if(Object.hasOwn(source,"sampling")) {
    const ranges={temperature:[.05,2],top_k:[1,1000],top_p:[.01,1],penalty:[1,2],window:[0,100]};
    out.sampling={};
    for(const stage of ["plan","abc","music"]) {
      const given=source.sampling?.[stage];
      if(!given||typeof given!=="object"||Array.isArray(given)) invalid();
      out.sampling[stage]={};
      for(const [key,[min,max]] of Object.entries(ranges)) {
        const value=given[key];
        if(!Number.isFinite(value)||value<min||value>max||
           (["top_k","window"].includes(key)&&!Number.isInteger(value))) invalid();
        out.sampling[stage][key]=value;
      }
    }
  }
  return out;
}
// Only portable identity goes in JSON. Never load an adapter from an imported path.
function adapterIdentity(adapter) {
  if(adapter==null) return null;
  const {name,scale,sha256}=adapter;
  if(typeof name!=="string"||!name.trim()||/[\\/\x00-\x1f]/.test(name)||
     typeof sha256!=="string"||!/^[a-f0-9]{64}$/i.test(sha256)||
     !Number.isFinite(scale)||scale<=0||scale>2) throw new Error(t("inputs.invalid"));
  return {name,scale,sha256:sha256.toLowerCase()};
}
function generationInputFile(source) {
  const runtime={model:"flash",lora:adapterIdentity(source?.lora)};
  if(source?.dit_lora) runtime.dit_lora=adapterIdentity(source.dit_lora);
  if(["4-bit","8-bit","BF16","FP8","MXFP8"].includes(source?.flash_precision)) runtime.flash_precision=source.flash_precision;
  if([1,2,3].includes(source?.loop_depth)) runtime.loop_depth=source.loop_depth;
  if(typeof source?.fixed_window==="boolean") runtime.fixed_window=source.fixed_window;
  return {format:INPUT_FILE_FORMAT,version:1,options:portableInputs(source),runtime};
}
function readGenerationInputFile(text,currentLora=null,currentDitLora=null) {
  let file;
  try { file=JSON.parse(text); } catch { throw new Error(t("inputs.invalid")); }
  if(file?.format!==INPUT_FILE_FORMAT||file.version!==1||file.runtime?.model!=="flash") throw new Error(t("inputs.invalid"));
  const options=portableInputs(file.options);
  for(const [saved,current] of [[file.runtime.lora,currentLora],[file.runtime.dit_lora,currentDitLora]]) {
    const adapter=adapterIdentity(saved);
    if(adapter?.sha256!==current?.sha256||adapter?.scale!==current?.scale) {
      throw new Error(adapter?t("inputs.lora",adapter):t("inputs.remove_lora"));
    }
  }
  return options;
}
function applyGenerationInputs(options) {
  const form=$("form");
  // A file from before Plan editing must clear any overrides left in the form.
  for(const name of ["plan_caption","language","bpm","keyscale","timesignature","duration","max_duration"]) {
    form.elements[name].value="";
  }
  form.elements.plan_caption_prompt.checked=false;
  if(form.elements.hissyfilter) form.elements.hissyfilter.checked=false;
  if(form.elements.think) form.elements.think.checked=true;
  for(const [key,value] of Object.entries(options)) {
    const field=$("form").elements.namedItem(key);
    if(!field) continue;
    if(["ace-step-1.5","ace-step-1.0","acemusic-api"].includes(options.model) && ["sampler","steps","cfg_scale"].includes(key)) continue;
    // A cover always needs a score, even when reusing a direct generation.
    if(key==="yue2_cot" && value==="off" && $("yue2-direct").disabled) continue;
    if(field.type==="checkbox") field.checked=Boolean(value);
    else if(key==="sampler" && ["euler","euler50"].includes(value)) field.value="euler16";
    else field.value=value??"";
  }
  if(options.sampling && (!options.model||options.model==="flash")) fillSampling(options.sampling);
  planOpen=Boolean(options.plan_caption);
  $("form").elements.output.value=wholeSongModel()||!options.abc?"audio":options.music?"both":"score";
  chooseClips(options);
  showOutput();
  songWords?.filled();
}
$("reuse-inputs").onclick=()=>{
  if(!active) return;
  if(planOnly(active) && !wholeSongModel()) {
    reference=null;
    showReference();
  }
  applyGenerationInputs(versionInputs(active));
  flash($("reuse-inputs"),"history.reused");
};

// A saved preview contains no audio. Reuse it as an editable request for a song.
function versionInputs(version) {
  const {options,plan}=version;
  if(!planOnly(version)||!plan) return options;
  return {...options,...planFields(plan),music:true};
}

function planFields(plan) {
  const language=typeof plan.language==="string"?plan.language.split(",")[0].trim().toLowerCase():"";
  const fields={};
  if(/^[a-z]{2,3}$/.test(language)) fields.language=language;
  if(plan.caption) fields.plan_caption=plan.caption;
  for(const key of ["bpm","duration","keyscale","timesignature"]) {
    if(plan[key]!=null) fields[key]=plan[key];
  }
  return fields;
}

function saveGenerationInputs(options,title) {
  const data=generationInputFile(options);
  const json=JSON.stringify(data,null,2)+"\n";
  const file=new Blob([json],{type:"application/json"});
  // A blob URL belongs to this WebView. A compatible desktop shell saves the
  // JSON directly, without an HTTP request or native IPC access for the page.
  if (DESKTOP_CLIENT && new URLSearchParams(location.search).get("save_inputs")==="1") {
    if (file.size>65536) throw new Error(t("inputs.invalid"));
    const fragment=new URLSearchParams({title:Array.from(title).slice(0,60).join(""),json});
    location.assign("/__desktop/inputs#"+fragment);
    return;
  }
  const url=URL.createObjectURL(file);
  const link=document.createElement("a");
  link.href=url;
  link.download=title.replace(/[\\/:*?"<>|]/g,"_")+".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

$("export-inputs").onclick=()=>{
  if(!active) return;
  try { saveGenerationInputs(versionInputs(active),active.song.title||active.id); }
  catch(e) { error(e.message); }
};

// Save a small text file. A compatible desktop shell receives it in the fragment of an
// intercepted navigation and asks where to save it; browsers download a blob.
function saveText(text,title,format,type) {
  if (DESKTOP_CLIENT && new URLSearchParams(location.search).get("save_score")==="1") {
    if (text.length>1_000_000) throw new Error(t("score.too_large"));
    const fragment=new URLSearchParams({title:Array.from(title).slice(0,60).join(""),format,text});
    location.assign("/__desktop/score#"+fragment);
    return;
  }
  const url=URL.createObjectURL(new Blob([text],{type}));
  const link=document.createElement("a");
  link.href=url;
  link.download=title.replace(/[\\/:*?"<>|]/g,"_")+"."+format;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

const scoreTitle=()=>$("song-title").value.trim()||active?.song?.title||"score";

$("export-abc").onclick=()=>{
  if(!score.source.trim()) return;
  try { saveText(score.source.endsWith("\n")?score.source:score.source+"\n",scoreTitle(),"abc","text/vnd.abc"); }
  catch(e) { error(e.message); }
};

// The staff is drawn again off screen at a fixed width, without the playback cursor.
$("export-sheet").onclick=()=>{
  if(!score.source.trim()) return;
  const holder=document.createElement("div");
  holder.style.cssText="position:absolute;left:-10000px;top:0;width:800px";
  document.body.append(holder);
  try {
    ABCJS.renderAbc(holder,score.source,{staffwidth:740});
    const svg=holder.querySelector("svg");
    if(!svg) throw new Error(t("score.unparsed"));
    svg.setAttribute("xmlns","http://www.w3.org/2000/svg");
    svg.style.background="#fff";
    const text='<?xml version="1.0" encoding="UTF-8"?>\n'+new XMLSerializer().serializeToString(svg)+"\n";
    saveText(text,scoreTitle(),"svg","image/svg+xml");
  } catch(e) { error(e.message); }
  finally { holder.remove(); }
};

// Exporting a draft fixes a random seed once, so generating here and importing
// elsewhere use the same value. A failed export leaves the form untouched.
$("export-form").onclick=()=>{
  const form=$("form");
  if(songWords.simple) songWords.choose("advanced");
  if(reference||wholeSongModel()||!formReady()) return;
  try {
    const options=formRequest(form);
    for(const [name,value] of Object.entries(options)) {
      if(!value && typeof value==="string" && name!=="lyrics") delete options[name];
      else if(name.startsWith("sampling.")) {
        const [,stage,key]=name.split(".");
        options.sampling??={};
        options.sampling[stage]??={};
        options.sampling[stage][key]=Number(value);
        delete options[name];
      } else if(form.elements.namedItem(name)?.type==="number"||name==="redo"||name==="score_batch") {
        options[name]=Number(value);
      }
    }
    if(options.seed==null||options.seed<0) options.seed=crypto.getRandomValues(new Uint32Array(1))[0];
    saveGenerationInputs({...options,lora:lastInfo?.lora,dit_lora:lastInfo?.dit_lora,flash_precision:lastInfo?.flash_precision,
      loop_depth:lastInfo?.loop_depth,fixed_window:lastInfo?.fixed_window},"acemusic");
    form.elements.seed.value=options.seed;
    error("");
  } catch(e) { error(e.message); }
};
async function importGenerationInputs(file) {
  try {
    if(file.size>65536) throw new Error(t("inputs.invalid"));
    const options=readGenerationInputFile(await file.text().catch(()=>""),lastInfo?.lora,lastInfo?.dit_lora);
    if(wholeSongModel()) throw new Error(t("inputs.direct_only"));
    reference=null;
    showReference();
    // Missing optional values in old files use the initial controls, never stale settings.
    $("form").reset();
    if(samplingDefaults&&!options.sampling) fillSampling(samplingDefaults);
    applyGenerationInputs(options);
    notice(t("inputs.imported"));
  } catch(e) { error(e.message); }
}
$("import-inputs").onclick=()=>$("inputs-file").click();
$("inputs-file").onchange=(event)=>{
  const file=event.target.files[0];
  event.target.value="";
  if(file) importGenerationInputs(file);
};
// A file dropped on the page is imported as if chosen with the button, instead of
// the browser opening it. A drop target that takes files of its own calls
// preventDefault first and keeps the drop. A library song dragged by its cover
// can carry the image as a file, so its drag is left alone.
window.addEventListener("dragover",(e)=>{
  const {types}=e.dataTransfer;
  if(!types.includes("Files")||types.includes(SONG_TYPE)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect="copy";
});
window.addEventListener("drop",(e)=>{
  const {types}=e.dataTransfer;
  if(e.defaultPrevented||!types.includes("Files")||types.includes(SONG_TYPE)) return;
  e.preventDefault();
  const file=e.dataTransfer.files[0];
  if(file) importGenerationInputs(file);
});

function changeState(state) {
  currentState=state;
  $("status").dataset.state=state;
  $("status").textContent=statusText(state);
  const busy=["queued","running","pausing"].includes(state);
  showGenerate();
  $("delete-song").disabled=!active||busy;
  $("song-silent").hidden = $("native-player").hidden = !active || $("download-box").hidden ||
    !["complete","stopped"].includes(state) || !(player.frontier > 0 || active.samples > 0);
  $("initialize-model").disabled=busy||!modelReady;
  $("weight-bits").disabled=busy||!modelReady;
  $("pause").disabled=!modelReady||(state!=="paused"&&state!=="running");
  // Pause and Stop are icon buttons: the symbol and the spoken name follow the state.
  const pauseName=t(state==="paused"?"compose.resume":"compose.pause");
  $("pause").dataset.icon=state==="paused"?"play":"pause";
  $("pause").title=pauseName; $("pause").setAttribute("aria-label",pauseName);
  if(active) active.status=state;
  showGenerationProgress();
  showScoreActions();
}

// Each percentage belongs to the displayed stage, never to the whole job.
function showGenerationProgress() {
  mini?.send();
  const progress=active?.progress;
  const row=$("generation-progress");
  row.hidden=!progress || !["running","pausing","paused"].includes(currentState);
  if(row.hidden) return;

  const {stage,current,total}=progress;
  const known=Number.isFinite(total) && total>0;
  const bar=$("progress-bar");
  $("progress-label").textContent=stage==="dit" ? "DiT" :
    t(stage==="first_window" ? "progress.first" : known ? "progress.music" : "progress.tokens");
  $("progress-count").textContent=known ? `${current} / ${total}` : String(current);
  $("progress-percent").hidden=!known;
  if(known) {
    bar.max=total;
    bar.value=current;
    $("progress-percent").textContent=Math.min(100,Math.floor(100*current/total))+"%";
  } else {
    // Automatic YuE2 stops on EOS. A maximum duration is only a safety cap.
    bar.removeAttribute("value");
    $("progress-percent").textContent="";
  }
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
    if(cell.parentElement) cell.parentElement.hidden=next==="—";
  }
  // The language model may rewrite the description; show what the song was made from.
  if(metadata.caption) $("song-caption").textContent=metadata.caption;
}
/** Quarter notes per minute of a score's tempo line; undefined without one. */
function scoreTempo(abc) {
  const tempo=abc.match(/^Q:\s*(?:(\d+)\/(\d+)\s*=\s*)?(\d+(?:\.\d+)?)\s*$/m);
  const bpm=tempo ? Number(tempo[3])*(tempo[1] ? 4*tempo[1]/tempo[2] : 1) : 0;
  return Number.isFinite(bpm) && bpm>0 ? Number(bpm.toFixed(1)) : undefined;
}
/** The one tempo a description names, such as "120 BPM" or "BPM: 90-100"; 0 without one. */
function describedTempo(text) {
  const number="(\\d{2,3}(?:\\.\\d+)?)(?:\\s*(?:-|–|—|~|～|to|and|至|到)\\s*(\\d{2,3}(?:\\.\\d+)?))?(?![\\d.]*\\d)";
  const found=[...text.matchAll(new RegExp(`(?:^|[^\\d.])${number}\\s*-?\\s*bpm|bpm\\s*[:：=]?\\s*${number}`,"gi"))]
    .map(([,low=0,high=low,after=0,until=after])=>(Number(low||after)+Number(high||until))/2);
  const [bpm]=found;
  return bpm>=30&&bpm<=300&&found.every((other)=>other===bpm)?bpm:0;
}
/** The tempo asked for a cover: the field's, else the description's. The speed that is set by hand comes first. */
function coverTempo(cover=reference,simple=songWords?.simple) {
  if(!flashModel()||!scoreTempo(cover?.abc||"")||Number($("reference-speed").value)!==100) return 0;
  const field=Number(shownField("bpm",simple));
  if(field) return field>=30&&field<=300?field:0;
  return describedTempo(simple?$("idea").value:$("form").elements.caption.value);
}
/** How many times faster the melody plays at another tempo, as retime() in transpose.py: the pace
 * nearest to its own, of the tempo, half and double of it. */
function coverPace(bpm,own) {
  return [1,.5,2].map((pace)=>bpm*pace/own).reduce((best,pace)=>Math.abs(Math.log(pace))<Math.abs(Math.log(best))?pace:best);
}
// Uploads have no generated plan. Use the saved ABC and audio length both
// after transcription and on replay, without turning them into model inputs.
function showUploadMetadata(version, abc, seconds) {
  if (!version.options?.upload || active!==version) return;
  if (Number.isFinite(seconds) && seconds>0) version.uploadSeconds=seconds;
  const values={duration:version.uploadSeconds};
  for (const line of abc.split(/\r?\n/)) {
    const field=line.split("%",1)[0].trim();
    if (!field) continue;
    if (!/^[A-Za-z]:/.test(field)) break;
    const meter=field.match(/^M:\s*([1-9]\d*\/[1-9]\d*)$/);
    if (meter) values.timesignature=meter[1];
    const bpm=scoreTempo(field);
    if (bpm) values.bpm=bpm;
    if (field.startsWith("K:")) {
      const key=field.match(/^K:\s*([A-G])([#b]?)\s*(m|min|minor|maj|major)?$/);
      if (key) {
        const mode=["m","min","minor"].includes(key[3])?"minor":"major";
        values.keyscale=key[1]+key[2].replace("b","♭")+" "+mode;
      }
      break;
    }
  }
  for (const key of metadataCells.keys()) {
    const given=version.options[key] ?? version.plan?.[key];
    if (given!=null && given!=="") values[key]=given;
  }
  setMetadata(values);
}
function showLyrics() {
  // An uploaded song's description and lyrics are written by the user, in place.
  const editable=Boolean(active?.options?.upload);
  for(const [id,key] of [["song-caption","song.caption.placeholder"],["song-lyrics","song.lyrics.placeholder"]]) {
    $(id).contentEditable=editable?"plaintext-only":"false";
    $(id).dataset.editable=String(editable);
    $(id).dataset.placeholder=editable?t(key):"";
  }
  if(editable) $("song-caption").textContent=songText(active,"caption");
  timedLyrics.show(active,active ? songText(active,"lyrics") : "",editable||!active?"":t("now.no_lyrics"));
}

// The states a song stays in until someone acts on it.
const SETTLED=["complete","paused","stopped","failed"];

// Audio permissions may be delayed or denied. Keep receiving the song either way.
function startPlayback(token) {
  autoplay=false;
  player.setPlaying(true).catch((e)=>{
    if (token===epoch) error(e.message);
  });
}

// While catching up, the page follows the server's current status. Old status
// events still finish the audio stream, but must not change the controls.
async function consume(event, version, token, replay=false) {
  if (event.event==="status") {
    if(!replay) {
      version.status=event.status;
      changeState(event.status);
    }
    // A song that ended or paused before its first window was complete plays what it has.
    if (autoplay&&event.status!=="running"&&player.frontier>0) startPlayback(token);
    if (event.status==="complete"||event.status==="stopped") {
      if(version.options?.upload) showUploadMetadata(version,rawABC,event.samples/48000);
      player.finish();
      showLyrics();
      // The finished song gets its final cover, drawn from its audio.
      api(`/api/sessions/${version.id}`).then((response)=>response.json()).then((saved)=>{
        version.song=saved.song;
        if(active===version) showSong();
      }).catch(()=>{});
    }
    drawTimeline();
  }
  if (event.event==="metadata"||event.event==="metadata_preview") setMetadata(event.metadata);
  if (event.event==="metadata") {
    version.plan=event.metadata;
    // A song being made is drawn at its planned length and fills up from the left.
    const planned=Number(event.metadata?.duration_seconds);
    if(planned>0&&!["complete","stopped"].includes(version.status)) player.length=Math.max(player.length,planned);
    if(planOnly(version)) {
      showInputExport(version);
      $("reuse-inputs").disabled=false;
    }
    const preview=version.planPreview;
    delete version.planPreview;
    // A history replay or a late response must never overwrite edits made while waiting.
    if(!replay && preview && preview.epoch===token && !reference && !wholeSongModel() &&
       preview.form===JSON.stringify([...new FormData($("form"))])) {
      const fields=$("form").elements;
      for(const [key,value] of Object.entries(planFields(event.metadata))) fields[key].value=value;
      fields.seed.value=planSeed=String(version.options.seed);
      planOpen=true;
      showOptions();
      $("plan").scrollIntoView({block:"nearest"});
    }
  }
  if (event.event==="abc") {
    // A score that is being written now comes into view by itself.
    if(submitted && !scoreShown) {
      scoreShown=true;
      $("score-panel").open=true;
      $("score-panel").scrollIntoView({behavior:motion.checked?"instant":"smooth",block:"start"});
    }
    rawABC=event.text.replace(/<\/?a?b?c?$/,"");
    if(version.options?.upload) showUploadMetadata(version,rawABC);
    requestScore(rawABC,false,token);
  }
  if (event.event==="abc_final") {
    rawABC=event.text;
    if(version.options?.upload) showUploadMetadata(version,rawABC);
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
    if (event.stage==="abc" && event.reason==="transcribed") scoreTranscribed=true;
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
  if (event.event==="error") {
    // An old song that failed is opened quietly; one that fails now is news.
    if(!replay&&submitted) fault=event.message;
    error(event.message,()=>$("generate").click());
  }
  if (event.event==="warning") trace(serverText(event.message));
  if (event.event==="fork") {
    compareAudition.note(event);
    syncCompare();
    trace(event.seconds===undefined?t("trace.retake.bar",{seed:event.seed}):event.until!==undefined?t("trace.retake.section",{seconds:event.seconds.toFixed(2),until:event.until.toFixed(2),length:event.length.toFixed(2),seed:event.seed}):t("trace.retake.seconds",{seconds:event.seconds.toFixed(2),seed:event.seed}));
    if (event.seconds!==undefined) {
      player.seek(event.seconds);
      $("cut").value=event.seconds.toFixed(2);
      player.cut=event.seconds;
      // The new part stays selected, to try it once more.
      if (event.length) $("retake-until").value=(event.seconds+event.length).toFixed(2);
      showSection();
      showAudio(player.state,player.position,player.frontier);
    }
  }
  if (event.event==="audio") {
    if (event.retained) knownLength(event.end/48000);
    for(let start=Math.max(event.start,Math.round(player.frontier*48000));start<event.end;start+=480000) {
      const end=Math.min(start+480000,event.end);
      const values = await readPcm(version, token, start, end, version.mix);
      if (token!==epoch) return;
      player.append(start,end,values);
      showAudio(player.state,player.position,player.frontier);
      if(autoplay && startsPlayback(event,windowDecoded,end===event.end,version.options.model)) {
        startPlayback(token);
      }
    }
    if (!event.retained) mark("audio_playable");
  }
}

async function watch(version, token, cursor=0, replay=false) {
  try {
    while(token===epoch) {
      const data=await (await api(`/api/sessions/${version.id}/events?since=${cursor}&progress=1`)).json();
      if(token!==epoch) return;
      // A different client can resume the song while we download its history.
      if(replay && version.status!==data.status) changeState(data.status);
      // All audio of a saved song is listed here before its first piece is downloaded.
      if(["complete","stopped"].includes(data.status)) {
        for(const event of data.events) if(event.event==="audio") knownLength(event.end/48000);
      }
      for(const event of data.events) {
        await consume(event,version,token,replay);
        if(token!==epoch) return;
        cursor=event.seq;
        version.cursor=cursor;
      }
      // A snapshot is independent of the event cursor and cannot be replayed.
      version.progress=data.progress;
      showGenerationProgress();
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
      if(e.status===404) {
        spin?.lost(version.id);
        songGone(version.id,version.song?.title);
        return;
      }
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
  version.mix=["complete","stopped"].includes(version.status) ? "track" : "preview";
  displayVersion(version,fresh);
  watch(version,epoch,0,SETTLED.includes(version.status));
}

// Opening a song and clearing a deleted song both retire the old player and event stream.
function displayVersion(version, fresh=false) {
  if(active && active.id!==version?.id) leaveSongText();
  ++epoch;
  active=version;
  spin?.shown(version?.id);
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
  $("download-box").hidden=!version||planOnly(version);
  assistant.moved();
  showSongSource(version?.options);
  showTaskDetails(version?.options,lastInfo);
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
  $("retake-until").value="";
  ownLength=ownNext=false; playUntil=0;
  editStatus("");
  encoder.leave();
  $("retake-lyrics").value=version?.options?.lyrics||"";
  $("variation-strength").value=100;
  $("retake-hissyfilter").checked=Boolean(version?.options?.hissyfilter);
  rawABC="";
  scoreShown=false;
  scoreTranscribed=false;
  clearTimeout(scoreTimer); scoreTimer=undefined;
  scorePending=undefined;
  resetNativePlayback();
  player.reset(); storedLength=0; score.reset(); $("export-abc").disabled=$("export-sheet").disabled=true;
  compareAudition.open(version?.id ?? null);
  score.batch=version?.options.score_batch||4;
  score.cap=version?.options.max_duration;
  showAudio("paused",0,0);
  marks=new Set(); waits.audio=waits.abc=0;
  submitted=fresh?performance.now():0;
  changeState(version?.status||"idle");
  $("reuse-inputs").disabled=!version;
  showInputExport(version);
  if(planOnly(version)) $("reuse-inputs").disabled=true;
}

async function control(action, payload={}, report=error) {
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
    if(token===epoch) report(e.message);
  }
}

$("form").addEventListener("submit",async(e)=>{
  e.preventDefault();
  // Writing and preparing take a while: the song is made of what was chosen when it was asked for.
  const {simple}=songWords, cover=reference;
  if(simple) {
    if(!modelReady||$("generate").disabled) return;
    if(needsKey) { enterSongKey(); return; }
    if(!songWords.idea()) return;
    // The song starts by itself once its words are written, so its sound is asked for in this click.
    const {streaming}=$("form").elements;
    if(streaming.checked&&!streaming.disabled) player.initialize().catch((failure)=>console.error(failure));
  }
  const tempo=cover?.abc?coverTempo(cover,simple):0, quiet=simple?songWords.quiet:$("reference-quiet").checked;
  // Before the words, which are written anew each time: a clip can still be refused.
  const clips=await clipOptions();
  if(!clips) return;
  const words=simple ? await songWords.song(cover?.lyrics) : {};
  if(!words) return;
  // 1.5 reads the recording by ID. Only score-based covers need the
  // transcribed duration here, since they never send the original ID.
  if(!cover) { startSong({...clips,...words},false,simple); return; }
  if(cover.direct) { startSong({reference_id:cover.id,abc:false,music:true,...words},false,simple); return; }
  if(!cover.abc) return;
  const extra={score:cover.abc,abc:true,music:true,...clips,...words};
  // Another voice can sing it: a man's song an octave or a fourth higher for a woman, a
  // woman's lower for a man. "o" moves the vocal line by octaves, "s" the whole score by semitones.
  const shift=$("reference-voice").value, amount=Number(shift.slice(1))||0;
  if(shift[0]==="o"&&amount) extra.score_octaves=amount;
  if(shift[0]==="s"&&amount) extra.score_semitones=amount;
  // A remix: another tempo, chords of the model's choice, and the description as it is written.
  if(flashModel()) {
    const caption=(words.caption??$("form").elements.caption.value).trim();
    const speed=Number($("reference-speed").value);
    if(scoreTempo(cover.abc)&&speed!==100) extra.score_speed=speed/100;
    if(tempo) extra.score_bpm=tempo;
    if(quiet) extra.score_instrumental=true;
    if($("reference-chords").value==="0") extra.score_chords=false;
    if($("reference-exact").checked&&!shownField("plan_caption",simple)&&caption) {
      extra.plan_caption=caption.slice(0,2048);
    }
  }
  if(!shownField("duration",simple)) {
    extra.duration=onlineModel() ? Math.min(360,Math.max(30,Math.ceil(cover.seconds))) :
      lastInfo?.model==="yue2" ? Math.min(360,Math.max(1,Math.ceil(cover.seconds))) :
      Math.round(cover.seconds*100)/100;
    // The same bars at another tempo take another time.
    const bpm=Number(shownField("bpm",simple)), own=scoreTempo(cover.abc);
    if(!extra.score_speed && !tempo && !onlineModel() && bpm>0 && own) extra.duration=Math.min(600,Math.max(1,Math.round(extra.duration*own/bpm*100)/100));
  } else if(tempo) {
    // The service takes this for the length at the old tempo.
    extra.duration=Math.min(600,Number(shownField("duration",simple))*coverPace(tempo,scoreTempo(cover.abc)));
  }
  startSong(extra,false,simple);
});
// A setting the simple form does not show is left to the model.
const shownField=(name,simple=songWords?.simple)=>simple ? "" : $("form").elements[name].value.trim();
function formReady(simple=songWords?.simple) {
  const form=$("form");
  if(simple) return form.elements.batch.reportValidity();
  // A field that is put away has to be in view to say what is wrong with it.
  const wrong=[...form.elements].find((field)=>field.willValidate&&!field.validity.valid);
  if(wrong&&$("options").contains(wrong)) {
    showOptionPane(wrong.closest(".settings-pane").id.slice("options-".length));
    if(!$("options").open) $("options").showModal();
  }
  return form.reportValidity();
}
// Use the same inputs for preview, generation and draft export.
function formRequest(form,simple=songWords?.simple) {
  const values=Object.fromEntries(new FormData(form));
  if(simple) {
    const {streaming}=form.elements;
    return {caption:values.caption,lyrics:values.lyrics,batch:values.batch,abc:false,music:true,streaming:!streaming.disabled&&streaming.checked};
  }
  if(lastInfo?.model==="audiocpp") values.audiocpp_options=audioTaskOptions();
  values.abc=values.output!=="audio";
  values.music=values.output!=="score";
  delete values.output;
  if(!values.plan_caption?.trim()) {
    if(values.plan_caption_prompt) {
      planOpen=true;
      showOptions();
      form.elements.plan_caption.focus();
      throw new Error(t("plan.required"));
    }
    delete values.plan_caption;
  }
  if(!values.language) delete values.language;
  if(values.plan_caption_prompt) values.plan_caption_prompt=true;
  values.streaming=!form.elements.streaming.disabled&&form.elements.streaming.checked;
  delete values.think;
  const think=form.elements.think;
  if(think&&!think.disabled&&!think.checked) values.think=false;
  return values;
}

$("plan-clear").onclick=()=>{
  const fields=$("form").elements;
  for(const key of ["plan_caption","language","duration","bpm","keyscale","timesignature"]) {
    fields[key].value="";
  }
  fields.plan_caption_prompt.checked=false;
  if(fields.seed.value===planSeed) fields.seed.value="-1";
  planOpen=false;
  showOptions();
};
// Another plan than the last one, from the description as it is now.
$("plan-again").onclick=()=>$("plan-preview").click();
$("plan-preview").onclick=()=>{
  $("options").close();
  if(planOpen) $("plan-clear").click();
  if(!reference&&!wholeSongModel()) startSong({abc:false,music:false,batch:1,streaming:false},true);
};

// A preview overrides the output mode for this request only.
async function startSong(extra={},preview=false,simple=songWords?.simple) {
  if(!modelReady) return;
  if(needsKey) { enterSongKey(); return; }
  const form=$("form");
  // Cap long requests before the browser checks the rest of the form.
  for (const field of [form.elements.duration, form.elements.max_duration]) {
    if (field.validity.rangeOverflow) field.value = field.max;
  }
  if(!formReady(simple)) return;
  try {
    error("");
    leaveSpinSongs();
    const values={...formRequest(form,simple),workspace,...extra};
    const snapshot=preview?JSON.stringify([...new FormData(form)]):null;
    $("plan-preview").disabled=true;
    $("generate").disabled=true;
    // A streamed song starts playing by itself when its first audio arrives; the audio
    // output has to be started here, inside the click.
    autoplay=values.streaming&&values.music;
    if(autoplay) player.initialize().catch((e)=>console.error(e));
    const before=performance.now();
    const version=await (await api("/api/sessions",values)).json();
    if(preview) version.planPreview={form:snapshot,epoch:epoch+1};
    openVersion(version,true);
    submitted=before;
    loadHistory();       // a batch queues further songs; they are listed in the history
  } catch(err) {
    // A description the user can correct belongs under Generate, unless the form is hidden or covered.
    const inline=err.status===400 && (err.message==="caption is required and combined text must fit 4096 characters" ||
      err.message==="The description and lyrics must fit 4096 characters together") &&
      $("notice").checkVisibility?.({visibilityProperty:true,opacityProperty:true}) && !document.querySelector("dialog[open]");
    if(inline) fault="";
    error(err.message);
    if(inline) $("notice").scrollIntoView({block:"nearest"});
    changeState(active?.status||"idle");
  }
}
// Songs per run: the stepper beside Generate.
for(const step of document.querySelectorAll(".count .step")) step.onclick=()=>{
  const field=$("form").elements.batch;
  field.value=Math.min(+field.max,Math.max(+field.min,(+field.value||1)+ +step.dataset.step));
};
$("pause").onclick=()=>control(active?.status==="paused"?"resume":"pause");
$("stop").onclick=()=>songWords.writing==="idea"?songWords.stop():control("stop");
// Keep the PCM mix chosen when the song was opened. A live preview stays a
// preview for this visit; opening a finished song uses its final track mix.
// Seeking must not download and replace the entire recording or change its level.
$("play").onclick=(event)=>{
  if (event.isTrusted && !player.requested) mark("audio_play_requested");
  secureAudioNotice();
  player.toggle().catch((e)=>error(e.message));
};
$("replay").onclick=()=>player.replay().catch((e)=>error(e.message));
$("back-audio").onclick=()=>player.seek(player.position-10);
$("waveform").onclick=(event)=>{
  const bounds=$("waveform").getBoundingClientRect();
  const position=(event.clientX-bounds.left)*player.duration/bounds.width;
  player.seek(position);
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
  player.seek(position);
  followSeek(player.position);
};
// A point goes with the playhead. A selected part stays where it is.
function followSeek(position) {
  playUntil=0;
  if(!editPoint()) return;
  $("cut").value=snap(position).toFixed(2);
  showSection();
}
$("cut").oninput=$("retake-until").oninput=$("variation-strength").oninput=()=>showSection();
$("retake-length").oninput=()=>{ ownLength=true; showSection(); };
$("seek-score").oninput=(e)=>score.seek(Number(e.target.value));

function seedForRetake() {
  const value=$("retake-seed").value;
  return value===""?crypto.getRandomValues(new Uint32Array(1))[0] % (2**31-1):Number(value);
}
// Words that were changed for the new music; the source song keeps its own.
// The model reads the music and words behind a new part if it knows which line they start with.
// After an edit that is the next line, until the user picks another one.
let ownNext=false;
function showNextLine() {
  const select=$("retake-next"), text=$("retake-lyrics").value, lines=sungLines(text);
  if(!lines.length) $("edit-next").hidden=true;
  if(document.activeElement===select) return;
  const last=text.trim().split("\n").length+1;
  const chosen=ownNext?select.value:String(lineAfterEdit(active?.options.lyrics||"",text));
  const options=[["0",t("edit.next.none")],...lines,[last,t("edit.next.end")]];
  const key=JSON.stringify(options);
  if(select.dataset.lines!==key) {
    select.dataset.lines=key;
    select.replaceChildren(...options.map(([value,label])=>new Option(label,value)));
  }
  select.value=chosen;
  if(select.selectedIndex<0) select.value="0";
}
const nextLine=()=>$("edit-next").hidden?{}:{next_line:Number($("retake-next").value)};
$("retake-next").onchange=()=>{ ownNext=true; };
$("retake-lyrics").addEventListener("input",()=>{ ownNext=false; showNextLine(); });
const retakeLyrics=()=>$("retake-lyrics").value.trim()===(active.options.lyrics||"").trim()?{}:{lyrics:$("retake-lyrics").value.trim()};
// The switch only takes part when the service has the filter; a song otherwise keeps its own setting.
const retakeFilter=()=>lastInfo?.hissyfilter?{hissyfilter:$("retake-hissyfilter").checked?(active.options.hissyfilter||1):0}:{};
$("retake").onclick=()=>{
  const payload={seconds:Number($("cut").value),seed:seedForRetake(),...retakeLyrics(),...retakeFilter()};
  if($("retake-use-duration").checked) {
    if(active?.options.abc) { editStatus(t("retake.audio_only")); return; }
    for(const key of ["duration","max_duration"]) {
      const field=$("form").elements[key];
      if(!field.reportValidity()) return;
      if(field.value!=="") payload[key]=Number(field.value);
    }
  }
  editSong(payload);
};
$("compare-loop").onclick=()=>{
  compareAudition.loop=!compareAudition.loop;
  if(compareClip.node) compareClip.node.loop=compareAudition.loop;
  syncCompare();
};
$("compare-switch").onclick=async()=>{
  const hearing=compareAudition.hearing==="source"?"take":"source";
  if(hearing==="source") player.pause();
  try {
    await compareAudition.hear(hearing, compareDuration());
    if(compareAudition.hearing==="take") {
      const start=compareAudition.view(compareDuration()).window?.start;
      if(start!=null) player.seek(start);
    }
    $("compare-status").textContent="";
  } catch(e) { $("compare-status").textContent=t("compare.missing"); }
  syncCompare();
};
$("replace-section").onclick=()=>{
  const mode=editMode(), from=Number($("cut").value), length=Number($("retake-length").value);
  editSong({seconds:from,until:mode==="insert"?from:Number($("retake-until").value),seed:seedForRetake(),
    ...(mode==="cut"?{length:0}:mode==="insert"||ownLength?{length}:{}),
    ...(mode==="cut"?{}:{...retakeLyrics(),...nextLine()}),...retakeFilter()});
};
$("rerender").onclick=()=>{
  const strength=Number($("variation-strength").value)/100;
  editSong({rerender:true,...(strength===1?{}:{strength}),seed:seedForRetake(),...retakeFilter()});
};
const encoder=new EncoderSetup({ask:async(path,body)=>(await api(path,body)).json()});
async function encodeSong(version,again) {
  if(encoding.has(version.id)) return false;
  encoding.add(version.id);
  editStatus(t("retake.encoding"),true);
  showSection();
  try {
    await api(`/api/sessions/${version.id}/encode`,{});
    version.song={...version.song,encoded:true};
    if(active===version) editStatus("");
    return true;
  } catch(e) {
    if(active!==version) return false;
    const offered=again&&encoderMissing(e.message);
    editStatus(offered?"":e.message);
    if(offered) encoder.offer(again);
    return false;
  }
  finally { encoding.delete(version.id); showSection(); }
}
$("score-audio").onclick=()=>{
  // A score that is not the song's own writing (edited, imported, or transcribed from audio)
  // makes a new song from the form: a cover.
  if(score.edited||!modelScore()) {
    // A cover: the model plans the song from the form and then follows this score.
    if(songWords.simple) songWords.choose("advanced");
    startSong({score:score.source,abc:true,music:true});
    return;
  }
  // The audio starts by itself; its output has to be started inside this click.
  autoplay=true;
  player.initialize().catch((e)=>console.error(e));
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
// Use the running service only. A pending Settings edit or a song from the
// library can refer to a different generator.
function generationModel(info) {
  if(info.model==="audiocpp") {
    const id=info.audiocpp||"audio.cpp";
    const names={supertonic:"Supertonic 3","moss-sfx":"MOSS SoundEffect v2",
      "flash-q4":"Flash · Q4","flash-q8":"Flash · Q8","flash-f16":"Flash · F16"};
    const kokoro=id.match(/^cpp-tts-kokoro_82m_(q8_0|bf16)$/);
    if(kokoro) return {label:"Kokoro 82M · "+kokoro[1].toUpperCase(),path:"audio.cpp"};
    const label=names[id]||id.replace(/^cpp-(tts|sfx|music)-/,"").replaceAll("_"," ")
      .replace(/\b[a-z]/g,char=>char.toUpperCase()).replace(/\bTts\b/g,"TTS");
    return {label,path:info.family||"audio.cpp"};
  }
  if(info.model==="acemusic-api") {
    return {label:(info.api_model==="acemusic1.1-preview"?"V1.1 Preview":"V1")+" API",path:"ACE Music API"};
  }
  if(info.model==="ace-step-1.0") {
    return {label:"ACE-Step 1.0", path:"UMT5 → DiT → MusicDCAE + Vocoder"};
  }
  if(info.model==="yue2") {
    return {label:"YuE2", path:"YuE2 AR → NAR → VAE"};
  }
  if(info.model==="ace-step-1.5") {
    const xl=info.step_dit?.startsWith("xl-");
    const variant=info.step_dit?.endsWith("sft")?"SFT":"Turbo";
    const brief=xl ? "ACE-Step 1.5 XL" : "ACE-Step 1.5";
    const label=info.step_dit ? `${brief} · ${variant}` : brief;
    const lm=info.step_lm ? `${info.step_lm} LM` : "LM";
    const dit=info.step_dit ? `${xl?"4B":"2B"} ${variant} DiT` : "DiT";
    return {label, brief, path:`${lm} → ${dit} → ${info.step_vae==="scragvae"?"ScragVAE":"VAE"}`};
  }
  if(info.model==="flash" || (!info.model && info.readiness==="ready")) {
    return {label:"Flash", path:"Flash LM → DiT → Decoder"};
  }
  return null;
}

// Songs made by the ACE Music API, not on this computer.
function onlineModel(info=lastInfo) { return info?.model==="acemusic-api"; }
const BACKEND_NAMES={audiocpp:"audio.cpp",vllm:"vLLM",mlx:"MLX",pytorch:"PyTorch",cpp:"C++",nanovllm:"nano-vLLM",transformers:"Transformers"};
function showRunningModel(info) {
  // Without a model that runs, another one can still be chosen, such as one that runs online.
  const model=generationModel(info) || (info.readiness==="failed" ? {label:t("settings.generation_model"),path:""} : null);
  const button=$("generation-model");
  const details=$("model-details");
  const lora=$("lora-open");
  lora.hidden=info.model==="audiocpp"||onlineModel(info)||(!model && info.readiness!=="failed");
  const adapters=[info.lora,info.dit_lora].filter(Boolean);
  lora.textContent=adapters.length ? "LoRA · "+adapters.map(a=>a.name).join(" + ") : "LoRA ＋";
  lora.title=adapters.length ? "LoRA · "+adapters.map(a=>a.name+" × "+a.scale).join(" + ") : "LoRA";
  lora.className=adapters.length ? "active" : "";
  button.hidden=!model;
  if(!model) {
    if(previewTask) return;
    button.setAttribute("aria-expanded","false");
    $("model-switcher").hidden=true;
    return;
  }
  button.textContent=model.label;
  const licenses=$("model-license-links");
  const key=[info.model,info.family,info.step_vae,model.label].join("/");
  if(licenses.dataset.model!==key) {
    licenses.replaceChildren(...(model.path?modelLicenses.running(info,model.label):[]));
    licenses.dataset.model=key;
  }
  const backends=[...new Set([info.lm_backend,info.audio_backend].filter(Boolean))];
  const runtime=backends.map(name=>BACKEND_NAMES[name]||name).join(" / ");
  details.textContent=[...new Set([onlineModel(info)?"":model.path,runtime,info.lm_precision||info.flash_precision].filter(Boolean))].join(" · ");
}
// Offer complete local recipes only. In particular, never pair an installed
// 1.5 LM with a DiT or VAE that would require a download.
function installedChoices(found, launch) {
  if (launch.model_source==="cli") return [];
  const choices=[];
  if (found.flash) choices.push({model:"flash"});
  if (found.yue2) choices.push({model:"yue2"});
  for (const [step_lm,step_dit,step_vae] of found.step15) {
    choices.push({model:"ace-step-1.5",step_lm,step_dit,step_vae});
  }
  if (found.step10) choices.push({model:"ace-step-1.0"});
  for (const api_model of found.api?.models||[]) choices.push({model:"acemusic-api",api_model});
  const catalog=found.audiocpp;
  if(catalog?.versions.length) {
    // Keep the user's explicit build when switching tasks. Without a pin,
    // a custom build needs one deliberate choice in Advanced settings first.
    const version=catalog.versions.includes("external")?"external":
      launch.audiocpp_version||launch.saved?.audiocpp_version||catalog.recommended;
    if(catalog.versions.includes(version)) {
      for(const id of catalog.supported?.[version]||Object.keys(catalog.models)) {
        choices.push({model:"audiocpp",audiocpp:id});
      }
    }
  }
  return choices;
}

function switchLabel(choice) {
  const {label}=generationModel(choice);
  if (choice.model==="audiocpp") return label+" · audio.cpp";
  if (choice.model!=="ace-step-1.5") return label;
  const vae=choice.step_vae==="scragvae" ? "ScragVAE" : t("settings.official")+" VAE";
  return [label, choice.step_lm+" LM", vae].join(" · ");
}

function confirmSwitch(choice, launch) {
  const dialog=$("switch-dialog");
  const confirm=$("switch-confirm");
  const cancel=$("switch-cancel");
  const notice=$("switch-notice");
  $("switch-target").textContent=switchLabel(choice);
  notice.textContent=onlineModel(choice)?t("online.songs"):"";
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=event=>{ if (confirm.disabled) event.preventDefault(); };
  confirm.onclick=async()=>{
    confirm.disabled=cancel.disabled=true;
    try {
      // Keep saved tuning and live directories. Pending Settings edits do not
      // belong to a quick switch, even if the dialog was opened earlier.
      const {models,audio}=await (await api("/api/settings")).json();
      const next={mode:"auto",...launch.saved,...choice};
      for (const key of ["lora","lora_scale","dit_lora","dit_lora_scale"]) delete next[key];
      await api("/api/settings",{models,audio,launch:next});
      notice.textContent=t("settings.restarting");
      reloadAfterRestart();
    } catch (failure) {
      notice.textContent=serverText(failure.message);
      confirm.disabled=cancel.disabled=false;
    }
  };
  dialog.showModal();
}

// The music models for the editor. A change is confirmed in the same window as here.
async function songModels() {
  const [launch,found]=await Promise.all(["/api/launch","/api/models/installed"].map(async path=>(await api(path)).json()));
  const current={model:"flash",step_vae:"official",...launch,...(onlineModel(launch)?{model:launch.model}:{})};
  if(launch.model_source==="cli") {
    return [{name:switchLabel(current),current:true}];
  }
  return installedChoices(found,launch).filter(choice=>choice.model!=="audiocpp"||found.audiocpp.models[choice.audiocpp]==="music").map(choice=>({
    name:switchLabel(choice),
    current:Object.keys(choice).every(key=>current[key]===choice[key]),
    use:async()=>{
      if(onlineModel(choice) && !found.api.key) {
        await openProviders("ACE Music API");
        if(!(await (await api("/api/models/installed")).json()).api?.key) return;
      }
      confirmSwitch(choice,launch);
    },
  }));
}

let modelScan=0;
let previewTask=null;
const taskDrafts=new Map();

function storeDraft(kind,caption,lyrics,seed,typed=false) {
  try {
    sessionStorage.setItem(draftKey+"-"+kind,JSON.stringify({caption,lyrics,seed,typed}));
  } catch { /* In-memory drafts still work without session storage. */ }
}

// A tab can be explored before its model is installed. During preview the
// current engine stays loaded and its Generate button cannot submit the draft.
function translateDraft(kind) {
  const label=kind==="tts"?"task.text":kind==="sfx"?"task.effect":"compose.caption";
  $("draft-label").textContent=t(label);
  $("draft-caption").placeholder=t("create."+kind+"_hint");
}

function showTask(kind) {
  const running=lastInfo?.audio_kind||"music", pictured=kind==="visuals";
  const preview=kind!==running;
  $("create-visuals").hidden=!pictured;
  previewTask=preview ? kind : null;
  $("flash-edition").hidden=kind!=="music" || lastInfo?.model!=="flash";
  $("spin-open").hidden=kind!=="music";
  for(const tab of document.querySelectorAll("#create-tasks button")) {
    tab.setAttribute("aria-pressed",String(tab.dataset.task===kind));
  }
  $("compose-tools").hidden=$("form").hidden=preview;
  $("task-preview").hidden=!preview||pictured;
  if(pictured) {               // artwork and videos need no other music model
    ++modelScan;
    $("model-switcher").hidden=true;
    showVisualsTab();
    return;
  }
  if(!preview) {
    ++modelScan;
    $("model-switcher").hidden=true;
    $("generation-model").setAttribute("aria-expanded","false");
    return;
  }
  let saved=taskDrafts.get(kind);
  if(!saved) {
    try {
      saved=JSON.parse(sessionStorage.getItem(draftKey+"-"+kind));
    } catch { /* Storage can be disabled in private windows. */ }
  }
  saved ||= {};
  translateDraft(kind);
  $("draft-caption").value=saved.caption||"";
  $("draft-lyrics").value=saved.lyrics||"";
  $("draft-words").hidden=kind!=="music";
  openTaskModels(kind,true);
}

for(const tab of document.querySelectorAll("#create-tasks button")) {
  tab.onclick=()=>showTask(tab.dataset.task);
}
$("task-preview").oninput=()=>{
  if(!previewTask) return;
  const draft={caption:$("draft-caption").value,lyrics:$("draft-lyrics").value};
  taskDrafts.set(previewTask,draft);
  storeDraft(previewTask,draft.caption,draft.lyrics,"-1",true);
};
// What is missing before the first song, and the way to it: a model, or the key of an online one.
// With a model on this computer the key is never the only way on: that model can be used instead.
let needsKey=false, localSongs=false, startState="";
const madeHere=(found)=>installedChoices(found,{saved:{}}).some(choice=>!onlineModel(choice)&&
  (choice.model!=="audiocpp"||found.audiocpp.models[choice.audiocpp]==="music"));
async function chooseModel() {
  if($("model-switcher").hidden) await openTaskModels("music",false);
  $("model-switcher").scrollIntoView({block:"center"});
  $("installed-models").querySelector("button:not(:disabled)")?.focus({preventScroll:true});
}
async function showStart(again=false) {
  const info=lastInfo, box=$("start-guide"), online=onlineModel(info);
  const state=online||info?.readiness==="failed" ? info.readiness+info.model : "";
  if(!state) { startState=""; needsKey=localSongs=false; box.hidden=true; return; }
  if(state===startState && !again) return;
  startState=state;
  let found;
  try { found=await (await api("/api/models/installed")).json(); } catch { startState=""; return; }
  if(state!==startState) return;
  needsKey=online && found.api?.key===false;
  localSongs=needsKey && madeHere(found);
  const none=!online && found.api && !installedChoices(found,{saved:{}}).some(choice=>!onlineModel(choice));
  box.hidden=!needsKey && !none;
  if(box.hidden) return;
  const say=(id,key)=>{ $(id).dataset.i18n=key; $(id).textContent=t(key); };
  say("start-title",needsKey?"start.key.title":"start.title");
  say("start-text",needsKey?"start.key.text":"start.text");
  say("start-online",needsKey?"providers.enter":"start.online");
  $("start-online").onclick=needsKey?enterSongKey:chooseModel;
  $("start-local").hidden=!localSongs;
  $("start-local").onclick=chooseModel;
  const add=$("start-add");
  add.hidden=localSongs;
  add.href=DESKTOP_CLIENT?"/__desktop/setup?task=music":"https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/docs/INSTALL.md";
  add.target=DESKTOP_CLIENT?"":"_blank";
  add.rel="noopener";
}
async function enterSongKey() {
  await showStart(true);                    // which knows whether there is a model here to go back to
  const local=$("providers-local");
  const closed=openProviders("ACE Music API");
  local.hidden=!localSongs;
  local.onclick=()=>{ $("settings-dialog").close(); if(!$("spin").hidden) spin.view.close(); chooseModel(); };
  return closed;
}
$("generation-model").onclick=()=>openTaskModels(lastInfo?.audio_kind||"music",false);
async function openTaskModels(requested,preview) {
  const panel=$("model-switcher");
  panel.hidden=!preview && !panel.hidden;
  $("model-terms").hidden=preview||!$("model-license-links").childElementCount;
  $("model-details").hidden=preview;
  const add=$("add-task-model");
  add.hidden=true;
  $("task-setup-elsewhere").hidden=true;
  $("generation-model").setAttribute("aria-expanded",String(!panel.hidden));
  const scan=++modelScan;
  if (panel.hidden) return;
  const list=$("installed-models");
  const status=$("switch-status");
  list.replaceChildren();
  status.textContent=t("settings.updates.checking");
  try {
    const launch=await (await api("/api/launch")).json();
    if (scan!==modelScan) return;
    if (launch.model_source==="cli") {
      status.textContent=t("settings.launch.restart");
      return;
    }
    const found=await (await api("/api/models/installed")).json();
    if (scan!==modelScan) return;
    add.hidden=!DESKTOP_CLIENT;
    add.onclick=()=>{
      const {caption,lyrics,seed}=$("form").elements;
      storeDraft(lastInfo?.audio_kind||"music",caption.value,lyrics.value,seed.value);
      location.assign("/__desktop/setup?task="+requested);
    };
    status.textContent="";
    const current={model:"flash",step_vae:"official",...launch,...(onlineModel(launch)?{model:launch.model}:{})};
    const choices=installedChoices(found,launch);
    const task=choice=>choice.model==="audiocpp"?found.audiocpp.models[choice.audiocpp]:"music";
    const matching=choices.filter(choice=>task(choice)===requested);
    // Without a model on this computer there may still be those that run online.
    const bare=!matching.some(choice=>!onlineModel(choice));
    if(bare) {
      status.textContent=matching.length?"":t("create.missing");
      // Setup belongs to the desktop client. In a browser, say where it is.
      $("task-setup-elsewhere").hidden=DESKTOP_CLIENT;
    }
    let previous;
    for (const choice of matching) {
      const online=onlineModel(choice);
      const source=choice.model==="audiocpp"?"audio.cpp":online?"ACE Music API":"ACE Music";
      if(previous!==source) {
        const heading=document.createElement("h4");
        heading.textContent=source;
        list.append(heading);
        if(online) {
          const note=document.createElement("p");
          const prices=document.createElement("a");
          note.className="hint";
          Object.assign(prices,{href:found.api.prices,target:"_blank",rel:"noreferrer",textContent:t("providers.prices")});
          note.append(t("online.songs")," ",prices);
          list.append(note);
        }
      }
      previous=source;
      const row=document.createElement("button");
      row.type="button";
      row.dir="ltr";
      const logo=document.querySelector('input[name="generation-model"][value="'+choice.model+'"] + .model-face img');
      if(logo) row.append(logo.cloneNode());
      else if(online) row.append(Object.assign(new Image(),{src:choice.api_model==="acemusic1.1-preview"?"/v1.1.webp":"/v1.webp",alt:""}));
      row.append(choice.model==="audiocpp"?generationModel(choice).label:online?switchLabel(choice).replace(/ API$/,""):switchLabel(choice));
      if (Object.keys(choice).every(key=>current[key]===choice[key])) {
        row.setAttribute("aria-current","true");
        row.disabled=true;
      } else if(online && !found.api.key) {
        const enter=document.createElement("small");
        enter.textContent=t("providers.enter");
        row.append(enter);
        // The key is entered in Settings. Back with one, the switch goes on.
        row.onclick=async()=>{
          await openProviders("ACE Music API");
          try {
            const {api:now}=await (await api("/api/models/installed")).json();
            if(!now?.key) return;
            openTaskModels(requested,preview).then(()=>{ panel.hidden=false; });
            confirmSwitch(choice,launch);
          } catch(failure) { status.textContent=serverText(failure.message); }
        };
      } else {
        row.onclick=()=>confirmSwitch(choice,launch);
      }
      list.append(row);
    }
    if(bare && matching.length) {
      // The way back to this computer stands right above the button that adds a model.
      const heading=document.createElement("h4"), note=document.createElement("p");
      heading.textContent=t("create.local");
      note.className="hint";
      note.textContent=t("create.missing");
      list.append(heading,note);
    }
  } catch (failure) {
    if (scan===modelScan) status.textContent=failure.status===404 ? t("settings.upstream") : serverText(failure.message);
  }
};

// The community opens externally. A local path is never part of the search.
const loraSearch={
  flash:"ACE-Music-V1-Flash LoRA", yue2:"YuE2 LoRA",
  "ace-step-1.5":"ACE-Step-v1.5 LoRA", "ace-step-1.0":"ACE-Step-v1 LoRA",
};
$("lora-open").onclick=async()=>{
  const dialog=$("lora-dialog");
  const notice=$("lora-notice");
  const path=$("lora-path");
  const scale=$("lora-scale");
  const ditPath=$("dit-lora-path");
  const ditScale=$("dit-lora-scale");
  const load=$("lora-load");
  const remove=$("lora-remove");
  const cancel=$("lora-cancel");
  const model=lastInfo?.model||"flash";
  $("lora-title").textContent=(generationModel({...lastInfo,model})?.label||model)+" · LoRA";
  // XL adapters are published separately and cannot load on the smaller DiT.
  const query=model==="ace-step-1.5" && lastInfo.step_dit?.startsWith("xl-")
    ? "acestep-1.5-"+lastInfo.step_dit+" LoRA" : loraSearch[model];
  $("lora-community").href="https://huggingface.co/models?search="+encodeURIComponent(query);
  // Flash takes one adapter for each of its two models. C++ audio cannot load the DiT one.
  const dit=model==="flash" && lastInfo?.audio_backend!=="cpp";
  $("lora-lm").hidden=$("dit-lora").hidden=!dit;
  path.required=!dit;
  path.value=ditPath.value="";
  scale.value=lastInfo?.lora?.scale??1;
  ditScale.value=lastInfo?.dit_lora?.scale??1;
  notice.textContent="";
  remove.hidden=true;
  const fields=[load,path,scale,ditPath,ditScale];
  for (const field of fields) field.disabled=true;
  cancel.disabled=false;
  cancel.onclick=()=>dialog.close();
  dialog.oncancel=event=>{ if (cancel.disabled) event.preventDefault(); };
  dialog.showModal();
  try {
    const launch=await (await api("/api/launch")).json();
    if (launch.model_source==="cli") {
      notice.textContent=t("settings.launch.restart");
      return;
    }
    const saved=launch.saved||{};
    path.value=saved.lora||"";
    scale.value=saved.lora_scale??1;
    ditPath.value=saved.dit_lora||"";
    ditScale.value=saved.dit_lora_scale??1;
    remove.hidden=!saved.lora && !saved.dit_lora;
    for (const field of [...fields,remove]) field.disabled=false;
    notice.textContent=lastInfo?.lora_error || t("lora.restart");
    path.focus();
    const apply=async(unload)=>{
      if (load.disabled) return;
      const next={mode:"auto",...saved};
      const set=(slot,input,strength)=>{
        // An empty path unloads that adapter. Explicit null reaches the service as an edit.
        next[slot]=unload ? null : input.value.trim()||null;
        if (next[slot]) next[slot+"_scale"]=Number(strength.value);
        else delete next[slot+"_scale"];
      };
      set("lora",path,scale);
      if (dit) set("dit_lora",ditPath,ditScale);
      load.disabled=remove.disabled=cancel.disabled=true;
      try {
        const {models,audio}=await (await api("/api/settings")).json();
        await api("/api/settings",{models,audio,launch:next});
        notice.textContent=t("settings.restarting");
        reloadAfterRestart({waitForLoRA:true});
      } catch (failure) {
        notice.textContent=serverText(failure.message);
        load.disabled=remove.disabled=cancel.disabled=false;
      }
    };
    $("lora-form").onsubmit=event=>{ event.preventDefault(); return apply(false); };
    remove.onclick=()=>apply(true);
  } catch (failure) {
    notice.textContent=failure.status===404 ? t("settings.upstream") : serverText(failure.message);
  }
};

// The others write a score or a plan of their own, or none, and make whole songs only.
const wholeSongModel=()=>!modelOptions(lastInfo).output;
// What the loaded model can be asked for, by name (song-options.js).
let options=modelOptions();
function showGenerationControls(info) {
  options=modelOptions(info);
  const whole=wholeSongModel(), {elements}=$("form"), {streaming}=elements;
  if(whole) elements.output.value="audio";
  // Each model begins with its own choice. Polling readiness must never undo a user's.
  if((streaming.dataset.model||"flash")!==(info.model||"flash")) streaming.checked=Boolean(options.streaming?.on);
  streaming.dataset.model=info.model||"flash";
  for(const row of document.querySelectorAll("[data-has]")) {
    const limits=options[row.dataset.has];
    row.hidden=!limits;
    for(const field of row.matches("fieldset")?[row]:row.querySelectorAll(":scope > :is(fieldset,input,select)")) {
      field.disabled=!limits;
      for(const limit of ["min","max","step"]) if(limits?.[limit]!=null) field[limit]=String(limits[limit]);
    }
  }
  elements.duration.placeholder=options.duration?.first>0?String(options.duration.first):(options.duration?.auto?"-1 · ":"")+t("compose.auto");
  $("plan").disabled=!options.plan;
  $("profile-open").hidden=$("input-files").hidden=whole;
  if(info.model==="audiocpp") audioTaskFields(info);
  else clearAudioRows();
  showOutput();
}
const draftKey="acemusic-restart-draft";
let draftTask=null;
function restoreTaskDraft(kind) {
  if(draftTask===kind) return;
  draftTask=kind;
  try {
    const draft=JSON.parse(sessionStorage.getItem(draftKey+"-"+kind));
    sessionStorage.removeItem(draftKey+"-"+kind);
    if (draft) {
      for (const name of ["caption","lyrics","seed"]) $("form").elements[name].value=draft[name];
      // Somebody typed it, in fields the simple form does not have.
      if (draft.typed && (draft.caption||draft.lyrics)) { store("compose-mode","advanced"); songWords?.filled(); }
    }
  } catch { /* Storage can be disabled in a private window. */ }
}

// The common form submits one task. Only backend-advertised, typed controls
// are included in its nested options. Never accept model-provided HTML.
function audioTaskFields(info) {
  const form=$("form"), box=$("audio-task-fields");
  const kind=info.audio_kind||"music";
  const music=kind==="music";
  const caption=form.elements.caption;
  const lyrics=form.elements.lyrics;
  const title=kind==="tts"?"task.text":kind==="sfx"?"task.effect":"compose.caption";
  $("compose-title").dataset.i18n="task."+kind;
  $("compose-title").textContent=t("task."+kind);
  const label=$("caption-label");
  label.dataset.i18n=title;
  label.textContent=t(title);
  caption.placeholder=music?t("compose.caption.placeholder"):t("create."+kind+"_hint");
  lyrics.closest(".field").hidden=lyrics.disabled=!info.supports_lyrics;
  for(const id of ["random","prompts-open","prompt-save"]) $(id).hidden=!music;
  // Polls must not reset edits, focus or the selected speaker.
  const signature=JSON.stringify([info.audiocpp,info.audiocpp_version,info.audiocpp_fields,language]);
  if(box.dataset.signature===signature) return;
  const previous=box.dataset.recipe===info.audiocpp ? audioTaskOptions() : {};
  clearAudioRows();
  box.dataset.signature=signature;
  box.dataset.recipe=info.audiocpp;
  for(const {key,spec,group,label,name} of audioRows(info.audiocpp_fields)) {
    const row=document.createElement("label"), inForm=group==="form";
    const title=document.createElement("span");
    title.textContent=label?t(label):name;
    const word=spec.type==="word", input=document.createElement(word||spec.type==="enum"?"select":"input");
    input.dataset.option=key;
    input.dataset.kind=spec.type;
    const value=word?previous[key]?.split(", ").find((one)=>spec.values.includes(one)):previous[key]??spec.default;
    if(word) {
      input.add(new Option(t("compose.auto"),""));
      for(const v of spec.values) input.add(new Option(wordName(v,t,language),v));
    } else if(spec.type==="enum") {
      if(spec.default==null) input.add(new Option(t("compose.auto"),""));
      for(const v of spec.values) input.add(new Option(v,v));
    } else if(spec.type==="bool") {
      row.className="switch";
      input.type="checkbox";
      input.role="switch";
      input.checked=Boolean(value);
    } else if(spec.type==="string") {
      input.type="text";
      input.maxLength=spec.max_length;
    } else {
      Object.assign(input,{type:"number",step:spec.type==="int"?"1":"any",min:spec.min,max:spec.max});
      input.placeholder=t("compose.auto");
    }
    if(spec.type!=="bool") input.value=value??"";
    input.dataset.first=spec.type==="bool"?(spec.default?"1":""):spec.default??"";
    if(!inForm) row.className+=" set-row";
    row.append(title,input);
    (inForm?box:$("options-"+group).querySelector(".set-group")).append(row);
  }
  box.hidden=!box.childElementCount;
}
function audioFields() { return [...$("form").querySelectorAll("[data-option]")]; }
function clearAudioRows() {
  for(const field of audioFields()) field.closest("label").remove();
  delete $("audio-task-fields").dataset.signature;
}

function audioTaskOptions() {
  const chosen={};
  for(const field of audioFields()) {
    const {option,kind}=field.dataset;
    if(kind==="bool") chosen[option]=field.checked;
    // The words of several lists are one tone.
    else if(kind==="word") { if(field.value) chosen[option]=[chosen[option],field.value].filter(Boolean).join(", "); }
    else if(field.value!=="") chosen[option]=["int","float"].includes(kind)?Number(field.value):field.value;
  }
  return chosen;
}

/** What the loaded model asks of the form's words. The page may know the model before the words are there. */
function wordsFor(info) {
  songWords?.model({music:(info.audio_kind||"music")==="music",sings:info.model!=="audiocpp"||Boolean(info.supports_lyrics),name:info.model,
    loaded:(info.readiness??"ready")==="ready"});
}
/** What is known about models that are not ready: the reason, and what is done about it. */
function readinessNote({readiness,failure,smaller}) {
  if(readiness!=="failed") return t(readiness==="warming"&&smaller?.retrying ? "model.trying"
    : ({cold:"model.cold",profiling:"model.profiling"})[readiness]||"model.warming.note");
  const short=({graphics:"model.failed.graphics",memory:"model.failed.memory",compiler:"model.failed.compiler"})[failure?.kind];
  return [t(short||"model.failed.note"),failure&&t("model.failed.cause",{cause:failure.cause}),
    serviceLog&&t("model.failed.log",{path:serviceLog})].filter(Boolean).join("\n");
}
function showModelReadiness(info) {
  // Never reuse a source from a different model after a service restart.
  if(lastInfo?.model!==info.model) reference=null;
  // The reference of the last visit comes back once the model it was chosen for is known.
  if(!lastInfo&&!reference) reference=savedReference(info.model,info);
  lastInfo=info;
  if(info.readiness==="ready") {
    restoreTaskDraft(info.audio_kind||"music");
    showTaskDetails(active?.options,info);
  }
  showGenerationControls(info);
  showReference();
  showRunningModel(info);
  const kind=info.audio_kind||"music";
  $("form").dataset.task=kind;
  wordsFor(info);
  $("flash-edition").hidden=Boolean(previewTask) || info.model!=="flash";
  if(!previewTask || previewTask===kind) {
    if(previewTask) showTask(kind);
    $("spin-open").hidden=kind!=="music";
    for(const tab of document.querySelectorAll("#create-tasks button")) {
      tab.setAttribute("aria-pressed",String(tab.dataset.task===kind));
    }
  }
  const readiness=info.readiness??"ready";
  modelReady=mode==="live"&&readiness==="ready";
  spin?.view.show();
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
  answered=true;
  $("model-state").textContent=t("model."+readiness);
  // In a narrow window the chip is only its lamp: the state is still there on hover.
  $("model-chip").querySelector("summary").title=t("model."+readiness);
  $("model-controls").hidden=!info.can_initialize;
  if(info.sampling_defaults && !samplingDefaults) { samplingDefaults=info.sampling_defaults; fillSampling(samplingDefaults); }
  document.querySelectorAll(".hissyfilter").forEach((row)=>{
    row.hidden=!info.hissyfilter;
    row.querySelector("input").disabled=row.hidden;
  });
  $("wake-models").hidden=readiness!=="cold";
  // A tunnel has no launch of its own to begin again.
  const again=$("full-models");
  again.hidden=!launchPlan||!(readiness==="failed"||modelReady&&info.smaller);
  again.dataset.i18n=readiness==="failed"?"report.retry":"model.smaller.retry";
  again.textContent=t(again.dataset.i18n);
  $("model-readiness").textContent=!modelReady?readinessNote({...info,readiness}):info.smaller?t("model.smaller"):
    parts.join(t("list.separator"))||(onlineModel(info)?t("online.songs"):generationModel(info)?.label||"");
  $("model-readiness").title=info.smaller?t("model.failed.cause",{cause:info.smaller.cause}):"";
  changeState(active?.status||"idle");
  if(info.busy) $("initialize-model").disabled=$("weight-bits").disabled=true;
  showStart();
  $("retake").disabled=wholeSongModel()||!modelReady||!player.frontier;
  $("score-retake").disabled=wholeSongModel()||!modelReady||score.edited||!score.model?.bars||!modelScore();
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

// The models did not start, or run with less because the recommended settings did not.
$("full-models").onclick=async()=>{
  $("full-models").hidden=true;
  try {
    await api("/api/launch",{recommended:true});
    showModelReadiness({...lastInfo,readiness:"warming",smaller:null,failure:null});
    await waitForModel();
  } catch(e) { error(e.message); }
};

setupProfile(api, async () => {
  const info = await (await api("/api/info")).json();
  showModelReadiness(info);
  if (info.readiness === "profiling") void waitForModel();
});

async function waitForModel() {
  let restarted=false;
  while(!modelReady) {
    await new Promise((resolve)=>setTimeout(resolve,1000));
    try {
      const info=await (await api("/api/info")).json();
      restarted||=Boolean(info.smaller?.retrying);
      showModelReadiness(info);
      if(["cold","failed"].includes(info.readiness)) break;
    } catch {
      restarted=true;
      $("model-readiness").textContent=t("model.retry.note");
    }
  }
  // Another start may have chosen other settings.
  if(restarted) await loadLaunch().catch(()=>{});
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

// Streaming is about audio; a score alone has nothing to stream. Neither has ACE-Step 1.5
// without thinking: its DiT makes the whole song at once from the plan. A cover has its music
// tokens from the recording, so there is nothing to choose.
function showOutput() {
  const fields=$("form").elements;
  fields.think.disabled=$("think-choice").hidden=!options.think || Boolean(reference);
  fields.streaming.disabled=!options.streaming || fields.output.value==="score" ||
    (!fields.think.disabled && !fields.think.checked);
  showOptions();
}
$("form").querySelectorAll("input[name=output],input[name=think]").forEach((input)=>{ input.onchange=showOutput; });

// The generation settings, in a window like the settings of the program: groups on the left, a row for
// each choice. With few choices the groups stand below each other. A plan that was asked for is a card
// in the form, and the values that are part of it stand there.
const optionTabs=[...$("options").querySelectorAll("[data-options]")];
const planRows=["duration","bpm","keyscale","timesignature","language"].map((name)=>{
  const row=$("options").querySelector(`[data-has=${name}]`), home=document.createComment(name);
  row.before(home);
  return {row,home};
});
const FEW_OPTIONS=8;
function showOptions() {
  planOpen||=Boolean($("plan-caption").value);
  const inForm=planOpen&&Boolean(options.plan);
  $("plan").hidden=!inForm;
  for(const {row,home} of planRows) {
    if(inForm) { if(row.parentNode!==$("plan-values")) $("plan-values").append(row); }
    else if(home.nextSibling!==row) home.after(row);
  }
  $("output-choice").hidden=!options.output||Boolean(reference);
  $("plan-row").hidden=!options.plan||Boolean(reference);
  $("plan-note").textContent=t(inForm?"plan.placed":"plan.hint");
  $("plan-preview").textContent=t(inForm?"plan.again":"plan.preview");
  const rows=optionRows();
  $("options-open").hidden=!rows.length;
  $("options").dataset.few=rows.length>FEW_OPTIONS?"":"few";
  for(const tab of optionTabs) tab.hidden=!rows.some((row)=>row.closest(".settings-pane").id==="options-"+tab.dataset.options);
  const open=optionTabs.find((tab)=>!tab.hidden&&tab.getAttribute("aria-selected")==="true")||optionTabs.find((tab)=>!tab.hidden);
  if(open) showOptionPane(open.dataset.options);
  const set=changedOptions(rows);
  $("options-set").textContent=set.join(" · ")||t("compose.auto");
  $("options-set").classList.toggle("changed",Boolean(set.length));
  $("options-reset").disabled=!set.length;
}
/** The choices the model has, except those that stand in the form now. */
function optionRows() {
  return [...$("options").querySelectorAll("[data-has],label:has([data-option])")].filter((row)=>!row.hidden);
}
function showOptionPane(name) {
  const few=$("options").dataset.few==="few";
  for(const tab of optionTabs) {
    const on=tab.dataset.options===name;
    tab.setAttribute("aria-selected",String(on));
    tab.tabIndex=on?0:-1;
    $("options-"+tab.dataset.options).hidden=few?tab.hidden:!on;
  }
}
const optionFields=(row)=>[...row.querySelectorAll("input,select")];
/** What a field holds before anybody changes it. */
function firstValue(field) {
  const {first}=field.dataset, [,stage,name]=/^sampling\.(\w+)\.(\w+)$/.exec(field.name)||[];
  if(first!==undefined) return first;
  if(stage) return samplingDefaults?.[stage]?.[name]??field.value;
  if(field.name==="streaming") return options.streaming?.on;
  if(field.type==="checkbox") return field.defaultChecked;
  return field.options?field.options[0].value:field.defaultValue;
}
// The choices that differ from what the model starts with, in words: the usual ones by their value,
// the others by the name of their group.
const OPTION_WORDS={
  duration:(value)=>clock(Number(value)), bpm:(value)=>value+" BPM", seed:(value)=>"Seed "+value,
  keyscale:String, timesignature:String, language:String,
};
function changedOptions(rows) {
  const set=new Set();
  for(const row of rows) {
    const [field]=optionFields(row).filter((one)=>!one.disabled&&changed(one,firstValue(one))), {has}=row.dataset;
    if(!field||has==="duration"&&Number(field.value)<0) continue;
    const name=(row.querySelector("[data-i18n],bdi")||row.querySelector("span")).textContent;
    if(field.type==="radio") set.add(field.nextElementSibling.textContent);
    else if(field.type==="checkbox") set.add(field.checked?name:t("options.off",{name}));
    else if(OPTION_WORDS[has]) set.add(OPTION_WORDS[has](field.value.trim()));
    else set.add(row.closest(".settings-pane").querySelector("h3").textContent);
  }
  return [...set];
}
$("options-reset").onclick=()=>{
  for(const field of optionRows().flatMap(optionFields)) {
    const first=firstValue(field);
    if(field.type==="radio") field.checked=field.defaultChecked;
    else if(field.type==="checkbox") field.checked=Boolean(first);
    else field.value=first??"";
  }
  showOutput();
};
$("options-open").onclick=()=>$("options").showModal();
$("options-close").onclick=()=>$("options").close();
$("options").onclick=(event)=>{ if(event.target===event.currentTarget) event.currentTarget.close(); };
// Enter ends the entry here; a song is begun with Generate.
$("options").onkeydown=(event)=>{ if(event.key==="Enter"&&event.target.matches("input")) { event.preventDefault(); event.currentTarget.close(); } };
for(const kind of ["input","change"]) $("form").addEventListener(kind,()=>showOptions());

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
  refreshBulkLabels();
  fitLanguageMenu();
  showSongSource(active?.options);
  showInputExport(active);
  showGenerationProgress();
  // Text that depends on state is set by the code that owns the state.
  if(lastInfo) showModelReadiness(lastInfo); else changeState(currentState);
  if(previewTask==="visuals") visualsTab?.show();
  else if(previewTask) {
    // Keep unsent input, focus and selection intact across a language change.
    translateDraft(previewTask);
    openTaskModels(previewTask,true);
  }
  showAudio(...audioView);
  showScore(score.wanted?"playing":"paused",score.position,score.model?.limit||0);
  drawTimeline();
  showLyrics();
  showCollections();
  showServiceLog();
  if(mode==="live") loadHistory();
  assistants?.show();
  localAi?.words();
  assistant?.words();
  languageProviders?.show();
  songWords?.words();
  showOptions();
  showSources();
}
$("language").onchange=()=>{ setLanguage($("language").value); renderText(); pets?.show(); };
// --- Bulk selection: checkboxes, Shift+click ranges and batch actions on the library list ---
const rendered=new Map();          // id -> song item of every row currently listed
const selection=new Map();         // id -> song item chosen by the user
let selecting=false;               // in this mode a row click toggles instead of opening
let selectAnchor=null;             // index of the last plain click, for Shift+click ranges

function resetRendered() { rendered.clear(); selectAnchor=null; }
function noteRendered(item) {
  rendered.set(item.id,item);
  if(selection.has(item.id)) selection.set(item.id,item);
}
function songRows() { return [...$("history-list").querySelectorAll("li.song")]; }
function selectedSongs() { return [...selection.values()]; }

function setSelecting(on) {
  selecting=on;
  if(!on) { selection.clear(); selectAnchor=null; }
  $("select-mode").setAttribute("aria-pressed",String(on));
  $("history-list").classList.toggle("selecting",on);
  $("bulk-bar").hidden=!on;
  syncSelectionUI();
}

function toggleSong(item, shift, row) {
  const rows=songRows();
  const index=rows.indexOf(row);
  if(shift && selectAnchor!==null && index>=0) {
    const [from,to]=selectAnchor<=index?[selectAnchor,index]:[index,selectAnchor];
    for(let i=from;i<=to;i++) {
      const listed=rendered.get(rows[i].dataset.session);
      if(listed) selection.set(listed.id,listed);
    }
  } else if(selection.has(item.id)) {
    selection.delete(item.id);
    selectAnchor=index;
  } else {
    selection.set(item.id,item);
    selectAnchor=index;
  }
  syncSelectionUI();
}

function syncSelectionUI() {
  // Songs that left the list (filter, sort or a new page) leave the choice with them.
  for(const id of [...selection.keys()]) if(!rendered.has(id)) selection.delete(id);
  for(const row of songRows()) {
    const on=selection.has(row.dataset.session);
    row.classList.toggle("selected",on);
    const check=row.querySelector(".song-check");
    if(check) check.checked=on;
  }
  updateBulkBar();
}

function updateBulkBar() {
  const songs=selectedSongs();
  $("bulk-count").textContent=t("library.selected_count",{n:songs.length});
  $("bulk-delete").textContent=t("library.delete_selected",{n:songs.length});
  $("bulk-delete").disabled=!songs.length;
  $("bulk-download").textContent=packing?t("library.packing"):t("library.download_selected",{n:songs.length});
  $("bulk-download").disabled=packing||!songs.length;
}

function refreshBulkLabels() { if(selecting) updateBulkBar(); }

// One ZIP in the format chosen beside the song's own download link.
let packing=false;
async function bulkDownload() {
  packing=true;
  updateBulkBar();
  try {
    const packed=await (await api("/api/archives",{ids:selectedSongs().map(item=>item.id),format:$("download-format").value})).json();
    const link=document.createElement("a");
    link.href=packed.url;
    link.download="ACE Music.zip";
    document.body.append(link);
    link.click();
    link.remove();
    if(packed.skipped) error(t("library.bulk_download_partial",{done:packed.songs,skipped:packed.skipped}));
  } catch(e) { error(e.message); }
  packing=false;
  updateBulkBar();
}

async function bulkDelete() {
  const songs=selectedSongs();
  // The service refuses a song that is still being made, so never offer it.
  const deletable=songs.filter(item=>item.orphaned||SETTLED.includes(item.status));
  let done=0;
  for(const item of deletable) if(await deleteSong(item.id)) done++;
  setSelecting(false);
  await loadHistory();
  const failed=songs.length-done;
  if(failed) error(t("library.bulk_delete_partial",{done,failed}));
}

$("select-mode").onclick=()=>setSelecting(!selecting);
$("bulk-exit").onclick=()=>setSelecting(false);
$("bulk-select-all").onclick=()=>{ for(const item of rendered.values()) selection.set(item.id,item); selectAnchor=null; syncSelectionUI(); };
$("bulk-deselect").onclick=()=>{ selection.clear(); selectAnchor=null; syncSelectionUI(); };
$("bulk-download").onclick=()=>bulkDownload();
$("bulk-delete").onclick=()=>{
  const songs=selectedSongs();
  if(!songs.length) return;
  $("delete-song-title").textContent=t("library.delete_selected",{n:songs.length});
  $("delete-song-message").textContent=t("library.bulk_delete_confirm",{n:songs.length});
  deleteDialog.dataset.source="bulk";
  deleteDialog.showModal();
};
$("history-list").addEventListener("click",(event)=>{
  if(!selecting) return;
  const row=event.target.closest?.("li.song");
  if(!row) return;
  if(!event.target.matches?.(".song-check")) event.preventDefault();
  event.stopPropagation();
  const item=rendered.get(row.dataset.session);
  if(item) toggleSong(item,event.shiftKey,row);
},true);
window.addEventListener("keydown",(event)=>{
  if(!selecting||document.querySelector("dialog[open]")) return;
  if(event.key==="Escape") setSelecting(false);
  else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="a") {
    if(event.target?.matches?.("input:not([type=checkbox]),textarea,select")||event.target?.isContentEditable) return;
    event.preventDefault();
    for(const item of rendered.values()) selection.set(item.id,item);
    selectAnchor=null;
    syncSelectionUI();
  }
});
// --- End bulk selection ---
// Before the page waits for the service, so that its button answers from the start.
// Spin: songs that keep coming, in a workspace of their own.
async function spinWorkspace() {
  const saved=stored("spin-workspace");
  const known=collections.workspaces.find((item)=>item.id===saved) || collections.workspaces.find((item)=>item.name==="Spin");
  if(known) return known.id;
  try { await changeLibrary("create_workspace",{name:"Spin"}); }
  catch { return ownWorkspace(); }   // a service reached through a tunnel keeps its library routes to itself
  const {id}=collections.workspaces.at(-1);
  store("spin-workspace",id);
  return id;
}
spin=new Spin({
  api:async(path,data)=>(await api(path,data)).json(),
  problem,
  ready:spinReady,
  paid:()=>lastInfo?.model==="acemusic-api",   // each song costs the listener money
  scores:()=>scoreCovers(),
  prepare:()=>{ secureAudioNotice(); player.initialize().catch((e)=>console.error(e)); },
  play:(version)=>{ autoplay=true; openVersion(version); loadHistory(); },
  left:()=>showSpinSongs().catch((e)=>console.error(e)),
  active:()=>active,
  playing:()=>player.requested,
  spectrum:()=>player.spectrum(),
  film:()=>import("/spin-film.js"),   // the shaders load with the first clip that is saved
  video:(song,choice,after)=>openFilm(song,choice,after),
  view:(stream)=>new SpinView(stream),
  toggle:()=>player.toggle().catch((e)=>error(e.message)),
  seek:(part)=>{ const bar=$("seek"); bar.value=part*bar.max; bar.oninput({target:bar}); },
  volume:$("volume"),
  rename:(id,title)=>updateSong(id,{title}).catch(()=>{ /* it keeps the start of its description */ }),
  quiet:1500,                         // someone choosing several things is not done after the first
  pause:()=>player.pause(),
  workspace:spinWorkspace,
  listed:(id)=>collections.playlists.some((item)=>item.songs.includes(id)),
  playlists:()=>collections.playlists,
  playlist:(id)=>collections.playlists.find((item)=>item.id===id)?.songs,
  score:(id)=>songScore(id,()=>{}),   // null while SheetSage2 is not installed: the page offers it
  rate:(id,rating)=>updateSong(id,{rating}),
  remove:deleteSong,
});

showAudio(...audioView);
drawTimeline();
secureAudioNotice();
// Asked for now; what it answers is shown at the end of this file, when everything is there to show it with.
const service=connectToModel();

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
  setDownloadFormat(["flac","mp3","wav","m4a","opus","ogg"].includes(saved) ? saved : "flac");
  // AAC needs an encoder this computer may not have; say why instead of failing on download.
  fetch("/api/export/formats").then((r)=>r.ok ? r.json() : null).then((reply)=>{
    for (const format of reply?.formats || []) {
      const option=$("download-format").querySelector(`option[value="${format.id}"]`);
      if (!option || format.available) continue;
      option.disabled=true;
      option.title=format.reason || "";
      if ($("download-format").value===format.id) setDownloadFormat("flac");
    }
  }).catch(()=>{});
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
// A song saved from the editor joins the library list.
document.addEventListener("library-changed",()=>{ void loadLibrary(); });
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
  if(active?.id===id && active.options?.upload) showUploadMetadata(active,body.abc,body.seconds);
  return body;
}
// "Cover" on the current song: show its score, transcribing it first when it has none.
async function showSongScore() {
  if(!active) return;
  const id=active.id;
  $("song-score").disabled=true;
  notice(t("cover.transcribing"));
  try {
    const result=await songScore(id,showSongScore);
    if(!result||active?.id!==id) return;
    rawABC=result.abc;
    if(result.source!=="song") scoreTranscribed=true;
    score.update(result.abc,true,false);
    error("");
    await coverSong();
  } catch(e) { error(e.message); }
  finally { showScoreActions(); }
}
async function coverSong() {
  await setReference({id:active.id,title:active.song.title});
  if(reference) writeNext();
}
$("song-score").onclick=()=>{
  if(!wholeSongModel()) return showSongScore();
  if(active) coverSong();
};
// Bring Create into view with its description ready to be written.
function writeNext() {
  const field=songWords.simple?$("idea"):$("form").elements.caption;
  $("sources").scrollIntoView({block:"nearest"});
  field.focus();
  field.select();
}
// "Remix" on the current song: its score becomes the reference, and the new style is written next.
$("song-remix").onclick=async()=>{
  if(!active) return;
  await setReference({id:active.id,title:active.song.title});
  if(!reference?.abc) return;
  $("reference-exact").checked=true;
  writeNext();
};
for(const [id,kind] of [["song-singer","voice"],["song-style","style"]]) $(id).onclick=()=>{
  if(!active) return;
  // A singer cannot follow a given score.
  if(kind==="voice"&&reference) dropSource("cover");
  takeSong(kind,{id:active.id,title:active.song?.title});
  writeNext();
};

// The songs a new one is made with: `reference` is covered, a clip of `singer` sings it and one of
// `style` gives its style. A chosen song is a card; what can still be chosen stands in the bar.
function sourceOf(kind) { return kind==="cover"?reference:sourceClips[kind]; }
// Clips are Flash's. A cover sings a given score, which the clip of a voice cannot come before.
function sourceUsable(kind) { return kind==="cover"?coverable():!wholeSongModel()&&!(kind==="voice"&&reference); }
function sourceNote(text) { $("source-note").textContent=text; }
function showSources() {
  for(const card of $("sources").querySelectorAll(".source")) {
    const {kind}=card.dataset, song=sourceOf(kind), entry=$("source-bar").querySelector(`[data-kind=${kind}]`);
    const usable=kind==="cover"?coverable():!wholeSongModel();
    card.hidden=!song||!usable;
    entry.hidden=Boolean(song)||!usable||(kind==="style"&&songWords?.simple);
    entry.firstElementChild.ariaDisabled=String(!sourceUsable(kind));
    if(!card.hidden) showSourceCard(card,kind,song);
  }
  $("source-bar").hidden=[...$("source-bar").children].every((entry)=>entry.hidden);
}
function showSourceCard(card,kind,song) {
  const cover=card.querySelector("img"), use=card.querySelector("select"), {length=song.seconds,uploaded}=song.card||{};
  const waiting=kind==="cover"&&!song.abc&&!song.direct;
  cover.hidden=!song.card?.cover;
  if(song.card?.cover) cover.src=song.card.cover;
  cover.onerror=()=>{ cover.hidden=true; };
  card.querySelector("b").textContent=song.title||song.id?.slice(0,8)||"";
  card.querySelector("small").textContent=waiting ? t("cover.transcribing") :
    [song.id&&t(uploaded?"library.uploaded":"history.title"),length&&clock(length)].filter(Boolean).join(" · ");
  use.value=kind;
  use.title=t(`source.${kind}.about`);
  for(const option of use.options) {
    // A score alone can only be covered, and a place that is taken is freed first.
    const to=option.value, usable=to==="cover"?coverable():!wholeSongModel()&&!(to==="voice"&&reference&&kind!=="cover");
    option.disabled=to!==kind&&(!song.id||!usable||Boolean(sourceOf(to)));
  }
  use.disabled=[...use.options].every((option)=>option.disabled||option.value===kind);
  passages[kind]?.show(song);
  describeSource(song);
}
// Which part of the song a singer or a style is taken from.
const passages=Object.fromEntries(["voice","style"].map((kind)=>[kind,
  new Passage($("sources").querySelector(`.source[data-kind=${kind}] .source-passage`),kind,{
    // Words that were typed belong to the earlier passage.
    changed() { sourceNote(""); if(kind==="voice") clearClipWords(); },
    hearing:()=>player.pause(),
    failed:(error)=>sourceNote(serverText(error.message)),
  })]));
// The cover and the length of a song that is known by its ID.
async function describeSource(song) {
  if(!song.id||song.card) return;
  song.card={};
  try {
    const {sessions}=await (await api(`/api/sessions?q=${song.id}&source=1`)).json(), row=sessions.find(({id})=>id===song.id);
    if(!row) return;
    song.title||=row.title;
    song.card={cover:row.cover,length:row.seconds,uploaded:Boolean(row.source?.upload)};
    showSources();
  } catch { /* its title is enough */ }
}
function takeSong(kind,song) {
  sourceNote("");
  if(kind==="cover") return setReference(song);
  sourceClips[kind]=song;
  if(kind==="voice") clearClipWords();
  showSources();
}
function dropSource(kind) {
  sourceNote("");
  if(kind==="cover") { reference=null; showReference(); return; }
  sourceClips[kind]=null;
  if(kind==="voice") clearClipWords();
  showSources();
}
// The same song for another use.
async function moveSource(kind,to) {
  const {id,title,card}=sourceOf(kind), song={id,title,card};
  dropSource(kind);
  await takeSong(to,song);
  // A song that could not be covered stays what it was.
  if(to==="cover"&&!reference) { sourceClips[kind]=song; showSources(); }
}
/** A song that is gone is not covered any more, and neither sings nor colours the new one. */
function forgetSource(id) { for(const kind of ["cover","voice","style"]) if(sourceOf(kind)?.id===id) dropSource(kind); }
function clearClipWords() {
  $("clip-words-row").hidden=true;
  $("clip-words").value="";
}
function chooseClips(options) {
  for(const kind of ["voice","style"]) sourceClips[kind]=options[kind]?{id:options[kind]}:null;
  $("clip-style-slot").checked=options.style_slot??true;
  $("clip-style-turn").checked=options.style_turn??false;
  clearClipWords();
  sourceNote("");
  // The song that is covered stays, and a singer cannot come with it.
  if(sourceClips.voice&&!sourceUsable("voice")) { sourceClips.voice=null; if(reference) sourceNote(t("clips.no_singer")); }
  showSources();
}
for(const card of $("sources").querySelectorAll(".source")) {
  const {kind}=card.dataset;
  card.querySelector("select").onchange=(event)=>moveSource(kind,event.target.value);
  card.querySelector(".source-clear").onclick=()=>dropSource(kind);
}
for(const entry of $("source-bar").children) {
  const {kind}=entry.dataset;
  entry.querySelector("summary").onclick=(event)=>{
    if(sourceUsable(kind)) return;
    event.preventDefault();
    sourceNote(t("clips.no_singer"));
  };
  entry.querySelector("[data-source=library]").onclick=()=>pickSong(kind);
  entry.querySelector("[data-source=upload]").onclick=()=>chooseFile(kind);
}
// The request's fields for the chosen clips, or null when one could not be prepared.
async function clipOptions() {
  if(preparingClips) return null;
  const options={}, {voice:singer,style:model}=sourceClips, voice=reference?"":singer?.id, style=model?.id;
  if(wholeSongModel()||(!voice&&!style)) return options;
  if(!formReady()) return null;
  const slot=$("clip-style-slot").checked, turn=$("clip-style-turn").checked;
  if(style&&!slot&&!turn) { sourceNote(t("clips.way")); return null; }
  preparingClips=true;
  showGenerate();
  try {
    if(voice) { await prepareClip(singer,"voice"); options.voice=voice; }
    if(style) { await prepareClip(model,"style"); Object.assign(options,{style,style_slot:slot,style_turn:turn}); }
    sourceNote("");
    return options;
  } catch(e) {
    // Without a lyrics recognizer the words of the clip have to be typed.
    if(/^Give the words sung/.test(e.message)) {
      $("clip-words-row").hidden=false;
      $("clip-words").focus();
    }
    sourceNote(serverText(e.message));
    return null;
  } finally {
    preparingClips=false;
    showGenerate();
  }
}
async function prepareClip(song,kind) {
  const path=`/api/sessions/${song.id}`, {start}=song, words=kind==="voice"?$("clip-words").value.trim():"";
  const made=(await (await api(`${path}/reference`)).json())[kind];
  // The clip there is will do, unless another passage was chosen since.
  const same=start===undefined||(start===null?!made?.chosen:Math.abs(made?.start-start)<.05);
  if(!words&&made&&same) return;
  if(kind==="voice") await prepareVocal(path,!words);
  sourceNote(t(`clips.preparing_${kind}`));
  const clips=await (await api(`${path}/reference`,{kind,...(start==null?{}:{start}),...(words?{lyrics:words}:{})})).json();
  song.made=clips[kind];
  showSources();
}
async function prepareVocal(path,words) {
  const read=async()=>(await api(`${path}/stems`)).json();
  const wait=async(running)=>{
    let state=await read();
    for(;running(state);state=await steady(read)) await new Promise((done)=>setTimeout(done,1000));
    return state;
  };
  const vocal=(state)=>(state.stems||[]).find((stem)=>!stem.derived&&/^(vocal|singing|lead)/.test(stem.name));
  const model=(list,usual)=>{
    const usable=Object.keys(list||{}).filter((id)=>list[id].available);
    return usable.includes(usual)?usual:usable[0];
  };
  let state=await read();
  if(state.status==="running"||!vocal(state)) {
    sourceNote(t("clips.separating"));
    if(state.status!=="running") {
      const separator=model(state.models,"htdemucs");
      if(!separator) throw new Error(t("clips.no_separator"));
      await api(`${path}/stems`,{model:separator});
    }
    state=await wait((now)=>now.status==="running");
    const failed=state.last_attempt||(state.status!=="complete"&&state);
    if(failed) throw new Error(failed.error||t("clips.no_vocal"));
  }
  const track=vocal(state), recognizer=model(state.tools?.asr,"qwen3-asr");
  if(!track) throw new Error(t("clips.no_vocal"));
  // Without a recognizer the service names the passage whose words it needs.
  if(!words||track.lyrics||!recognizer) return;
  sourceNote(t("clips.reading"));
  await api(`${path}/stems/${track.name}/lyrics`,{model:recognizer});
  state=await wait((now)=>now.job?.status==="running");
  if(state.job?.status!=="complete") throw new Error(state.job?.error||t("clips.no_vocal"));
}
function showSpeed() {
  const bpm=scoreTempo(reference?.abc||""), speed=Number($("reference-speed").value), asked=coverTempo();
  $("reference-speed-row").hidden=!bpm;
  if(asked&&Math.round(asked)!==Math.round(bpm)) { $("reference-speed-text").textContent=`${Math.round(bpm)} → ${Math.round(asked)} BPM`; return; }
  $("reference-speed-text").textContent=`${speed}% · ${speed===100?"":`${Math.round(bpm)} → `}${Math.round(bpm*speed/100)} BPM`;
}
$("reference-speed").oninput=showSpeed;
// A tempo in the description or in the plan is the cover's.
$("form").addEventListener("input",()=>{ if(reference?.abc) showSpeed(); });
// The song that is covered, and what of the form depends on it.
function showReference() {
  const plan=$("form").elements.yue2_cot;
  const group=$("yue2-plan");
  const cover=lastInfo?.model==="yue2" && Boolean(reference);
  // A reference supplies ABC. Preserve the choice for original songs on removal.
  if(cover && !$("yue2-direct").disabled) {
    group.dataset.original=plan.value;
    plan.value="melody";
  } else if(!cover && $("yue2-direct").disabled) {
    plan.value=group.dataset.original;
  }
  $("yue2-direct").disabled=cover;
  showOutput();
  // Only a cover that follows a score can move it to another voice's register.
  $("reference-voice-row").hidden=!reference?.abc;
  $("reference-remix").hidden=!reference?.abc||!flashModel();
  if(!reference) {
    $("reference-voice").value="0";
    $("reference-speed").value="100";
    $("reference-chords").value="1";
    $("reference-exact").checked=$("reference-quiet").checked=false;
  }
  showSpeed();
  // A score can be pasted for the models that cover a score; 1.5 covers the audio itself.
  $("reference-paste").hidden=!scoreCovers();
  // A score-based reference stays with the page: a reload keeps it without transcribing or
  // pasting it again.
  if(reference?.abc&&!reference.direct) {
    store("reference",JSON.stringify({model:lastInfo?.model||"flash",id:reference.id??null,
      title:reference.title,abc:reference.abc,seconds:reference.seconds,lyrics:reference.lyrics}));
  } else if(!reference) {
    try { localStorage.removeItem("reference"); } catch { /* storage can be unavailable */ }
  }
  if(reference&&!wholeSongModel()) sourceClips.voice=null;
  showSources();
  showGenerate();
}
// Whether this model makes a cover from a score (Flash, YuE2 and the online V1.1) rather than from audio.
function scoreCovers(info=lastInfo) {
  if(info?.model==="acemusic-api") return info.supports_score===true;
  return !["ace-step-1.5","ace-step-1.0","audiocpp"].includes(info?.model);
}
// Whether it can make a cover at all.
function coverable(info=lastInfo) { return info?.model==="ace-step-1.5"||scoreCovers(info); }
// Spin asks for one song after another in words, which Flash and the online models follow.
function spinReady() { return modelReady&&(!wholeSongModel()||onlineModel()); }
function flashModel() {
  return (lastInfo?.model||"flash")==="flash";
}
// The reference kept from the last visit, if it was chosen for this model.
function savedReference(model,info={model}) {
  if(!scoreCovers(info)) return null;
  try {
    const saved=JSON.parse(stored("reference")||"null");
    if(saved?.model===(model||"flash")&&saved.abc&&Number.isFinite(saved.seconds)) {
      return {id:saved.id,title:saved.title,abc:saved.abc,seconds:saved.seconds,lyrics:saved.lyrics,direct:false};
    }
  } catch { /* an unreadable entry is dropped */ }
  return null;
}
// A score written or pasted by the listener: the cover lasts as long as the score plays.
function useScore(source, title) {
  const model=inspectABC(source,true);
  if(!model?.bars||!model.limit) throw new Error(t("score.unparsed"));
  reference={id:null,title,abc:source.trim(),seconds:Math.round(model.limit*100)/100,direct:false};
  showReference();
}
$("reference-paste").onclick=()=>{
  $("abc-paste").value=reference?.abc||"";
  $("abc-paste-error").textContent="";
  $("abc-dialog").showModal();
  $("abc-paste").focus();
};
$("abc-paste-cancel").onclick=()=>$("abc-dialog").close();
$("abc-paste-use").onclick=()=>{
  const source=$("abc-paste").value;
  // The score of a library song keeps the song's name until it is edited.
  const title=reference?.abc&&reference.abc.trim()===source.trim() ? reference.title :
    reference?.id ? `${reference.title} *` : t("reference.pasted");
  try {
    useScore(source,title);
    $("abc-dialog").close();
  } catch(e) { $("abc-paste-error").textContent=e.message; }
};
async function setReference(song) {
  if(!coverable()) return;
  const selected={...song,abc:"",direct:lastInfo?.model==="ace-step-1.5"};
  reference=selected;
  showReference();
  try {
    if(!selected.direct) {
      const result=await songScore(song.id,()=>setReference(song));
      if(reference!==selected) return;
      if(!result) { reference=null; showReference(); return; }
      selected.abc=result.abc;
      selected.seconds=result.seconds;
    }
    // A late transcription or lyrics lookup must not overwrite a newer choice.
    const details=await api(`/api/sessions/${song.id}`).then((response)=>response.json()).catch(()=>null);
    if(reference!==selected) return;
    selected.lyrics=details?.options?.lyrics||"";
    songWords?.covered(selected.lyrics);
    showReference();
  } catch(e) {
    if(reference!==selected) return;
    reference=null;
    showReference();
    sourceNote(serverText(e.message));
  }
}
// Choose a song of the library for one of the uses.
let pickTimer, pickFor="cover";
async function listSongs() {
  const params=new URLSearchParams({q:$("song-picker-query").value.trim(),offset:0,sort:"newest",kind:"music"});
  try {
    const {sessions}=await (await api(`/api/sessions?${params}`)).json();
    const songs=sessions.filter((song)=>!song.media&&song.status==="complete");
    $("song-picker-list").replaceChildren(...songs.map((song)=>{
      const item=document.createElement("li"), button=document.createElement("button"), cover=document.createElement("img"), name=document.createElement("b"), note=document.createElement("small");
      button.type="button"; cover.src=song.cover; cover.alt=""; cover.loading="lazy";
      name.textContent=song.title; name.dir="auto"; note.textContent=song.caption||""; note.dir="auto";
      button.append(cover,name,note);
      button.onclick=()=>{ $("song-picker").close(); takeSong(pickFor,{id:song.id,title:song.title}); };
      item.append(button);
      return item;
    }));
    if(!songs.length) { const none=document.createElement("li"); none.textContent=t("history.empty"); $("song-picker-list").append(none); }
  } catch(e) { $("song-picker").close(); error(e.message); }
}
function pickSong(kind) {
  pickFor=kind;
  $("song-picker-query").value="";
  $("song-picker-list").replaceChildren();
  $("song-picker").showModal();
  listSongs();
}
$("song-picker-query").oninput=()=>{ clearTimeout(pickTimer); pickTimer=setTimeout(listSongs,200); };
$("song-picker-close").onclick=()=>$("song-picker").close();
$("song-picker").onclick=(event)=>{ if(event.target===$("song-picker")) $("song-picker").close(); };
// Choose a file instead of dragging one in: iOS Safari and other touch browsers have no drag & drop.
function chooseFile(kind) {
  $("source-file").dataset.kind=kind;
  $("source-file").click();
}
$("source-file").onchange=(e)=>{
  const file=e.target.files[0];
  e.target.value="";
  if(file) return uploadSource($("source-file").dataset.kind,file);
};
const isAudio=(file)=>file.type.startsWith("audio/")||/\.(mp3|wav|flac|m4a|ogg|opus|aac)$/i.test(file.name);
// Add an audio file to the library; the new song comes back.
async function uploadAudio(file) {
  const response=await fetch("/api/library/upload",{method:"POST",body:file,headers:{
    "Content-Type":file.type||"application/octet-stream","X-Filename":encodeURIComponent(file.name),
    "X-Workspace":encodeURIComponent(ownWorkspace()||"default")}});
  if(!response.ok) throw new Error((await response.json().catch(()=>({}))).error||t("error.request",{status:response.status}));
  return response.json();
}
let uploadingSource=false;
async function uploadSource(kind,file) {
  if(uploadingSource) return;
  uploadingSource=true;
  sourceNote(t("library.uploading",{name:file.name}));
  try {
    const version=await uploadAudio(file);
    loadHistory();
    await takeSong(kind,{id:version.id,title:version.song?.title||file.name});
  } catch(err) { sourceNote(serverText(err.message)); }
  finally { uploadingSource=false; }
}
// A song dropped on a card or on an entry of the bar is taken for its use, and covered elsewhere.
function dropPlace(event) {
  const place=event.target.closest("[data-kind]"), kind=place?.dataset.kind;
  if(place) return sourceUsable(kind)?{place,kind}:null;
  return coverable()?{place:$("sources"),kind:"cover"}:null;
}
const leaveSources=()=>{ for(const place of [$("sources"),...$("sources").querySelectorAll("[data-over]")]) delete place.dataset.over; };
$("sources").addEventListener("dragover",(e)=>{
  const {types}=e.dataTransfer, to=dropPlace(e);
  if(!to||(!types.includes(SONG_TYPE)&&!types.includes("Files"))) return;
  e.preventDefault();
  if(to.place.dataset.over) return;
  leaveSources();
  to.place.dataset.over="true";
});
$("sources").addEventListener("dragleave",leaveSources);
$("sources").addEventListener("drop",async(e)=>{
  const to=dropPlace(e), data=e.dataTransfer.getData(SONG_TYPE);
  leaveSources();
  if(!to) return;
  // A library drag can also carry its cover image. Claim only the files taken here: audio is
  // uploaded, a score (.abc) is covered as written. Anything else, such as generation inputs, is
  // left to the page's importer.
  if(data) {
    e.preventDefault();
    const {id,title}=JSON.parse(data);
    takeSong(to.kind,{id,title});
    return;
  }
  const file=e.dataTransfer.files[0];
  if(!file) return;
  if(isAudio(file)) {
    e.preventDefault();
    uploadSource(to.kind,file);
    return;
  }
  if(!/\.abc$/i.test(file.name)||!scoreCovers()) return;
  e.preventDefault();
  try {
    if(file.size>2_000_000) throw new Error(t("score.too_large"));
    useScore(await file.text(),file.name.replace(/\.abc$/i,""));
  } catch(err) { sourceNote(serverText(err.message)); }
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
    const version=await uploadAudio(file);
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
const stepRecipe=()=>({
  step_lm:$("launch-step-lm").value,
  step_vae:$("launch-step-vae").value,
  step_dit:($("launch-step-size").value==="4B"?"xl-":"")+$("launch-step-variant").value,
});
function showGenerationModel(found) {
  const model=$("launch-model");
  model.value=found.model||"flash";
  const dit=found.step_dit||found.saved?.step_dit||"xl-sft";
  $("launch-step-lm").value=found.step_lm||found.saved?.step_lm||"4B";
  $("launch-step-vae").value=found.step_vae||found.saved?.step_vae||"official";
  $("launch-step-size").value=dit.startsWith("xl-")?"4B":"2B";
  $("launch-step-variant").value=dit.endsWith("turbo")?"turbo":"sft";
  const update=()=>{
    const step=model.value==="ace-step-1.5";
    $("launch-step").hidden=!step;
    const native=model.value==="yue2";
    const step10=model.value==="ace-step-1.0";
    $("launch-step10").hidden=!step10;
    $("step10-install").hidden=DESKTOP_CLIENT||found.step10_ready;
    $("launch-native").hidden=!native;
    $("native-install").hidden=DESKTOP_CLIENT||found.yue2_ready;
    $("launch-flash").hidden=step||native||step10||["audiocpp","acemusic-api"].includes(model.value);
    const note=$("directories-note");
    if(note.dataset.i18n!=="settings.upstream") {
      if(model.value==="audiocpp") {
        delete note.dataset.i18n;
        note.textContent="audio.cpp · "+$("audio-recipe").value;
      } else if(model.value==="acemusic-api") {
        delete note.dataset.i18n;
        note.textContent=t("online.songs");
      } else if(step||native||step10) {
        delete note.dataset.i18n;
        note.textContent=step10?"ACE-Step 1.0 · step10/":native?"YuE2 · yue2/ + yue2/vae/":"ACE-Step 1.5 · step15/";
      } else {
        note.dataset.i18n="settings.hint";
        note.textContent=t("settings.hint");
      }
    }
    const recipe=stepRecipe();
    const command=$("step-install");
    command.hidden=DESKTOP_CLIENT || (found.model===model.value &&
      recipe.step_lm===found.step_lm && recipe.step_dit===found.step_dit && recipe.step_vae===(found.step_vae||"official"));
    command.textContent=`acemusic setup --model ace-step-1.5 --step-lm ${recipe.step_lm} --step-dit ${recipe.step_dit}`;
    if(recipe.step_vae==="scragvae") command.textContent+=" --step-vae scragvae";
  };
  // Mirror the native radio group into the same launch value used for saving and Setup.
  for (const radio of document.querySelectorAll('input[name="generation-model"]')) {
    radio.checked=radio.value===model.value;
    radio.disabled=found.model_source==="cli";
    radio.onchange=()=>{
      if (!radio.checked) return;
      model.value=radio.value;
      update();
    };
  }
  for (const input of [model,...$("launch-step").querySelectorAll("select")]) {
    input.disabled=found.model_source==="cli";
    input.onchange=update;
  }
  update();
}
const showLaunch=(found)=>{
  launchPlan=found;
  if (found.lora_error) error(t("lora.failed")+" "+found.lora_error);
  if (found.model_restored) {
    const log = found.log ? " " + t("model.failed.log", {path: found.log}) : "";
    error(t("model.restored") + log);
  }
  showGenerationModel(found);
  serviceLog=found.log||null;
  showServiceLog();
  // Shown before the log and the launch were known.
  if(lastInfo?.readiness==="failed"||lastInfo?.smaller) showModelReadiness(lastInfo);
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
  const shared={loop_depth:depth};
  const model=$("launch-model");
  if (!model.disabled && model.value) {
    shared.model=model.value;
    if(model.value==="audiocpp") {
      return {mode:"auto",...launchPlan.saved,...shared,audiocpp:$("audio-recipe").value,
        audiocpp_version:$("audio-build").value};
    }
    if (["yue2","ace-step-1.0","acemusic-api"].includes(model.value)) return {mode:"auto",...launchPlan.saved,...shared};
    if (model.value==="ace-step-1.5") {
      // Flash tuning remains untouched while the other family is active.
      return {mode:"auto",...launchPlan.saved,...shared,...stepRecipe()};
    }
  }
  if (!launchPlan.recommended) return {...launchPlan.saved,mode:launchPlan.mode,...shared};
  const chosen=launchMode()||"auto";
  if (chosen!=="manual") return {mode:chosen,...shared};
  // Saving replaces the whole launch object. Keep manual settings that
  // have no controls here, including an explicit false for the drafter.
  const manual={mode:"manual",...shared,staged:$("launch-staged").value==="true"};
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
  const precision=info.lm_precision||info.flash_precision||applied.precision?.toUpperCase();
  add("settings.runtime.precision",precision);
  const model=generationModel(info);
  if(model) add("settings.generation_model",model.label);
  if(info.model==="ace-step-1.5") add("settings.precision",info.step_lm);
  if(!wholeSongModel()) add("settings.loop_depth",found.loop_depth ?? info.loop_depth);
  // The options the service runs with say what this start did, also when nothing was planned.
  const staged=runtimeConfig?.staged!=null ? runtimeConfig.staged==="true" : applied.staged;
  if (["yue2","ace-step-1.5","ace-step-1.0"].includes(info.model)) add("settings.generation",
    options.streaming ? [t("profile.whole"),t("compose.streaming")].join(" / ") : t("profile.whole"));
  else if (staged!=null) add("settings.generation",t(staged ? "settings.staged.short" : "settings.streamed.short"));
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
// Builds are managed independently of ACE Music. Never select a newly
// installed engine automatically or change the backend on an inventory refresh.
async function showAudioEngines(launch) {
  const engine=$("audio-backend"), recipe=$("audio-recipe"), build=$("audio-build");
  const model=$("launch-model");
  if(!launch) return;
  const inventory=await (await api("/api/models/installed")).json();
  const {versions=[],models={},supported={},recommended}=inventory.audiocpp||{};
  const version=build.value||launch.audiocpp_version||launch.saved?.audiocpp_version||recommended;
  function listRecipes() {
    const selection=recipe.value||launch.audiocpp||launch.saved?.audiocpp;
    const available=supported[build.value]||[];
    recipe.replaceChildren();
    for(const kind of ["music","tts","sfx"]) {
      const group=document.createElement("optgroup");
      group.label=t("task."+kind);
      for(const id of available) {
        if(kind===models[id]) group.append(new Option(id,id));
      }
      if(group.childElementCount) recipe.append(group);
    }
    if(available.includes(selection)) recipe.value=selection;
  }
  build.replaceChildren();
  for(const id of versions) {
    build.add(new Option(id===recommended?id+" · "+t("settings.runtime.mode.auto"):id,id));
  }
  build.value=versions.includes("external")?"external":version;
  engine.value=model.value==="audiocpp"?"audiocpp":"auto";
  engine.disabled=recipe.disabled=build.disabled=launch.model_source==="cli";
  function changeEngine() {
    const custom=engine.value==="audiocpp";
    const available=Boolean(recipe.value&&build.value);
    $("audio-missing").hidden=!custom||available;
    $("audio-guide").hidden=!custom;
    $("audio-recipe-row").hidden=!custom||!recipe.value;
    $("audio-builds").hidden=!custom||!versions.length;
    for(const element of document.querySelectorAll("#model-picker-label,.model-picker,.model-guide")) {
      element.hidden=custom;
    }
    if(custom) model.value="audiocpp";
    else if(model.value==="audiocpp") model.value="flash";
    for(const radio of document.querySelectorAll('input[name="generation-model"]')) radio.checked=radio.value===model.value;
    model.onchange();
  }
  listRecipes();
  build.onchange=()=>{
    listRecipes();
    changeEngine();
  };
  recipe.onchange=()=>model.onchange();
  engine.onchange=changeEngine;
  changeEngine();
}

let pictureVersions;
async function showPictureVersions() {
  const {Versions}=await import("/pictures.js");
  pictureVersions ||= new Versions({api});
  await pictureVersions.refresh();
}

setupReport();
const assistants=new Assistants({api, open(){ openSettings("assistants"); }});
service.then(()=>assistants.offer()).catch(()=>{ /* an older service: nothing to offer */ });
let projects;
// The language model, which the assistant and the song form use.
const localAi=new LocalAi({api});
const songOf=async(id)=>(await api(`/api/sessions/${id}`)).json();
/** How many seconds a finished song has, as the library knows it. */
async function songLength(id) {
  const {song}=await songOf(id), {sessions}=await (await api(`/api/sessions?${new URLSearchParams({q:song.title})}`)).json();
  const found=sessions.find((one)=>one.id===id);
  return ["complete","stopped"].includes(found?.status) ? found.seconds : 0;
}
/** Leave the editor and Spin for a song, and do something with it. */
const withSong=(work)=>async(id)=>{
  try {
    if(projects?.project && !await projects.close()) return;
    if(!spin.view.hidden) spin.view.close();
    await work(await songOf(id));
  } catch(e) { if(e.status===404) songGone(id); else error(e.message); }
};
const typingElsewhere=()=>Boolean(document.activeElement?.closest("input,textarea,select,[contenteditable]")&&!document.activeElement.closest("#helper"));
const assistant=new Assistant({api, models:localAi,
  settings(){ openSettings("assistants"); },
  sight:()=>({...projects?.project?projects.told():{},song:active?.id||""}),
  current:()=>active?.song?{id:active.id,title:active.song.title}:null,
  play:playSong, playing:(id)=>active?.id===id&&player.requested, length:songLength,
  song:withSong((song)=>openVersion(song)), stems:withSong(openStems), project:(id)=>openProject(id),
  async pictures(id){ try { await openPictures(await songOf(id)); } catch(e) { error(e.message); } },
  film:(id,title)=>showMedia({media:"film",song:{id},title,updated:Date.now()/1000}),
  async made(songs,pictured){
    const id=active?.id;
    try {
      // The open song is shown as it is now, unless it is heard or somebody writes.
      if(songs.includes(id)&&!typingElsewhere()&&!player.requested) { const song=await songOf(id); if(active?.id===id) openVersion(song); }
      if(pictured.includes(id)) await coverChanged(id); else loadHistory();
    } catch(e) { error(e.message); }
  },
  async upload(file){
    if(!isAudio(file)) throw new Error(t("helper.attach.audio"));
    const version=await uploadAudio(file);
    loadHistory();
    return {id:version.id,title:version.song?.title||file.name};
  },
  async restarted(){
    try {
      showModelReadiness(await (await api("/api/info")).json());
      if(!modelReady) void waitForModel();
      await loadLaunch();
    } catch { /* what became of the service is told where it was lost */ }
  },
  // What somebody writes, hears or looks at is not taken away.
  free:()=>!typingElsewhere()&&!player.requested&&!projects?.playback?.playing&&!document.querySelector("dialog[open]")&&spin.view.hidden});
$("helper-open").onclick=()=>assistant.toggle();
songWords=new SongWords({
  ask:async(path,data)=>(await api(path,data)).json(), helper:localAi,
  changed(){ showSources(); showGenerate(); showSpeed(); },
  tempo:()=>scoreTempo(reference?.abc||""),
  add() {
    if(!DESKTOP_CLIENT) { openSettings("assistants"); return; }
    const {caption,lyrics,seed}=$("form").elements;
    storeDraft(lastInfo?.audio_kind||"music",caption.value,lyrics.value,seed.value);
    location.assign("/__desktop/setup?task=write");
  }});
if(lastInfo) wordsFor(lastInfo);
setupPrompts(songWords);
// A video provider and one of language models can have the same key, so each hears of the other.
const providers=new Providers({ask:async(path,body)=>(await api(path,body)).json(), close(){ $("settings-dialog").close(); },
  changed:()=>languageProviders.again(), both:(id)=>languageProviders.both(id)});
const languageProviders=new LanguageProviders({ask:async(path,body)=>(await api(path,body)).json(), helper:localAi,
  shared:(id)=>providers.list?.find((one)=>one.id===id), changed:()=>providers.again()});
// The keys of online models are entered in Settings alone. Answers once Settings are closed.
function openProviders(model) {
  return new Promise((done)=>{
    providers.want(model,done);
    openSettings("providers");
  });
}
$("settings-dialog").addEventListener("close",()=>{ const {done}=providers; providers.leave(); languageProviders.leave(); $("providers-local").hidden=true; done?.(); showStart(true); });
const settingsTabs=[...document.querySelectorAll("[data-settings]")];
function showSettingsPane(name) {
  for(const tab of settingsTabs) {
    const on=tab.dataset.settings===name;
    tab.setAttribute("aria-selected",String(on));
    tab.tabIndex=on?0:-1;
    $("settings-"+tab.dataset.settings).hidden=!on;
    if(on) tab.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  $("settings-dialog").querySelector(".settings-body").scrollTop=0;
  // Only these two are saved with a restart; everything else applies at once.
  document.querySelector(".settings-foot").hidden=!["models","storage"].includes(name);
  if(["feedback","about"].includes(name)) showLogs();
  if(name==="assistants") {
    providers.know();
    for(const one of [localAi,languageProviders,assistants]) one.refresh().catch(failure=>error(failure.message));
  }
  if(name==="providers") providers.refresh();
}
stepThrough(settingsTabs,(tab)=>showSettingsPane(tab.dataset.settings));
stepThrough(optionTabs,(tab)=>showOptionPane(tab.dataset.options));
// The groups of a window: a click, or the arrow keys.
function stepThrough(tabs,show) {
  for(const tab of tabs) {
    tab.onclick=()=>show(tab);
    tab.onkeydown=(event)=>{
      const step={ArrowDown:1,ArrowUp:-1,ArrowRight:1,ArrowLeft:-1}[event.key];
      if(!step) return;
      event.preventDefault();
      const seen=tabs.filter((one)=>!one.hidden), next=seen[(seen.indexOf(tab)+step+seen.length)%seen.length];
      show(next); next.focus();
    };
  }
}
showSettingsPane("general");
const showDownloadSource=()=>api("/api/downloads").then((response)=>response.json()).then(({source})=>{ $("download-source").value=source; }).catch((failure)=>error(failure.message));
$("download-source").onchange=(event)=>api("/api/downloads",{source:event.target.value}).catch((failure)=>{ error(failure.message); showDownloadSource(); });
$("settings-open").onclick=()=>openSettings();
/** Open Settings at this group, or at the one that was seen last, which is filled again too. */
function openSettings(name=settingsTabs.find((tab)=>tab.getAttribute("aria-selected")==="true").dataset.settings) {
  $("settings-dialog").showModal();
  pets?.show();
  showDownloadSource();
  refreshRuntime();
  showAudioEngines(launchPlan).catch(failure=>error(failure.message));
  showPictureVersions().catch(failure=>error(failure.message));
  showSettingsPane(name);
}
// The desktop client opens the page with ?client=desktop; only there is there a tray.
if (new URLSearchParams(location.search).get("client")==="desktop") {
  $("cover-model-command").hidden=true;
  $("cover-model-setup").hidden=false;
  $("cover-model-setup").onclick=()=>location.assign("/__desktop/setup?add=sheet");
  $("model-setup-row").hidden=false;
  $("model-setup").onclick=()=>{
    const family=$("launch-model").value;
    if(family==="audiocpp") return location.assign("/__desktop/setup");
    const choice=family==="ace-step-1.0" ? {add:"step10"} : family==="yue2" ? {add:"yue2"} : family==="ace-step-1.5" ? stepRecipe() : {add:"flash"};
    location.assign("/__desktop/setup?"+new URLSearchParams(choice));
  };
  api("/api/desktop").then((response)=>response.json()).then((desktop)=>{
    $("minimized-look").value=desktop.minimized;
    savedPet=desktop.pet;
    pets?.set(savedPet);
    $("desktop-settings").hidden=false;
  }).catch(()=>{});
  $("minimized-look").onchange=(event)=>api("/api/desktop",{minimized:event.target.value}).catch((failure)=>error(failure.message));
  // The client asks first when a song is being made, then ends the service, the models and itself.
  $("quit-all").onclick=()=>location.assign("/__desktop/quit");
  // "Settings…" in the client's menus.
  window.addEventListener("desktop-settings",()=>{ if(!$("settings-dialog").open) $("settings-open").click(); });
  $("bar-mini").hidden=false;
  $("bar-mini").onclick=()=>location.assign("/__desktop/mini?look=player");
  import("/desktop-mini.js").then(({startMini,beat,startPet,rhythmOf})=>{
    pets=startPet({$,t,locale:()=>document.documentElement.lang||undefined,styles:()=>Promise.all(["/pets.css","/pet-card.css"].map((path)=>api(path).then((response)=>response.text()))).then((parts)=>parts.join("\n")),still:()=>motion.checked,
      songs:async()=>{
        const songs=[];
        for(let more=true; more&&songs.length<200;) {
          const page=await (await api(`/api/sessions?kind=music&offset=${songs.length}`)).json();
          songs.push(...page.sessions);
          more=page.more&&page.sessions.length>0;
        }
        return songs;
      },
      save:(pet)=>api("/api/desktop",{pet}).then((response)=>response.json()).then((desktop)=>desktop.pet).catch((failure)=>{ error(failure.message); throw failure; })});
    pets.set(savedPet);
    mini=startMini({
      ask:(address)=>location.assign(address), listen:rhythmOf,
      read:()=>{
        const [,position,frontier]=audioView, {current,total}=active?.progress||{};
        return {
          song:active?.id, title:$("bar-title").textContent, cover:$("bar-cover-play").hidden?"":$("bar-cover").getAttribute("src"),
          playing:player.requested, state:$("audio-state").textContent, line:player.requested?timedLyrics.words(position):"", beat:beat(player.spectrum()),
          position, at:player.requested ? Date.now() : 0, length:Math.max(frontier,storedLength),
          sound:Math.round(48000*frontier), whole:player.finished, status:currentState, part:total>0?Math.min(1,current/total):null,
          ready:!$("play").disabled, previous:!$("previous").disabled, next:!$("next").disabled,
          pet:pets.pet, liked:active?.song?.rating>0,
        };
      },
      act:{
        toggle:()=>$("play").click(), previous:()=>$("previous").click(), next:()=>$("next").click(),
        seek:(seconds)=>player.seek(Number(seconds)||0),
        pet:()=>pets.born().then(()=>mini.send(),()=>{}),
      },
    });
    // The look may have been changed in the small window itself.
    window.addEventListener("focus",()=>api("/api/desktop").then((response)=>response.json()).then((desktop)=>{ $("minimized-look").value=desktop.minimized; }).catch(()=>{}));
  }).catch((failure)=>console.warn("The small window is not available",failure));
}
$("settings-close").onclick=()=>$("settings-dialog").close();

// Whether a newer ACE Music is published (/api/update, which asks GitHub only when told to).
// In a browser the page asks once per service start and offers the release page. The desktop
// client checks at its own start and installs from a native dialog: there "Check now" opens
// /__desktop/update, which the client intercepts instead of loading.
const DESKTOP_CLIENT=new URLSearchParams(location.search).get("client")==="desktop";
$("setup-elsewhere").hidden=DESKTOP_CLIENT;
const UPDATE_LATER_MS=24*3600*1000;
function showUpdateStatus(state) {
  $("update-auto").checked=Boolean(state.auto);
  // Only the desktop client can install by itself; a browser is offered the release page.
  $("update-download-row").hidden=!DESKTOP_CLIENT;
  $("update-download").checked=Boolean(state.auto_download);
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
service.then(()=>api("/api/update")).then((response)=>response.json()).then(async(state)=>{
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
$("update-download").onchange=async(event)=>{
  try { showUpdateStatus(await (await api("/api/update",{auto_download:event.target.checked})).json()); }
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
service.then(()=>api("/api/settings")).then((response)=>response.json()).then((directories)=>{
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
async function loadLaunch() {
  const launch=await (await api("/api/launch")).json();
  showLaunch(launch);
  if($("settings-dialog").open) await showAudioEngines(launch);
}
service.then(loadLaunch).catch(()=>{});
$("save-directories").onclick=async()=>{
  // The service takes any positive share and size; the fields hold them to what vLLM accepts.
  if ($("launch-model").value==="flash" && launchMode()==="manual" && !$("launch-vllm").hidden) {
    for (const field of [$("launch-gpu_memory_utilization"),$("launch-kv_cache_mib")]) if (!field.reportValidity()) return;
  }
  const launch=launchChoices();
  if(launch?.model==="audiocpp" && (!launch.audiocpp||!launch.audiocpp_version)) {
    showSettingsPane("models");
    $("audio-engine").open=true;
    $("audio-missing").hidden=false;
    return;
  }
  if (launch) {
    // Adapter changes are explicit in the LoRA dialog. The service preserves
    // the active adapter for this model and clears it when switching models.
    delete launch.lora;
    delete launch.lora_scale;
  }
  try {
    await api("/api/settings",{models:$("models-directory").value.trim(),audio:$("audio-directory").value.trim(),launch});
  } catch (failure) {
    $("directories-note").textContent=serverText(failure.message);
    return;
  }
  $("save-directories").disabled=true;
  // Launch choices are read when the service starts: this restart is what applies them.
  $("directories-note").textContent=t(launch ? "settings.launch.saved" : "settings.restarting");
  reloadAfterRestart();
};

// Keep the draft in this tab only, for one restart. A score or a reference
// tied to the previous model must not be submitted to the next one.
function reloadAfterRestart({waitForLoRA=false}={}) {
  let failedOnce=false;
  const wait=setInterval(async()=>{
    const answer=await fetch("/api/settings").catch(()=>null);
    if (!answer?.ok || !(await answer.json()).models) return;
    // The listener returns before the weights are ready. A failed switch can
    // restart it a second time to restore the previous adapter.
    if (waitForLoRA) {
      const info=await fetch("/api/info").then(response=>response.json()).catch(()=>null);
      if (!info || info.readiness==="warming") return;
      if (info.readiness==="failed" && !failedOnce) {
        failedOnce=true;
        return;
      }
    }
    clearInterval(wait);
    const {caption,lyrics,seed}=$("form").elements;
    try {
      sessionStorage.setItem(draftKey+"-"+(draftTask||"music"),JSON.stringify({caption:caption.value,lyrics:lyrics.value,seed:seed.value}));
    } catch { /* The restart still works without storage. */ }
    window.location.reload();
  },1500);
}

// Stopping the service from the page, for people who never open a terminal. The desktop
// client has "Quit completely" in the General settings, in its menus and in the tray.
if (new URLSearchParams(location.search).get("client")==="desktop") $("service-settings").hidden=true;
$("stop-service").onclick=async()=>{
  if (!await confirmed(t("settings.stop.confirm"))) return;
  $("stop-service").disabled=true;
  try {
    await api("/api/shutdown",{});
  } catch (failure) {
    $("stop-service").disabled=false;
    error(failure.message);
    return;
  }
  $("settings-dialog").close();
  // Nothing on the page works without the service, so this notice stays until a reload.
  $("stopped-dialog").addEventListener("cancel",(event)=>event.preventDefault());
  $("stopped-dialog").showModal();
};


// Only one player sounds at a time.
const beforeMainPlay=player.beforePlay;
player.beforePlay=()=>{ beforeMainPlay?.(); visuals?.pause(); projects?.pause(); };
// The stems of a song are worked on in the editor: in the project that has them, or in a new one.
$("song-studio").onclick=()=>{ if(active) openStems(active); };
// A song's music video is a project of the editor. The older page is still there at #video=.
let afterProject=null;      // where the page goes when the project is left; null is the library
async function openFilm(song,choice,after=null) {
  try {
    const {startFilm}=await import("/project.js"), editor=await editorPage();
    const before=afterProject;
    afterProject=after;
    if(!await editor.open(startFilm(song,choice)) && editor.project) afterProject=before;
  } catch(e) { error(e.message); if(afterProject===after) { afterProject=null; after?.(); } }
}
let visuals;
async function openVisuals(song) {
  try {
    const {Visuals}=await import("/visuals.js");
    visuals ||= new Visuals({problem:showProblem,onOpen:()=>player.pause(),setup:openPictures,onClose:()=>loadHistory()});
    await visuals.open(song);
  } catch(e) { error(e.message); }
}
$("song-visuals").onclick=()=>{ if(active) openFilm(active); };
let visualsTab;
async function showVisualsTab() {
  try {
    const {VisualsTab}=await import("/visuals-tab.js");
    visualsTab ||= new VisualsTab({
      song:()=>active?.song&&!planOnly(active)&&!["tts","sfx"].includes(active.options?.audio_kind) ? active : null,
      upload:()=>$("upload-song").click(),
      songs:async()=>(await (await api("/api/sessions?offset=0&sort=newest&kind=music")).json()).sessions,
      drop:async({id})=>{ try { openVersion(await (await api(`/api/sessions/${id}`)).json()); } catch(e) { error(e.message); } },
      ask:async(path,body)=>(await api(path,body)).json(),
      library:new URLSearchParams(location.search).get("client")==="desktop"?"/__desktop/setup?task=clip":"",
      problem:error, settings:openProviders, video:openFilm, image:openPictures});
    visualsTab.offer();
  } catch(e) { error(e.message); }
}
$("song-spin").onclick=()=>{ if(active) spin.view.fromSong({id:active.id,title:active.song.title}); };
// The editor of many tracks loads when a project is opened.
async function editorPage() {
  const {Editor}=await import("/project.js");
  return projects ||= new Editor({problem:showProblem,onOpen:()=>player.pause(),moved:()=>assistant.moved(),helper:()=>assistant.toggle(),onClose:()=>{ loadHistory(); const after=afterProject; afterProject=null; after?.(); },settings:openProviders,songModels});
}
async function openProject(id,song=null) {
  try {
    const {startProject}=await import("/project.js"), editor=await editorPage();
    if(await editor.open(id||startProject(song)) && id && song) await editor.addSong(song);
  } catch(e) { error(e.message); }
}
async function openStems(song) {
  try {
    const {startStems}=await import("/project.js"), editor=await editorPage();
    if(await editor.open(startStems(song))) editor.showStems(song.id);
  } catch(e) { error(e.message); }
}
async function chooseProject(song=null) {
  try { await (await import("/project-list.js")).showProjects({open:(id,one)=>openProject(id,one),song}); } catch(e) { error(e.message); }
}
$("projects-open").onclick=()=>chooseProject();
$("song-project").onclick=()=>{ if(active) chooseProject(active); };
async function openStudioFromAddress() {
  const [,project]=/^#project=([0-9a-f]{32})$/.exec(location.hash)||[];
  if(project) { if(projects?.id!==project||!projects.project) await openProject(project); return; }
  const hash=location.hash;
  const [,page,id]=/^#(studio|video)=([0-9a-f]{32})$/.exec(hash)||[];
  if(!id) return;
  let response;
  try { response=await api(`/api/sessions/${id}`); }
  catch(e) {
    if(e.status!==404) return error(e.message);
    // The song may have been deleted since this link was saved.
    if(fault===e.message) fault="";
    if(location.hash!==hash) return;
    const url=new URL(location.href);
    url.hash="";
    window.history.replaceState(window.history.state,"",url);
    return songGone(id);
  }
  try {
    const song=await response.json();
    if(page==="studio") await openStems(song);
    else if(!visuals?.shows(id)) await openVisuals(song);
  } catch(e) { error(e.message); }
}
window.addEventListener("hashchange",openStudioFromAddress);

// The page waits for the service here, at its end: what it shows then may use everything above.
try {
  const info=await service;
  mode=info.mode;
  player.setVolume(player.volume, info.playback_gain ?? 1);
  if(mode!=="live") { $("model-chip").dataset.state="offline"; $("model-state").textContent=t("model.offline"); }
  if(mode==="live") {
    showModelReadiness(info);
    if(info.flash_precision) $("weight-bits").value=info.flash_precision==="BF16"?"16":info.flash_precision.split("-")[0];
    setMetadata({});
    await loadLibrary();
    loadHistory();
    assistant.start();
    if(["warming","profiling"].includes(info.readiness)) void waitForModel();
    const session=new URLSearchParams(window.location.search).get("session");
    if(session && /^[0-9a-f]{32}$/.test(session)) {
      // The address keeps the song last shown, which may have been deleted since.
      try { openVersion(await (await api(`/api/sessions/${session}`)).json()); }
      catch(e) { if(e.status!==404) throw e; displayVersion(null); songGone(session); }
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
openStudioFromAddress();
