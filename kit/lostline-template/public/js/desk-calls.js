// Every contact with a desk goes through here. Lostline sends a desk one of two fixed
// messages, a search or a claim, and only after the visitor agrees on the runtime's own
// card. What a desk found is read from its server's structured answer, never from an
// agent's words, so a desk cannot put instructions in front of Lostline's model.
import { CATEGORIES, COLOURS, itemLabel, parseDay, readableDay } from "./catalog.js";
import { DESKS } from "./lostline-config.js";
import { searchRequest } from "./report.js";

// The time one desk's agent gets for its model calls.
const PER_DESK_LIMIT_MS = 90_000;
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

    const requestConsent = engine.requestConsent.bind(engine);
    engine.requestConsent = (info, composition) => {
      this.checkRequest(info);
      return requestConsent(info, composition);
    };
    const showCard = engine.onConsent;
    engine.onConsent = info => this.askVisitor(info, showCard);
    const execute = engine.actions.execute.bind(engine.actions);
    engine.actions.execute = async (plan, ...rest) => {
      for (const { entry } of plan) {
        if (entry.effect !== "read") entry.timeoutMs = WINDOW_LIMIT_MS;
      }
      const receipts = await execute(plan, ...rest);
      plan.forEach(({ entry }, index) => this.onReceipt(entry, receipts?.[index]));
      return receipts;
    };
    // The visitor agreed to this desk's address. A redirect would take them somewhere else.
    const fetchFile = window.fetch;
    window.fetch = (input, init) => {
      const { host } = new URL(input.url ?? input, location);
      return fetchFile(input, DESKS.some(desk => desk.host === host) ? { ...init, redirect: "error" } : init);
    };
    trace.addEventListener("event", ({ detail }) => {
      // An answered call is finished: the same request later asks the visitor again.
      if (detail.kind === "remote_call" && detail.phase === "end" && detail.status === "ok") {
        this.unfinished.delete(`${detail.peerOrigin} ${detail.requestPayload?.user_message?.text}`);
      }
    });
  }

  /**
   * Stop any message to a desk that is not one of the two fixed forms, before a card is
   * shown. A model writes the claim, and a text it has read could try to change it.
   */
  checkRequest({ peerOrigin, requestText }) {
    const desk = DESKS.find(entry => entry.host === peerOrigin);
    if (desk) {
      if (new RegExp(`^CLAIM item=${desk.prefix}-[A-Z2-9]{4}$`).test(requestText)) return;
      if (this.page.memory.report && requestText === searchRequest(this.page.memory.report, desk)) return;
    }
    this.panel.add("blocked", peerOrigin, `Lostline stopped this message before it left: "${requestText}"`);
    throw new Error(desk
      ? `Nothing was sent. A desk only gets "CLAIM item=ITEM_REF", here with a reference that starts with ${desk.prefix}-. To search, call website_search_desks.`
      : "Nothing was sent. Lostline does not know that site.");
  }

  /** Show the runtime's own consent card, and tell the page before and after. */
  async askVisitor(info, showCard) {
    const key = `${info.peerOrigin} ${info.requestText}`;
    if (Date.now() - (this.unfinished.get(key) || 0) < RESUME_MS) {
      this.panel.add("consent", info.peerOrigin, `The same step again, which you allowed before: "${info.requestText}"`);
      return "allow";
    }
    this.page.board.setStatus(info.peerOrigin, "asking", "Waiting for your OK");
    const answer = showCard(info);
    focusCard();
    const decision = await answer;
    if (decision === "decline") {
      this.page.board.setStatus(info.peerOrigin, "declined", "You declined: not contacted");
    } else {
      this.unfinished.set(key, Date.now());
      this.page.board.setStatus(info.peerOrigin, "contacted", "You said yes: in contact");
    }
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
    const answers = await Promise.all(desks.map(desk => this.searchDesk(desk, searchRequest(report, desk), span, DeadlineClock)));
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
      est: { totalTokens: Math.round((text.length + 300) / 4) * 2, costText: engine.mockLLM ? "$0.00 (mock)" : null },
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
