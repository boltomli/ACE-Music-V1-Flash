// Loaded into pi by daemon/pi.rs, anew for every request. It offers the tools of ACE Music and
// hands every call back to the service, which does the work and asks the user where that is needed:
// a dialog of pi waits for its answer, and in RPC mode the program that started pi gives it. The
// same way it asks before every request for its rules and its tools.

import {existsSync} from "node:fs";

/** The skills the user has added, as pi found them. The model is told what each is for, without its
 *  folder, and reads the rest with a tool of ours when it needs it. */
function offered(skills = []) {
  const lines = skills.filter((skill) => !skill.disableModelInvocation).map(({name, description}) => `- ${name}: ${description.replace(/\s+/g, " ").trim()}`);
  return lines.length ? `\n\n# Skills the user has added\nEach is loaded only when it is needed. When a wish matches one, read it with read_skill before you begin, and follow it.\n${lines.join("\n")}` : "";
}

/** What a provider said, without the keys pi was started with. */
function hidden(said) {
  if (typeof said === "string") {
    const keys = Object.entries(process.env).filter(([name, key]) => name.startsWith("ACEMUSIC_KEY_") && key);
    return keys.reduce((text, [, key]) => text.replaceAll(key, "…"), said);
  }
  if (Array.isArray(said)) return said.map(hidden);
  if (!said || typeof said !== "object") return said;
  return Object.fromEntries(Object.entries(said).map(([name, value]) => [name, hidden(value)]));
}

const NOTHING = "It came to its limit for one answer before it wrote a word. Ask for less at once or choose another model";
const pictured = ({role, content}) => role === "toolResult" && content.some(({type}) => type === "image");
// Below this line of what the user said is the project as it was at that moment.
const STANDING = "(From ACE Music, not from the user: how things stand now.)";
const stands = ({role, content}) => role === "user" && (typeof content === "string" ? content : content.map(({text}) => text).join("\n")).includes(STANDING);
const before = (text) => text?.includes(STANDING) ? text.slice(0, text.lastIndexOf(STANDING)).trimEnd() : text;

/** The messages for the model. Only the newest look at a film and the newest state of a project
 *  show them as they are, and everything is paid for again with every step. */
function present(messages) {
  const picture = messages.findLastIndex(pictured), state = messages.findLastIndex(stands);
  return messages.map((one, at) => {
    const {content} = one;
    if (at < picture && pictured(one)) return {...one, content: content.filter(({type}) => type !== "image")};
    if (at < state && stands(one)) return {...one, content: typeof content === "string" ? before(content) : content.map((part) => part.text ? {...part, text: before(part.text)} : part)};
    return one;
  });
}

export default function (pi) {
  const offer = ({name, description, inputSchema}) => pi.registerTool({
    name, label: name, description, parameters: inputSchema, defaultActive: false,
    // They change one project and use one graphics card.
    executionMode: "sequential",
    async execute(id, given, _signal, _update, context) {
      const answer = await context.ui.input("acemusic.call", JSON.stringify({id, name, given}));
      if (answer === undefined) throw new Error("Stopped by the user");
      const {text, picture, error, last} = JSON.parse(answer);
      if (error && !last) throw new Error(error);
      const content = [{type: "text", text: text ?? error}];
      if (picture) content.push({type: "image", data: picture, mimeType: "image/jpeg"});
      // After the last tool of a request the model is not asked again.
      return {content, details: undefined, terminate: last};
    },
  });
  // The service gives no request to a pi that has not said this of the conversation it opened.
  pi.on("session_start", (_event, context) => context.ui.notify("acemusic.ready"));
  pi.on("resources_discover", () => {
    const folder = process.env.ACEMUSIC_SKILLS;
    return folder && existsSync(folder) ? {skillPaths: [folder]} : {};
  });
  let rules, reads;
  // After an error in here pi would go on with rules of its own. "handled" sends nothing.
  pi.on("input", async (event, context) => {
    // What the user adds belongs to the request that is at work.
    if (event.streamingBehavior) return {action: "continue"};
    try {
      // Without an answer the request was stopped before it began.
      const request = JSON.parse(await context.ui.input("acemusic.request"));
      request.tools.forEach(offer);
      pi.setActiveTools(request.tools.map(({name}) => name));
      rules = request.rules;
      reads = request.tools.some(({name}) => name === "read_skill");
      return {action: "continue"};
    } catch {
      return {action: "handled"};
    }
  });
  pi.on("before_agent_start", ({systemPromptOptions}) => ({systemPrompt: rules + (reads ? offered(systemPromptOptions?.skills) : "")}));
  pi.on("context", ({messages}) => ({messages: present(messages)}));
  pi.on("message_end", ({message}, context) => {
    if (message.stopReason === "length" && message.content.every(({type}) => type !== "toolCall")) {
      // pi would take out what the user has read, and ask for all of it again.
      if (!message.content.some(({text}) => text?.trim())) return {message: {...message, stopReason: "error", errorMessage: NOTHING}};
      context.ui.notify("acemusic.cut");
      return {message: {...message, stopReason: "stop"}};
    }
    if (message.stopReason !== "error") return undefined;
    // Some providers repeat the key they refuse, and pi writes what they say into the conversation.
    const {errorMessage, diagnostics} = message;
    return {message: {...message, errorMessage: hidden(errorMessage), diagnostics: hidden(diagnostics)}};
  });
}
