// Every contact with a desk goes through here. Lostline sends a desk one of two fixed
// messages, a search or a claim, and only after the visitor agrees on the runtime's own
// card. What came of it is read from the desk's server and checked, never taken from an
// agent's words, so a desk cannot put instructions in front of Lostline's model.
import { checkedMatch, claimOutcome } from "./desk-answers.js";
import { checkFiles, checkNetwork } from "./desk-limits.js";
import { DESKS } from "./lostline-config.js";
import { describeReport, searchFor } from "./report.js";
import { namesItem } from "./words.js";

// The time one desk's agent gets for its model calls.
const PER_DESK_LIMIT_MS = 90_000;
// The next card waits this long, or a double click on one card would answer the next one too.
const CARD_GAP_MS = 600;
// The visitor may take their time in a desk's window. The runtime counts from the moment it
// asks them to open it: up to 2 minutes for that, then 3 minutes in the window.
const WINDOW_LIMIT_MS = 330_000;
// A desk call the visitor allowed, whose answer never came back because the AI provider
// failed, is not asked about again for this long when the same step is retried.
const RESUME_MS = 15 * 60_000;

export class DeskCalls {
  /**
   * :param assistant: {engine, trace}, already booted.
   * :param page: The page: its report, and what to show as the desks answer.
   * :param panel: The "What left your browser" panel.
   */
  constructor({ engine, trace }, page, panel) {
    Object.assign(this, { engine, trace, page, panel });
    // What the desks' servers answered in the running calls, by host.
    this.searches = new Map();
    this.claims = new Map();
    this.unfinished = new Map();
    this.answeredAt = 0;
    // What a desk's agent may do in the call that the visitor just allowed: host -> {name, args}.
    this.allowed = new Map();
    // The items that were on the page when the visitor wrote a message, and those that left it
    // with a forgotten report. The chat still lists them, so they count from the next message.
    this.shown = new Set();
    this.forgotten = [];

    // Lostline's model can ask a desk for one thing only: a claim.
    this.requestConsent = engine.requestConsent.bind(engine);
    engine.requestConsent = async (info, composition) => this.ask(this.claimFrom(info), info, composition);
    this.openDesk = engine.resolveRemote.bind(engine);
    engine.resolveRemote = async (url, ...rest) => {
      const session = await this.openDesk(url, ...rest);
      return { invoke: (...call) => this.claim(DESKS.find(desk => desk.networkUrl === url), session, call) };
    };
    const showCard = engine.onConsent;
    engine.onConsent = info => this.askVisitor(info, showCard);
    const streamTurn = engine.streamTurn.bind(engine);
    engine.streamTurn = (text, options) => {
      // The runtime has just added this message to the chat. The words of a form or a button
      // that the model made are the model's, also when the visitor sends them.
      const message = [...document.querySelectorAll("#ns-msgs .ns-msg.user")].at(-1);
      if (options?.interaction && message) message.dataset.from = "widget";
      return streamTurn(text, options);
    };
    const compile = engine._compile.bind(engine);
    engine._compile = async (base, manifest, entry, options) => {
      checkFiles(base, manifest, entry);
      const compiled = await compile(base, manifest, entry, options);
      checkNetwork(compiled.network);
      return compiled;
    };
    const execute = engine.actions.execute.bind(engine.actions);
    engine.actions.execute = async (plan, ...rest) => {
      const steps = plan.map(step => this.asAllowed(step));
      const receipts = await execute(steps, ...rest);
      steps.forEach((step, index) => this.onReceipt(step, receipts?.[index]));
      return receipts;
    };
    // The card that opens a desk's window comes from the runtime, some time after the yes.
    new MutationObserver(records => {
      const added = selector => records.some(({ addedNodes }) => [...addedNodes].some(node => node.matches?.(selector)));
      if (added(".ns-action-window")) focusCard();
      if (added(".ns-msg.user")) for (const item of [...page.board.items, ...this.forgotten]) this.shown.add(item);
    }).observe(document.querySelector("#ns-msgs"), { childList: true });
    document.querySelector("#ns-newchat").addEventListener("click", () => {
      this.shown.clear();
      this.forgotten = [];
      this.unfinished.clear();
    });
    // The visitor agreed to this desk's address. A redirect would take them somewhere else.
    const fetchFile = window.fetch;
    window.fetch = (input, init) => {
      const { host } = new URL(input.url ?? input, location);
      return fetchFile(input, DESKS.some(desk => desk.host === host) ? { ...init, redirect: "error" } : init);
    };
    trace.addEventListener("event", ({ detail }) => {
      if (detail.kind !== "remote_call" || detail.phase !== "end") return;
      // The visitor's answer was for this call, and it is over.
      this.allowed.delete(detail.peerOrigin);
      // An answered call is finished: the same request later asks the visitor again.
      if (detail.status === "ok") this.unfinished.delete(`${detail.peerOrigin} ${detail.requestPayload?.user_message?.text}`);
    });
  }

  /** The visitor drops their report, and with it what they said yes to for it. */
  reportForgotten() {
    this.forgotten.push(...this.page.board.items);
    this.unfinished.clear();
  }

  /**
   * The claim that a message from Lostline's model stands for. Any other message stops here,
   * before a card is shown: the visitor's own words may have got into it. So does a claim
   * for an item that the visitor cannot have chosen, because it was not on the page when
   * they wrote and they did not name it. A model may pick one itself, or make one up.
   *
   * :return: {name, args}: the desk's action and its arguments.
   */
  claimFrom({ peerOrigin, requestText }) {
    const desk = DESKS.find(entry => entry.host === peerOrigin);
    const [, item] = (desk && new RegExp(`^CLAIM item=(${desk.prefix}-[A-Z2-9]{4})$`).exec(requestText)) || [];
    if (item && (this.shown.has(item) || visitorNamed(item))) return { name: "claim_item", args: { item_ref: item } };
    this.panel.add("blocked", peerOrigin, `Lostline stopped this message before it left${item ? ", because you had not picked this item" : ""}: "${requestText}"`);
    if (!desk) throw new Error("Nothing was sent. Lostline does not know that site.");
    if (!item) throw new Error(`Nothing was sent. To find an item, call website_search_desks: it asks the desks. This desk itself only gets "CLAIM item=ITEM_REF", with a reference that starts with ${desk.prefix}-, for a match that the visitor says is theirs.`);
    const { board, memory } = this.page;
    const search = memory.report
      ? `If they mean the saved report (${describeReport(memory.report)}), call website_check_again. If they lost something else, call website_search_desks.`
      : "Call website_search_desks.";
    throw new Error(`Nothing was sent. The visitor has not picked ${item}. ${board.items.length ? "List" : `${search} Then list`} the matches and ask which one is theirs.`);
  }

  /** Ask the visitor, and note what their yes allows the desk's agent to do. */
  async ask(action, info, composition) {
    const { consent } = this.engine;
    const always = consent.get(info.peerOrigin);
    this.allowed.delete(info.peerOrigin);
    // "Always allow" is a yes to searches. A claim has a card of its own.
    if (action.name === "claim_item") consent.delete(info.peerOrigin);
    try {
      const decision = await this.requestConsent(info, composition);
      if (decision === "allow") this.allowed.set(info.peerOrigin, action);
      return decision;
    } finally {
      if (always) consent.set(info.peerOrigin, always);
    }
  }

  /** Let a desk's agent open the desk's window. The model reads how it ended, in our words. */
  async claim(desk, session, call) {
    this.claims.delete(desk.host);
    const answer = await session.invoke(...call);
    const [, item] = call[0].user_message.text.split("=");
    return { ...answer, result: (this.claims.get(desk.host) || claimOutcome(desk, item)).text };
  }

  /**
   * What a desk's agent may really do. It runs on a model too, so it picks neither the
   * action nor what is sent: the visitor did, on the card. It may also read public facts.
   */
  asAllowed(step) {
    const { entry } = step;
    if (entry.effect !== "read") entry.timeoutMs = WINDOW_LIMIT_MS;
    const { host } = new URL(entry.base);
    if (!DESKS.some(desk => desk.host === host)) return step;
    const { name, args } = entry.name === "get_desk_info" ? { name: entry.name, args: {} } : this.allowed.get(host) || {};
    if (name !== entry.name) {
      this.panel.add("blocked", host, `The desk's agent tried "${entry.name}", which you had not allowed. Nothing was sent.`);
      throw new Error("Nothing was sent. The visitor has not allowed this step.");
    }
    // One yes opens one window.
    if (name === "claim_item") this.allowed.delete(host);
    this.panel.actionSent(host, name, args);
    return { ...step, args, slyData: {} };
  }

  /** Show the runtime's own consent card, and tell the page before and after. */
  async askVisitor(info, showCard) {
    const key = `${info.peerOrigin} ${info.requestText}`;
    if (Date.now() - (this.unfinished.get(key) || 0) < RESUME_MS) {
      this.panel.add("consent", info.peerOrigin, `The same step again, which you allowed before: "${info.requestText}"`);
      return "allow";
    }
    await new Promise(resolve => setTimeout(resolve, Math.max(0, this.answeredAt + CARD_GAP_MS - Date.now())));
    this.page.board.setStatus(info.peerOrigin, "asking", "Waiting for your OK");
    // Without a key of their own the visitor pays nothing, so the card names no price.
    const answer = showCard(this.engine.publisherFundedLLM ? { ...info, est: null } : info);
    if (info.requestText.startsWith("CLAIM ")) newestCard()?.querySelector("[data-d=always]")?.remove();
    focusCard();
    const decision = await answer;
    this.answeredAt = Date.now();
    if (decision !== "decline") this.unfinished.set(key, Date.now());
    this.page.cardAnswered(info.peerOrigin, decision !== "decline");
    this.panel.consentAnswered(info, decision);
    if (document.activeElement === document.body) document.querySelector("#ns-input").focus();
    return decision;
  }

  /** What a desk's own server answered, from the runtime's receipt. */
  onReceipt({ entry, args }, receipt) {
    const desk = DESKS.find(({ host }) => host === new URL(entry.base).host);
    if (!desk) return;
    if (entry.name === "search_found" && receipt?.status === "succeeded") this.searches.set(desk.host, receipt.result);
    if (entry.name === "claim_item") {
      const outcome = claimOutcome(desk, args.item_ref, receipt);
      this.claims.set(desk.host, outcome);
      this.page.showClaim(desk, outcome);
    }
  }

  /**
   * Ask every desk on the report's route. The cards come one at a time, and a desk starts
   * to answer as soon as its own card is approved, while the next card is open.
   *
   * :return: One entry for each desk: {desk, status, matches} or {desk, status, reason}.
   */
  async search(report) {
    const { DeadlineClock } = await import("../runtime/runner.js");
    const desks = DESKS.filter(desk => report.route.includes(desk.key));
    const span = this.trace.start("desk_fanout", { origin: location.host, desks: desks.map(desk => desk.name) });
    const answers = await Promise.all(desks.map(desk => this.searchDesk(desk, searchFor(report, desk), span, DeadlineClock)));
    this.trace.end(span, { resultPreview: answers.map(answer => `${answer.desk}: ${answer.status}`).join("; ") });
    return answers;
  }

  /** Run one desk's published agent in this browser, as a partner call from the model would. */
  async searchDesk(desk, { text, args }, span, DeadlineClock) {
    const { top } = this.engine;
    const decision = await this.ask({ name: "search_found", args }, {
      kind: "network",
      peerLabel: desk.name,
      peerOrigin: desk.host,
      requestText: text,
      est: { totalTokens: Math.round((text.length + 300) / 4) * 2 },
    });
    if (decision === "decline") return { desk: desk.name, status: "visitor_said_no", reason: "The visitor said no on this desk's card, so the desk was not asked." };

    // This desk's own budget. Its clock starts now, not while other cards were open.
    const composition = {
      deadline: Date.now() + PER_DESK_LIMIT_MS,
      remoteCalls: 1, maxRemoteCalls: 1,
      peerCalls: new Map([[desk.networkUrl, 1]]), maxCallsPerPeer: 1,
      agentCalls: 0, maxAgentCalls: 8,
    };
    composition.clock = new DeadlineClock(composition);
    this.searches.delete(desk.host);
    try {
      const session = await this.openDesk(desk.networkUrl, [], span, top.manifest, top.base);
      const request = { user_message: { type: "HUMAN", text }, sly_data: {}, chat_filter: { chat_filter_type: "MINIMAL" } };
      const { result } = await session.invoke(request, { parentSpan: span, chain: [], composition });
      const matches = this.searches.get(desk.host)?.matches?.map(match => checkedMatch(desk, match)).filter(Boolean);
      if (!matches) throw new Error("The desk's agent did not search.");
      this.page.board.showMatches(desk, matches, String(result?.text ?? result));
      return { desk: desk.name, status: "answered", matches };
    } catch (error) {
      this.page.board.setStatus(desk.host, "error", "Could not answer");
      this.panel.add("error", desk.host, `The desk could not answer: ${error.message}`);
      return { desk: desk.name, status: "error", reason: "The desk could not answer. The visitor can open its own page instead." };
    } finally {
      composition.clock.end();
    }
  }
}

/** Whether the visitor wrote this item's reference in the chat. */
function visitorNamed(item) {
  return [...document.querySelectorAll("#ns-msgs .ns-msg.user:not([data-from=widget])")].some(({ textContent }) => namesItem(textContent, item));
}

function newestCard() {
  return [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
}

/** Move the focus to a new card, unless the visitor is busy outside the chat. */
function focusCard() {
  const card = newestCard();
  const title = card?.querySelector(".ns-consent-title");
  if (!title) return;
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", title.textContent);
  const active = document.activeElement;
  if (active !== document.body && !active.closest("#agent-app, [data-sends]")) return;
  title.tabIndex = -1;
  title.focus();
}
