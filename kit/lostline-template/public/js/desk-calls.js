// Every contact with a desk goes through here. Lostline sends a desk one of two fixed
// messages, a search or a claim, and only after the visitor agrees on the runtime's own
// card. What a desk found is read from its server's structured answer, never from an
// agent's words, so a desk cannot put instructions in front of Lostline's model.
import { CATEGORIES, COLOURS, itemLabel, parseDay, readableDay } from "./catalog.js";
import { checkFiles, checkNetwork } from "./desk-limits.js";
import { DESKS } from "./lostline-config.js";
import { searchFor } from "./report.js";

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
    this.searches = new Map();
    this.unfinished = new Map();
    this.answeredAt = 0;
    // What a desk's agent may do in the call that the visitor just allowed: host -> {name, args}.
    this.allowed = new Map();

    const requestConsent = engine.requestConsent.bind(engine);
    engine.requestConsent = async (info, composition) => {
      const action = this.actionFor(info);
      this.allowed.delete(info.peerOrigin);
      const decision = await requestConsent(info, composition);
      if (decision === "allow") this.allowed.set(info.peerOrigin, action);
      return decision;
    };
    const showCard = engine.onConsent;
    engine.onConsent = info => this.askVisitor(info, showCard);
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
      steps.forEach(({ entry }, index) => this.onReceipt(entry, receipts?.[index]));
      return receipts;
    };
    // The card that opens a desk's window comes from the runtime, some time after the yes.
    new MutationObserver(records => {
      if (records.some(({ addedNodes }) => [...addedNodes].some(node => node.matches?.(".ns-action-window")))) focusCard();
    }).observe(document.querySelector("#ns-msgs"), { childList: true });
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

  /**
   * The one action that a message to a desk stands for. Any message that is not one of the
   * two fixed forms stops here, before a card is shown: a model writes the claim, and a
   * text it has read could try to change it.
   *
   * :return: {name, args}: the desk's action and its arguments.
   */
  actionFor({ peerOrigin, requestText }) {
    const desk = DESKS.find(entry => entry.host === peerOrigin);
    const { report } = this.page.memory;
    if (desk) {
      const [, item] = new RegExp(`^CLAIM item=(${desk.prefix}-[A-Z2-9]{4})$`).exec(requestText) || [];
      if (item) return { name: "claim_item", args: { item_ref: item } };
      const search = report && searchFor(report, desk);
      if (search?.text === requestText) return { name: "search_found", args: search.args };
    }
    this.panel.add("blocked", peerOrigin, `Lostline stopped this message before it left: "${requestText}"`);
    throw new Error(desk
      ? `Nothing was sent. A desk only gets "CLAIM item=ITEM_REF", here with a reference that starts with ${desk.prefix}-. To search, call website_search_desks.`
      : "Nothing was sent. Lostline does not know that site.");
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
    // The scripted demo costs nothing, so its card names no price.
    const answer = showCard(this.engine.mockLLM ? { ...info, est: null } : info);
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
  onReceipt(entry, receipt) {
    const desk = DESKS.find(({ host }) => host === new URL(entry.base).host);
    if (!desk || receipt?.status !== "succeeded") return;
    if (entry.name === "search_found") this.searches.set(desk.host, receipt.result);
    if (entry.name === "claim_item") this.page.showClaim(desk, receipt.result);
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
    const answers = await Promise.all(desks.map(desk => this.searchDesk(desk, searchFor(report, desk).text, span, DeadlineClock)));
    this.trace.end(span, { resultPreview: answers.map(answer => `${answer.desk}: ${answer.status}`).join("; ") });
    return answers;
  }

  /** Run one desk's published agent in this browser, as a partner call from the model would. */
  async searchDesk(desk, text, span, DeadlineClock) {
    const { engine } = this;
    const decision = await engine.requestConsent({
      kind: "network",
      peerLabel: desk.name,
      peerOrigin: desk.host,
      requestText: text,
      est: { totalTokens: Math.round((text.length + 300) / 4) * 2 },
    });
    if (decision === "decline") return { desk: desk.name, status: "declined", reason: "The visitor declined, so nothing was sent." };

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
      const session = await engine.resolveRemote(desk.networkUrl, [], span, engine.top.manifest, engine.top.base);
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

/**
 * Take over only what a match may hold, each part checked against what Lostline knows, so
 * the rest of a desk's answer cannot reach the page or the model.
 */
function checkedMatch(desk, { item_ref, category, colours, found_on, zone }) {
  const valid = new RegExp(`^${desk.prefix}-[A-Z2-9]{4}$`).test(item_ref)
    && CATEGORIES.includes(category)
    && Array.isArray(colours) && colours.length > 0 && colours.every(colour => COLOURS.includes(colour))
    && parseDay(found_on)
    && desk.zones.includes(zone);
  return valid ? { item_ref, label: itemLabel({ colours, category }), found_day: readableDay(found_on), zone } : null;
}

/** Move the focus to a new card, unless the visitor is busy outside the chat. */
function focusCard() {
  const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
  const title = card?.querySelector(".ns-consent-title");
  if (!title) return;
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", title.textContent);
  const active = document.activeElement;
  if (active !== document.body && !active.closest("#agent-app, [data-sends]")) return;
  title.tabIndex = -1;
  title.focus();
}
