// A stand-in for pi (`pi --mode rpc`) for test_pi_service.py. It speaks the protocol and loads the
// extension it is told to, but asks no provider: a line of the user's text says as JSON what the
// model does, {"turns": [{"say": "Hello", "calls": [["place", {"kind": "text"}]], "error": "401",
// "slow": 5}]}. Without such a line it says that it goes on. "<key>" in an error is the key, which
// some providers repeat. With "cut" the reply came to the limit of the model, "shortens" is how many
// seconds a summary takes after it, and "refused" why there is none.
// What it was started with, what it was asked and what the tools answered is in FAKE_PI_LOG.
import {appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";

const option = (name) => process.argv[process.argv.indexOf(name) + 1];
const home = option("--agent-dir");
const read = (name) => JSON.parse(readFileSync(join(home, name), "utf8"));
const log = (entry) => appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({pid: process.pid, ...entry}) + "\n");
const send = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const waiting = new Map();
let hooks, tools, active, file, unwritten, stopped, steers = [], streaming = false, loaded = 0, asked = 0;

const context = {ui: {
  notify: (message) => send({type: "extension_ui_request", id: `n${++asked}`, method: "notify", message}),
  input: (title, placeholder) => new Promise((resolve) => {
    const id = `d${++asked}`;
    waiting.set(id, resolve);
    send({type: "extension_ui_request", id, method: "input", title, placeholder});
  }),
}};

/** Add to the conversation. Like pi it begins the file with the first reply. */
function keep(message) {
  unwritten.push(message);
  if (!existsSync(file) && message.role !== "assistant") return;
  mkdirSync(dirname(file), {recursive: true});
  if (!existsSync(file)) unwritten.unshift({type: "session", cwd: process.cwd()});
  appendFileSync(file, unwritten.map((one) => JSON.stringify(one) + "\n").join(""));
  unwritten = [];
}

/** Let time pass, until somebody stops it. */
async function pass(seconds) {
  for (const until = Date.now() + seconds * 1000; Date.now() < until && !stopped;) await new Promise((resolve) => setTimeout(resolve, 20));
}

/** Something the user said. */
function hear(text) {
  const message = {role: "user", content: [{type: "text", text}]};
  keep(message);
  send({type: "message_end", message});
}

/** One reply of the model. Tells whether it is asked again. */
async function turn({say = "", calls = [], error, cut, slow = 0, shortens = 0, refused}) {
  send({type: "turn_start"});
  for (const {text, images} of steers.splice(0)) {
    log({steered: text, images});
    hear(text);
  }
  if (say) send({type: "message_update", assistantMessageEvent: {type: "text_delta", delta: say}});
  await pass(slow);
  const content = [...say ? [{type: "text", text: say}] : [], ...calls.map(([name], at) => ({type: "toolCall", id: `c${at}`, name}))];
  let message = {role: "assistant", content, stopReason: stopped ? "aborted" : error ? "error" : cut ? "length" : calls.length ? "toolUse" : "stop"};
  if (error) message.errorMessage = error.replace("<key>", process.env[Object.keys(process.env).find((name) => name.startsWith("ACEMUSIC_KEY_"))]);
  message = (await hooks.message_end?.({message}, context))?.message ?? message;
  keep(message);
  send({type: "message_end", message});
  if (stopped) return false;
  let last = calls.length > 0;
  for (const [at, [name, given]] of calls.entries()) {
    const call = {toolCallId: `c${at}`, toolName: name};
    send({type: "tool_execution_start", ...call});
    let result, isError = false;
    try {
      if (!active.includes(name)) throw new Error(`Tool ${name} not found`);
      result = await tools[name].execute(call.toolCallId, given, undefined, undefined, context);
    } catch (why) {
      [result, isError] = [{content: [{type: "text", text: why.message}]}, true];
    }
    last &&= result.terminate === true;
    log({answer: result.content[0].text, name, isError});
    keep({role: "toolResult", ...call, content: result.content});
    send({type: "tool_execution_end", ...call, result, isError});
  }
  if (shortens) {
    send({type: "compaction_start", reason: "threshold"});
    await pass(shortens);
    send({type: "compaction_end", reason: "threshold", aborted: stopped, errorMessage: refused});
  }
  return !last;
}

const commands = {
  get_available_models: () => ({models: Object.entries(read("models.json").providers).flatMap(([provider, {models = []}]) =>
    models.map((model) => ({contextWindow: 128000, ...model, provider})))}),
  switch_session: async ({sessionPath}) => {
    [file, unwritten, hooks, tools, active, steers] = [sessionPath, [], {}, {}, [], []];
    log({opened: file, known: existsSync(file) ? readFileSync(file, "utf8") : null});
    const bridge = await import(`${pathToFileURL(option("--extension"))}?${++loaded}`);
    bridge.default({
      registerTool: (tool) => { tools[tool.name] = tool; },
      on: (name, act) => { hooks[name] = act; },
      setActiveTools: (names) => { active = names; },
    });
    await hooks.session_start({}, context);
  },
  set_model: () => {}, set_thinking_level: () => {},
  steer: async ({message: text, images = []}) => {
    const {action} = await hooks.input({text, streamingBehavior: streaming ? "steer" : undefined}, context) ?? {};
    if (action === "handled") return {disposition: "handled"};
    steers.push({text, images});
    return {disposition: "queued"};
  },
  clear_queue: () => ({steering: steers.splice(0).map(({text}) => text), followUp: []}),
  abort: () => { stopped = true; },
};

/** The skills in a folder, as far as the bridge needs them. */
function skills({skillPaths = []} = {}) {
  return skillPaths.flatMap((folder) => readdirSync(folder).map((name) => join(folder, name, "SKILL.md")).filter(existsSync)).map((filePath) => {
    const head = readFileSync(filePath, "utf8").split("---")[1], field = (name) => new RegExp(`^${name}: (.*)$`, "m").exec(head)[1];
    return {name: field("name"), description: field("description"), filePath};
  });
}

async function prompt({id, message: text, images = []}) {
  stopped = false;
  const {action} = await hooks.input({text}, context) ?? {};
  const disposition = action === "handled" ? "handled" : "started";
  send({type: "response", id, command: "prompt", success: true, data: {disposition}});
  if (action === "handled") return;
  streaming = true;
  const {systemPrompt: rules} = await hooks.before_agent_start({systemPromptOptions: {skills: skills(await hooks.resources_discover?.({}, context))}}, context);
  log({asked: text, images, rules, tools: active, settings: read("settings.json")});
  hear(text);
  const script = text.split("\n").findLast((line) => line.startsWith('{"turns"'));
  for (const one of script ? JSON.parse(script).turns : [{say: "I go on."}]) if (stopped || !await turn(one)) break;
  streaming = false;
  send({type: "agent_settled", aborted: stopped});
}

log({argv: process.argv.slice(2), env: process.env, cwd: process.cwd(), settings: read("settings.json"), models: read("models.json")});
createInterface({input: process.stdin}).on("line", async (line) => {
  const command = JSON.parse(line), {type, id} = command;
  if (type === "extension_ui_response") {
    waiting.get(id)(command.cancelled ? undefined : command.value);
    waiting.delete(id);
  } else if (type === "prompt") {
    prompt(command);
  } else {
    send({type: "response", id, command: type, success: true, data: await commands[type](command)});
  }
}).on("close", () => { log({ended: true}); process.exit(); });
