# Lostline

Lost and found across independent desks, with no platform in the middle.

You lost a bag somewhere between the airport and the stadium. It could be at four desks. Each has its own form, phone line and hours, and none can publish what it holds, because then anyone could claim it. So you describe the same bag four times and wait.

With Lostline you describe it once. Its assistant asks each desk on your route, on that desk's own site, and only after you say yes to that desk. A desk answers with a coarse match, such as "blue backpack, found Tuesday, Line 2 trains". You prove it is yours in the desk's own window and pick a pickup time there. Lostline gets back the request number and the pickup. It never learns your proof, your name or your phone number.

On the page the desks are stops on a line. A stop stays an empty ring until you say yes to that desk, so you see at a glance who knows about your loss.

![Lostline after a search. The airport's and the metro's stops are filled and show one backpack each. The stadium's stop is an empty ring, because the visitor said no to it](docs/lostline.png)

Port Calder, its four desks and all their items are invented.

## Try it

Open [lostline.vercel.app](https://lostline.vercel.app). You need no account and no AI key.

1. Press "Ask the desks for the backpack" and answer the three cards. Decline one, and that desk is never contacted.
2. Press "Claim this" on the blue backpack from the metro. The metro's own window asks what hangs on the zip. It is a small brass whistle.
3. Look at "What left your browser".
4. Press "Look for something not handed in yet". No desk has the umbrella. Hand one in at the cab desk's demo counter, go back and press "Check again".

You talk to an AI model, Claude Haiku 5.5, and we pay for it. When the day's budget is used up, a small script answers instead, and the page says so. To use a model of your own, add a key from any OpenAI-compatible provider in "AI model settings". It stays in your browser.

## How it works

Five sites on five addresses. Each is an [agentic website](https://github.com/cognizant-ai-labs/agentic-web) with its own agent network, and all agents run in the visitor's browser.

| Part | Where it runs | What it does |
|---|---|---|
| Lostline's assistant | The visitor's browser | Turns the visitor's words into a report and asks every desk on the route. It has three actions: read the page's state, search, and check again |
| A desk's assistant | The visitor's browser, loaded from the desk's site | Searches this desk and opens its claim form |
| A desk's bridge | A hidden frame on the desk's site | Shares the search with any agent site, and the claim window only with callers the desk trusts |
| The claim window | A window on the desk's site | The owner answers the item's question, picks a pickup time and types their contact details |
| `/api/desk` | The desk's own server | Keeps the private list. Does the matching, checks answers, locks after three wrong ones, signs claim tokens and books returns |
| `/api/ai` | Each site's own server | Lets Claude answer visitors who bring no AI key, within a daily budget. A script stands in when Claude cannot |

A model reads what the visitor writes and talks to them. Everything that binds somebody is ordinary code: who is asked, what may be sent, which item may be claimed, whether an answer is right, whether a return is booked. A desk's agent comes from the desk's site, so Lostline does not trust it either: only what you saw on the card goes to the desk's server. [SECURITY.md](SECURITY.md) lists what could go wrong, what stops it, and the test that tries it.

## Publish your own desk

Two files, `desk.json` and `items.csv`, become a complete desk site: page, claim form, assistant, agent network, bridge, server and headers. One command checks it from the outside, and another adds it to a Lostline by its address. [docs/PUBLISH_YOUR_DESK.md](docs/PUBLISH_YOUR_DESK.md) goes through it.

## Run it here

```shell
npm install
npx playwright install chromium
npm run build:local     # builds the five sites and checks every agent network
npm run dev             # Lostline on http://localhost:8700, the desks on 127.0.0.1:8701 to 8704
npm test                # the rules, the servers, the kit
npm run test:e2e        # visitors, hostile desks and accessibility, in a real browser against all five sites (stop "npm run dev" first)
```

Without more, the script answers on your computer. With an Anthropic API key in `SITE_AI_KEY`, Claude does, and `npm run test:real` plays the whole story with it for less than a cent. `npm run check:live` looks at the published sites, including the sign-in pages of the AI providers, which can change without us.

## Folders

| Folder | What is in it |
|---|---|
| `core/` | The rules: matching, claims, the desk's server, the AI model's budget and its stand-in |
| `kit/` | The page templates and the builders for Lostline and the desks |
| `data/` | The invented items, and the script that makes them |
| `tools/` | Local server, deploy, checks |
| `vendor/agentify/` | The organisers' browser runtime and build scripts, unchanged |

## Licence

MIT. `vendor/agentify/` comes from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) under the Apache License 2.0. The sign lettering is [Barlow](https://github.com/jpt/barlow) by Jeremy Tribby, under the SIL Open Font License (`kit/shared/fonts/`).
