// Plain words to search fields. Today is Friday, December 11, 2026.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { categoryFromWords, coloursFromWords, daysFromWords, namesItem, routeFromWords, zonesFromWords } from "../../core/words.js";

const NOW = new Date("2026-12-11T10:30:00Z");
const { desks } = JSON.parse(await readFile(new URL("../../kit/desks.config.json", import.meta.url), "utf8"));

test("the item, its colours and the route come out of a visitor's own sentence", () => {
  const cases = [
    ["I lost my blue backpack yesterday between the airport and the stadium. I took the metro, Line 2.", "backpack", ["blue"], ["airport", "metro", "stadium"], ["Line 2 trains"]],
    ["I left my green umbrella in a cab to the stadium today.", "umbrella", ["green"], ["stadium", "cab"], []],
    ["My dark blue rucksack is gone, I think on the subway", "backpack", ["navy"], ["metro"], []],
    ["Black iPhone, Blue Cab from the airport rank", "phone", ["black"], ["airport", "cab"], ["Airport rank"]],
    ["lost keys at the match", "keys", [], ["stadium"], []],
    ["Where is my teddy bear?", "toy", [], [], []],
    ["hello there", null, [], [], []],
  ];
  for (const [words, category, colours, route, zones] of cases) {
    assert.equal(categoryFromWords(words), category, words);
    assert.deepEqual(coloursFromWords(words), colours, words);
    assert.deepEqual(routeFromWords(words, desks), route, words);
    assert.deepEqual(zonesFromWords(words, desks), zones, words);
  }
});

test("days come out of plain words", () => {
  const cases = {
    "yesterday": ["2026-12-10", "2026-12-10"],
    "the day before yesterday": ["2026-12-09", "2026-12-09"],
    "two days ago": ["2026-12-09", "2026-12-09"],
    "in the last 5 days": ["2026-12-06", "2026-12-11"],
    "this morning": ["2026-12-11", "2026-12-11"],
    "on Wednesday": ["2026-12-09", "2026-12-09"],
    "last Friday": ["2026-12-04", "2026-12-04"],
    "on Dec 3rd": ["2026-12-03", "2026-12-03"],
    "3 of November": ["2026-11-03", "2026-11-03"],
    "between 2026-12-01 and 2026-12-04": ["2026-12-01", "2026-12-04"],
  };
  for (const [words, [from, to]] of Object.entries(cases)) {
    assert.deepEqual(daysFromWords(words, NOW), { lost_from: from, lost_to: to, understood: true }, words);
  }
  assert.deepEqual(daysFromWords("a while back", NOW), { lost_from: "2026-12-08", lost_to: "2026-12-11", understood: false });
});

test("an item is named by its reference, however the visitor writes it", () => {
  for (const words of ["Claim MET-E82M", "met-e82m please", "It is MET - E82M.", "MET\u2011E82M, that one", "(MET\u2013E82M)", "MET-E82M은 제 가방이에요", "我的是MET-E82M", "ＭＥＴ－Ｅ８２Ｍ"]) {
    assert.ok(namesItem(words, "MET-E82M"), words);
  }
  for (const words of ["", undefined, "The metro one", "MET-E82", "MET-E82MX", "CAMET-E82M", "MET, E82M", "MET-E83M", "AIR-E82M"]) {
    assert.ok(!namesItem(words, "MET-E82M"), String(words));
  }
  // What a model may make of the route: AIR-PORT, STA-DIUM and CAB-FROM look like references.
  const route = "I lost it in a cab from the airport to the stadium";
  for (const item of ["AIR-PORT", "STA-DIUM", "CAB-FROM"]) assert.ok(!namesItem(route, item), item);
});
