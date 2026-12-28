// The audio encoder an uploaded song needs before its first edit. It is offered where the edit
// was asked for, downloaded by the service, and the edit goes on when it is there.
import {serverText, t} from "/i18n.js";
import {size} from "/pictures.js";

const $ = (id) => document.getElementById(id);
const wait = () => new Promise((resolve) => setTimeout(resolve, 1000));

/** Whether a refusal of the service means that the encoder is not on its computer. */
export const missing = (message) => message.startsWith("Install the audio encoder first");

export class EncoderSetup {
  /** `ask(path, body)` asks the service. */
  constructor({ask}) {
    this.ask = ask;
    this.visit = 0;
    $("encoder-install").onclick = () => this.act({install: true});
    $("encoder-stop").onclick = () => this.act({cancel: true});
  }

  /** Show the download; `then()` follows once the encoder is there. */
  async offer(then) {
    this.then = then;
    const visit = ++this.visit;
    try { await this.follow(await this.ask("/api/encoder"), visit); } catch (failure) { this.fail(failure, visit); }
  }

  /** Another song is open. A running download goes on, and is found again with the next edit. */
  leave() { this.visit++; this.then = null; $("encoder-setup").hidden = true; }

  async act(body) {
    const visit = ++this.visit;
    $("encoder-install").disabled = $("encoder-stop").disabled = true;
    try { await this.follow(await this.ask("/api/encoder", body), visit); } catch (failure) { this.fail(failure, visit); }
  }

  fail(failure, visit) {
    if (visit !== this.visit) return;
    this.show({download: 0, ...this.state, install: {status: "failed", error: failure.message}});
  }

  async follow(state, visit) {
    while (visit === this.visit) {
      this.show(state);
      if (state.install?.status !== "running") break;
      await wait();
      if (visit !== this.visit) return;
      // The service may miss a question or two while it works.
      state = await this.ask("/api/encoder").catch(() => state);
    }
    if (visit !== this.visit || !state.installed) return;
    const {then} = this;
    this.leave();
    then?.();
  }

  show(state) {
    this.state = state;
    const {install} = state, running = install?.status === "running", name = t("encoder.name");
    $("encoder-setup").hidden = state.installed && !running;
    $("encoder-install").hidden = running;
    $("encoder-stop").hidden = $("encoder-progress").hidden = !running;
    $("encoder-install").disabled = $("encoder-stop").disabled = false;
    $("encoder-install").textContent = t("pictures.install", {size: size(state.download)});
    $("encoder-progress").value = install?.bytes ? install.bytes_done / install.bytes : 0;
    $("encoder-note").textContent = running
      ? install.checking && !install.bytes_done ? t("pictures.checking", {name}) : t("pictures.fetching", {name, done: size(install.bytes_done), size: size(install.bytes)})
      : install?.status === "failed" ? serverText(install.error) : "";
  }
}
