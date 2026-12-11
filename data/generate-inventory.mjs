// Writes the fictional demo inventory of every desk: data/inventory/<desk id>.json.
//
// Run: node data/generate-inventory.mjs
//
// The output is deterministic (fixed seed), so the demo and the tests are repeatable.
// Each item has a public part (category, colours, zone, age in days, question) and a
// private part (details, accepted answer words, decoy words). Only the desk's server
// reads the private part. All data is invented: no real people, brands or places.
import { mkdir, readFile, writeFile } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const ITEMS_PER_DESK = 40;

// Challenge questions per category. Each option is one possible truth for an item:
// the words an owner would use (accept groups, all needed) and a phrase for the details.
// The other options of the same question become the item's decoys, so a list of
// guesses fails.
const CHALLENGES = {
  backpack: [
    { q: "What hangs on the zip?", options: [
      { a: [["whistle"], ["brass", "gold", "golden", "metal", "copper"]], d: "brass whistle", key: "whistle" },
      { a: [["carabiner", "clip"], ["red"]], d: "red carabiner", key: "carabiner" },
      { a: [["bear", "teddy"]], d: "small teddy bear keyring", key: "bear" },
      { a: [["tag", "luggage"], ["leather"]], d: "leather luggage tag", key: "tag" },
    ] },
    { q: "What is in the front pocket?", options: [
      { a: [["charger", "cable"]], d: "a phone charging cable", key: "charger" },
      { a: [["sunglasses", "shades"]], d: "a pair of sunglasses", key: "sunglasses" },
      { a: [["notebook", "journal"]], d: "a spiral notebook", key: "notebook" },
      { a: [["banana", "fruit"]], d: "a banana", key: "banana" },
    ] },
  ],
  suitcase: [
    { q: "What is tied to the handle?", options: [
      { a: [["ribbon"], ["green"]], d: "green ribbon", key: "ribbon" },
      { a: [["strap", "belt"], ["rainbow", "striped", "stripe"]], d: "striped rainbow strap", key: "strap" },
      { a: [["pompom", "pom"]], d: "yellow pompom", key: "pompom" },
    ] },
    { q: "Which sticker is on the side?", options: [
      { a: [["lighthouse"]], d: "a lighthouse sticker", key: "lighthouse" },
      { a: [["penguin"]], d: "a penguin sticker", key: "penguin" },
      { a: [["cactus"]], d: "a cactus sticker", key: "cactus" },
    ] },
  ],
  handbag: [
    { q: "What colour is the lining?", options: [
      { a: [["leopard", "animal"]], d: "leopard print lining", key: "leopard" },
      { a: [["floral", "flower", "flowers"]], d: "floral lining", key: "floral" },
      { a: [["orange"]], d: "plain orange lining", key: "orange" },
    ] },
  ],
  wallet: [
    { q: "Which loyalty card is inside?", options: [
      { a: [["library"]], d: "a Port Calder library card", key: "library" },
      { a: [["coffee", "cafe"]], d: "a coffee shop stamp card", key: "coffee" },
      { a: [["gym", "fitness"]], d: "a gym membership card", key: "gym" },
      { a: [["cinema", "movie"]], d: "a cinema club card", key: "cinema" },
    ] },
  ],
  phone: [
    { q: "What is on the lock screen?", options: [
      { a: [["dog", "puppy"]], d: "a photo of a dog", key: "dog" },
      { a: [["beach", "sea", "ocean"]], d: "a beach at sunset", key: "beach" },
      { a: [["mountain", "mountains"]], d: "snowy mountains", key: "mountain" },
      { a: [["cat", "kitten"]], d: "a photo of a cat", key: "cat" },
    ] },
    { q: "What is special about the case?", options: [
      { a: [["glitter", "sparkly"]], d: "a glitter case", key: "glitter" },
      { a: [["crack", "cracked"]], d: "a cracked corner on the case", key: "crack" },
      { a: [["wallet", "card"], ["slot", "pocket", "holder"]], d: "a card slot on the back", key: "slot" },
    ] },
  ],
  keys: [
    { q: "What is on the key ring?", options: [
      { a: [["bottle"], ["opener"]], d: "a bottle opener", key: "opener" },
      { a: [["torch", "flashlight", "light"]], d: "a tiny torch", key: "torch" },
      { a: [["dice", "die"]], d: "a red dice", key: "dice" },
      { a: [["anchor"]], d: "a small anchor charm", key: "anchor" },
    ] },
  ],
  umbrella: [
    { q: "What does the handle look like?", options: [
      { a: [["duck"]], d: "a duck-head handle", key: "duck" },
      { a: [["wood", "wooden"]], d: "a curved wooden handle", key: "wooden" },
      { a: [["rubber"], ["grip"]], d: "a rubber grip handle", key: "rubber" },
    ] },
  ],
  jacket: [
    { q: "What is in the inside pocket?", options: [
      { a: [["ticket", "tickets"], ["concert", "gig", "show"]], d: "a concert ticket", key: "concert" },
      { a: [["glove", "gloves"]], d: "a pair of gloves", key: "gloves" },
      { a: [["receipt"]], d: "a supermarket receipt", key: "receipt" },
    ] },
    { q: "What badge is pinned on it?", options: [
      { a: [["rocket"]], d: "a rocket pin badge", key: "rocket" },
      { a: [["heart"]], d: "a heart pin badge", key: "heart" },
      { a: [["star"]], d: "a star pin badge", key: "star" },
    ] },
  ],
  scarf: [
    { q: "What pattern is on the scarf?", options: [
      { a: [["check", "checked", "tartan", "plaid"]], d: "a checked pattern", key: "tartan" },
      { a: [["stripe", "striped", "stripes"]], d: "stripes", key: "stripes" },
      { a: [["dots", "dot", "spots", "polka"]], d: "polka dots", key: "dots" },
    ] },
  ],
  headphones: [
    { q: "What is stuck on one ear cup?", options: [
      { a: [["sticker"], ["moon"]], d: "a moon sticker", key: "moon" },
      { a: [["tape"]], d: "a strip of tape", key: "tape" },
      { a: [["initials", "letters"]], d: "painted initials", key: "initials" },
    ] },
  ],
  laptop: [
    { q: "What is on the lid?", options: [
      { a: [["sticker", "stickers"], ["planet", "planets", "space"]], d: "planet stickers", key: "planets" },
      { a: [["scratch", "scratched"]], d: "a long scratch", key: "scratch" },
      { a: [["sleeve", "case"], ["felt"]], d: "a felt sleeve", key: "felt" },
    ] },
  ],
  "water bottle": [
    { q: "What is written or printed on it?", options: [
      { a: [["marathon", "run", "race"]], d: "a fun-run logo", key: "marathon" },
      { a: [["name", "written"]], d: "a hand-written first name", key: "name" },
      { a: [["whale"]], d: "a whale print", key: "whale" },
    ] },
  ],
  glasses: [
    { q: "What is the glasses case like?", options: [
      { a: [["hard"], ["case"]], d: "a hard case", key: "hard" },
      { a: [["pouch", "soft", "cloth"]], d: "a soft cloth pouch", key: "pouch" },
      { a: [["no", "none", "without"]], d: "no case", key: "none" },
    ] },
  ],
  "id card": [
    { q: "Which organisation issued the card?", options: [
      { a: [["university", "college", "student"]], d: "a student card", key: "student" },
      { a: [["hospital", "clinic"]], d: "a hospital staff card", key: "hospital" },
      { a: [["library"]], d: "a library card", key: "library" },
    ] },
  ],
  toy: [
    { q: "What kind of toy is it?", options: [
      { a: [["rabbit", "bunny"]], d: "a plush rabbit", key: "rabbit" },
      { a: [["dinosaur", "dino"]], d: "a plastic dinosaur", key: "dinosaur" },
      { a: [["robot"]], d: "a wind-up robot", key: "robot" },
    ] },
  ],
  book: [
    { q: "What is used as a bookmark?", options: [
      { a: [["ticket", "train"]], d: "a train ticket", key: "ticket" },
      { a: [["leaf"]], d: "a pressed leaf", key: "leaf" },
      { a: [["photo", "photograph"]], d: "a photo", key: "photo" },
    ] },
  ],
};

const PALETTE = {
  backpack: ["blue", "black", "navy", "grey", "green", "red"],
  suitcase: ["black", "silver", "blue", "red", "purple"],
  handbag: ["black", "brown", "beige", "red"],
  wallet: ["black", "brown", "blue"],
  phone: ["black", "white", "blue", "pink", "silver"],
  keys: ["silver", "gold"],
  umbrella: ["black", "yellow", "blue", "red"],
  jacket: ["black", "navy", "green", "beige", "yellow"],
  scarf: ["red", "grey", "green", "blue"],
  headphones: ["black", "white", "pink"],
  laptop: ["silver", "grey", "black"],
  "water bottle": ["blue", "green", "silver", "orange"],
  glasses: ["black", "brown"],
  "id card": ["white", "blue"],
  toy: ["brown", "green", "yellow", "pink"],
  book: ["red", "blue", "white"],
};

/**
 * A small seeded random generator (mulberry32), so the data is the same on every run.
 *
 * :param seed: An integer.
 * :return: A function that returns numbers in [0, 1).
 */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(random, list) {
  return list[Math.floor(random() * list.length)];
}

/**
 * Make an item id that cannot be guessed from its position, such as "MET-4K7Q".
 */
function makeId(random, prefix, used) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (;;) {
    let id = `${prefix}-`;
    for (let i = 0; i < 4; i++) {
      id += alphabet[Math.floor(random() * alphabet.length)];
    }
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
}

/**
 * Build one item from a category, colours and the chosen challenge option.
 */
function buildItem({ id, category, colours, daysAgo, zone, challenge, option }) {
  const decoys = challenge.options.filter(o => o !== option).map(o => o.key);
  return {
    id,
    category,
    colours,
    days_ago: daysAgo,
    zone,
    question: challenge.q,
    accept: option.a,
    decoys,
    details: `${colours.join(" and ")} ${category}; ${challenge.q.replace(/\?$/, "").toLowerCase()}: ${option.d}.`,
  };
}

function option(category, questionIndex, key) {
  const challenge = CHALLENGES[category][questionIndex];
  return { challenge, option: challenge.options.find(o => o.key === key) };
}

// Hand-written items that the demo and the tests rely on, including confusable pairs.
const FIXED = {
  calder_metro: [
    { category: "backpack", colours: ["blue"], daysAgo: 1, zone: "Line 2 trains", ...option("backpack", 0, "whistle"), demo: "hero" },
    { category: "backpack", colours: ["navy"], daysAgo: 2, zone: "Stadium Station", ...option("backpack", 1, "notebook") },
    { category: "umbrella", colours: ["black"], daysAgo: 1, zone: "Central Station", ...option("umbrella", 0, "wooden") },
  ],
  calder_airport: [
    { category: "backpack", colours: ["blue", "grey"], daysAgo: 1, zone: "Arrivals hall", ...option("backpack", 0, "carabiner"), demo: "confusable" },
    { category: "suitcase", colours: ["silver"], daysAgo: 3, zone: "Terminal 2", ...option("suitcase", 1, "lighthouse") },
  ],
  riverside_stadium: [
    { category: "backpack", colours: ["blue"], daysAgo: 0, zone: "North Stand", ...option("backpack", 0, "bear"), demo: "confusable" },
    { category: "scarf", colours: ["red"], daysAgo: 1, zone: "South Stand", ...option("scarf", 0, "tartan") },
  ],
  bluecab: [
    { category: "phone", colours: ["black"], daysAgo: 1, zone: "Airport rank", ...option("phone", 0, "dog") },
    { category: "backpack", colours: ["black"], daysAgo: 1, zone: "Stadium rank", ...option("backpack", 1, "charger") },
  ],
};

async function main() {
  const config = JSON.parse(await readFile(new URL("kit/desks.config.json", ROOT), "utf8"));
  await mkdir(new URL("data/inventory/", ROOT), { recursive: true });
  let seed = 20261211;
  const summary = [];
  for (const desk of config.desks) {
    const random = seeded(seed++);
    const used = new Set();
    const items = [];
    for (const fixed of FIXED[desk.id] || []) {
      const item = buildItem({ id: makeId(random, desk.prefix, used), ...fixed });
      if (fixed.demo) {
        item.demo = fixed.demo;
      }
      items.push(item);
    }
    const categories = Object.keys(CHALLENGES);
    while (items.length < ITEMS_PER_DESK) {
      const category = pick(random, categories);
      const first = pick(random, PALETTE[category]);
      const colours = random() < 0.25 ? [first, pick(random, PALETTE[category].filter(c => c !== first))] : [first];
      const challenge = pick(random, CHALLENGES[category]);
      items.push(buildItem({
        id: makeId(random, desk.prefix, used),
        category,
        colours,
        // Fixed items take the newest days; generated ones spread over the holding period.
        daysAgo: 2 + Math.floor(random() * Math.min(desk.holding_days - 2, 26)),
        zone: pick(random, desk.zones),
        challenge,
        option: pick(random, challenge.options),
      }));
    }
    await writeFile(new URL(`data/inventory/${desk.id}.json`, ROOT), `${JSON.stringify({ desk: desk.id, fictional: true, items }, null, 1)}\n`);
    summary.push(`${desk.id}: ${items.length}`);
  }
  console.log(`Wrote inventories (${summary.join(", ")}).`);
}

await main();
