# Publish your own desk

With this kit, a lost-property desk gets its own site: a search page, a claim form, an assistant, and an agent network that other sites can ask. The desk keeps its list, its rules and its address. You need Node 22 or newer, a list of found items and a host that runs JavaScript functions, such as Vercel.

The kit makes a demo desk. [Before real owners use it](#before-real-owners-use-it) lists what is missing.

## 1. Get the kit

```shell
git clone https://github.com/seunghyeon1004/lostline
cd lostline
npm install
npx playwright install chromium    # for the check in step 5
cp -R kit/example my-desk
```

`my-desk` now holds the two files you change. The example is the lost-property desk of a harbour ferry.

## 2. Describe your desk

Change `my-desk/desk.json`. These facts are public. The build names each fact that is missing or not in the right form.

| Fact | What it is |
|---|---|
| `id`, `network` | Names with small letters and `_`. The network name ends in `_desk`: `harbour_ferry`, `harbour_ferry_desk` |
| `key`, `match_words` | One word for your kind of place, and the words that show a visitor was there: `ferry`; `boat`, `pier` |
| `prefix` | Three capital letters that start every item reference, such as `FER` |
| `project` | The name of the site's folder and hosting project |
| `name`, `short`, `operator`, `city` | How visitors know you |
| `zones` | The places where you find things |
| `hours` | Opening days (0 is Sunday) and times. The pickup times come from these |
| `holding_days`, `phone`, `location`, `courier` | What visitors ask about. `courier` is `null` when people have to come to you |
| `theme` | Your colour, dark enough for white text |
| `icon` | The sign beside your name: `plane`, `train`, `bus`, `ferry`, `taxi`, `stadium` or `bag` |

## 3. List what you found

`my-desk/items.csv` opens in any spreadsheet. Every row is one item.

| Column | What to write | Example |
|---|---|---|
| `found_on` | A date, or plain words | `2026-12-20`, `yesterday` |
| `item` | A common word | `rucksack`, `child's jacket` |
| `colours` | One or more basic colours | `black, white` |
| `place` | One of your `zones` | `Pier 3` |
| `question` | Something only the owner can answer. It must not give the answer away | `What hangs on the zip?` |
| `answer` | Single words. `/` stands between words that mean the same, `+` between things the owner must all say | `brass/gold + whistle` |
| `wrong_answers` | Likely guesses. An answer with one of these in it fails | `bear/coin` |

A search shows the first four columns. The last three stay on your server. Keep this file out of a public repo.

## 4. Build and publish

```shell
npm run desk -- --from my-desk --origin https://harbour-ferry-lost.example
```

Use the address your site will have. The build names every row it left out and why. Your site is now in `build/my-desks/<project>`. On Vercel:

```shell
cd build/my-desks/harbour-ferry-lost
npx vercel link
openssl rand -base64 32 | npx vercel env add DESK_SECRET production
npx vercel deploy --prod
```

`DESK_SECRET` signs the proof that somebody answered an item's question. Without it, the desk can search but not hand anything back.

Your desk's assistant answers with a small script. To let Claude answer visitors who bring no AI key, at your cost, make an [Anthropic API key](https://platform.claude.com/), give it a spending limit there, and add it before you deploy:

```shell
npx vercel env add SITE_AI_KEY production
```

The desk stops asking Claude after about 0.25 US dollars a day. `SITE_AI_DAILY_USD` sets another amount. Its own count is a rough one, so the limit on the key is the one to rely on.

Another host works too. It has to serve `public/` as files, send the headers in `vercel.json` and run the functions in `api/`, which take a standard `Request` and return a `Response`.

## 5. Check it from the outside

```shell
npm run check:desk -- https://harbour-ferry-lost.example
```

This starts a Lostline on your computer that knows only your desk. In a real browser it asks for every kind of item and looks at what comes back. Then it tries what has to fail: a wrong answer, a return without a proof, and your claim window, because your desk does not trust that caller.

```
PASS Its list of items is not served as a file
PASS Its server answers its own pages with this desk's facts
PASS Its server refuses other sites
PASS Nobody can list its items: a search needs a kind of item and a day
PASS Other sites can load its manifest, agent network and bridge
PASS Its agent answered all 16 searches, with 6 matches
PASS A search shows only coarse facts
PASS Every match is in the form that Lostline takes over
PASS Its claim window stays closed for a caller it does not trust
PASS It knows which items it has
PASS It refuses a wrong answer
PASS It books no return without a proof
```

A line with `NOT CHECKED` names what it could not try, such as a claim at a desk that has no items yet.

## 6. Let others ask you

Any agent site can now search your desk at `https://harbour-ferry-lost.example/harbour_ferry_desk`.

The claim window opens only for the caller you named in step 4 with `--caller`. Without one, that is `https://lostline.vercel.app`. The caller adds you by your address and gets your facts from your site:

```shell
npm run add:desk -- https://harbour-ferry-lost.example --env prod
npm run build:prod
```

`add:desk` prints your facts, so that a person reads them before they go into the caller's page.

To be added to our Lostline, open an issue with your address.

## Before real owners use it

- **Your records.** The demo forgets bookings after two hours, and two copies of its server can overwrite each other. Connect your own database in `core/desk-store.js`, behind the same methods, and read the items from it in `kit/desk-template/api/desk.js`.
- **Your staff.** The demo checks the owner's name and phone number and then drops them. Pass `onBooked({ receipt, contact })` to `createDeskHandler` in `api/desk.js`, and send the booking to the people at your counter.
- **The open counter.** `counter.html` lets anyone hand in an item, so that visitors of the demo can play the clerk. Put it behind your staff login, or remove the page and the `hand_in` operation.
- **Guesses from many addresses.** Three wrong answers lock an item for one visitor. Add a limit for each item. [SECURITY.md](../SECURITY.md) says why the demo has none.
- **The demo notices** on the pages, and the rules on personal data where you are.
