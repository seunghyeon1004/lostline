// Lostline's page object: the lost-item report, the desks on the route and the
// deterministic choice of which desks to ask and what to send them. The page's own form
// and the assistant (through site-actions.js) call the same operations.
import { CATEGORIES, COLOURS, checkQuery, isoDay, readableDay } from "./catalog.js";
import { LOSTLINE } from "./lostline-config.js";

const MAX_REQUEST = 140;

export class LostlinePage {
  static page = null;

  constructor(doc) {
    this.doc = doc;
    this.report = null;
    this.version = 0;
    this.form = doc.querySelector("#report-form");
    this.deskList = doc.querySelector("#desk-list");
    this.reportMessage = doc.querySelector("#report-message");
  }

  start() {
    const routeBox = this.doc.querySelector("#route-options");
    for (const d of LOSTLINE.desks) {
      const row = this.doc.createElement("div");
      row.className = "choice-row";
      const input = this.doc.createElement("input");
      input.type = "checkbox";
      input.id = `route-${d.key}`;
      input.name = `route-${d.key}`;
      input.checked = true;
      const label = this.doc.createElement("label");
      label.htmlFor = input.id;
      label.textContent = d.operator;
      row.append(input, label);
      routeBox.append(row);
    }
    this.fillSelect(this.form.elements.category, CATEGORIES);
    this.fillSelect(this.form.elements.colour, ["", ...COLOURS]);
    const today = isoDay(new Date());
    this.form.elements.lost_from.value = today;
    this.form.elements.lost_to.value = today;
    this.form.addEventListener("submit", event => {
      event.preventDefault();
      const f = this.form.elements;
      const route = LOSTLINE.desks.filter(d => f[`route-${d.key}`].checked).map(d => d.key);
      const result = this.saveReport({
        category: f.category.value,
        colours: f.colour.value ? [f.colour.value] : [],
        lost_from: f.lost_from.value,
        lost_to: f.lost_to.value || f.lost_from.value,
        route,
        places: f.places.value ? f.places.value.split(",").map(s => s.trim()).filter(Boolean).slice(0, 4) : [],
      });
      if (!result.ok) {
        this.reportMessage.textContent = result.reason;
        this.reportMessage.className = "field-error";
        f[result.field]?.focus?.();
      } else {
        this.reportMessage.textContent = "Report saved. Ask the assistant to contact the desks, or open each desk's own page below.";
        this.reportMessage.className = "note";
      }
    });
    this.renderDesks();
  }

  fillSelect(select, values) {
    for (const value of values) {
      const option = this.doc.createElement("option");
      option.value = value;
      option.textContent = value || "Any";
      select.append(option);
    }
  }

  /**
   * The page's state for the assistant: today, the desks it can ask and the report.
   */
  getState() {
    const today = isoDay(new Date());
    const yesterday = isoDay(new Date(Date.now() - 86400000));
    return {
      today,
      today_readable: readableDay(today),
      yesterday,
      city: "Port Calder (fictional demo city)",
      desks: LOSTLINE.desks.map(d => ({
        route_key: d.key,
        desk: d.name,
        tool: d.tool,
        places: d.zones,
        hours: d.hours,
        phone: d.phone,
        page: d.page,
      })),
      categories: CATEGORIES,
      report: this.report ? structuredClone(this.report) : null,
      version: this.version,
    };
  }

  /**
   * Check and save the lost-item report, show it on the page and work out which desks
   * to ask and the exact request each one gets. No personal details are taken.
   */
  saveReport(args) {
    const routeKeys = LOSTLINE.desks.map(d => d.key);
    const route = Array.isArray(args.route) && args.route.length ? args.route : routeKeys;
    if (route.some(key => !routeKeys.includes(key))) {
      return { ok: false, reason: `route must list some of: ${routeKeys.join(", ")}.`, field: "route" };
    }
    const places = Array.isArray(args.places) ? args.places.map(p => String(p).trim()).filter(Boolean).slice(0, 4) : [];
    const checked = checkQuery({
      category: args.category,
      colours: args.colours || [],
      lost_from: args.lost_from,
      lost_to: args.lost_to || args.lost_from,
      zones: places,
    }, new Date());
    if (!checked.ok) {
      return checked;
    }
    const report = {
      category: args.category,
      colours: [...(args.colours || [])],
      lost_from: args.lost_from,
      lost_to: args.lost_to || args.lost_from,
      lost_days: args.lost_from === (args.lost_to || args.lost_from)
        ? readableDay(args.lost_from)
        : `${readableDay(args.lost_from)} to ${readableDay(args.lost_to)}`,
      route: [...route],
      places,
    };
    this.report = report;
    this.version += 1;
    this.renderReport();
    this.renderDesks();
    const desks = LOSTLINE.desks.filter(d => route.includes(d.key));
    return {
      ok: true,
      report: structuredClone(report),
      desks_to_ask: desks.map(d => ({ tool: d.tool, desk: d.name, request: LostlinePage.searchRequest(report, d) })),
      note: "Call every tool in desks_to_ask in one reply, each with its request unchanged.",
    };
  }

  /**
   * The SEARCH command one desk gets: only the item's kind, colours, dates and the
   * places on that desk's own patch. Never a name, phone, email or free text.
   */
  static searchRequest(report, desk) {
    // A place names a zone when every word of the place is in the zone's name, so
    // "Line 2" picks "Line 2 trains" and not "Line 1 trains".
    const wordsOf = text => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const zones = desk.zones.filter(z => report.places.some(p => {
      const placeWords = wordsOf(p);
      const zoneWords = new Set(wordsOf(z));
      return placeWords.length > 0 && placeWords.every(w => zoneWords.has(w));
    }));
    let text = `SEARCH category=${report.category}`;
    if (report.colours.length) text += ` colours=${report.colours.join(",")}`;
    text += ` from=${report.lost_from} to=${report.lost_to}`;
    if (zones.length) {
      const withZones = `${text} zones=${zones.join(",")}`;
      text = withZones.length <= MAX_REQUEST ? withZones : text;
    }
    return text;
  }

  renderReport() {
    const f = this.form.elements;
    const r = this.report;
    f.category.value = r.category;
    f.colour.value = r.colours[0] || "";
    f.lost_from.value = r.lost_from;
    f.lost_to.value = r.lost_to;
    f.places.value = r.places.join(", ");
    for (const d of LOSTLINE.desks) {
      f[`route-${d.key}`].checked = r.route.includes(d.key);
    }
    this.reportMessage.textContent = `Report saved: ${r.colours.join(" and ")} ${r.category}, lost ${r.lost_days}.`;
    this.reportMessage.className = "note";
  }

  renderDesks() {
    const items = [];
    for (const d of LOSTLINE.desks) {
      const li = this.doc.createElement("li");
      li.className = "desk";
      li.dataset.host = new URL(d.page).host;
      const onRoute = !this.report || this.report.route.includes(d.key);
      const name = this.doc.createElement("strong");
      name.textContent = d.name;
      const host = this.doc.createElement("span");
      host.className = "host";
      host.textContent = new URL(d.page).host;
      const status = this.doc.createElement("span");
      status.className = "status";
      status.dataset.state = onRoute ? "idle" : "off-route";
      status.textContent = onRoute ? "Not contacted" : "Not on your route";
      const link = this.doc.createElement("a");
      link.href = this.report ? LostlinePage.deskLink(d, this.report) : d.page;
      link.textContent = "Open the desk's own page";
      link.target = "_blank";
      link.rel = "noopener";
      li.append(name, host, status, link);
      items.push(li);
    }
    this.deskList.replaceChildren(...items);
  }

  static deskLink(desk, report) {
    const url = new URL(desk.page);
    url.searchParams.set("category", report.category);
    if (report.colours[0]) url.searchParams.set("colour", report.colours[0]);
    url.searchParams.set("from", report.lost_from);
    url.searchParams.set("to", report.lost_to);
    return url.href;
  }
}

if (typeof window !== "undefined" && document.querySelector("#report-form")) {
  LostlinePage.page = new LostlinePage(document);
  LostlinePage.page.start();
}
