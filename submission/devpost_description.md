**Live sites:** [lostline.vercel.app](https://lostline.vercel.app) and four desk origins: [airport](https://calder-airport-lost.vercel.app), [metro](https://calder-metro-lost.vercel.app), [stadium](https://riverside-stadium-lost.vercel.app), [taxi co-op](https://bluecab-lost.vercel.app). Bring your own model key; a free OpenRouter model is enough.

**Code and desk kit (MIT):** [github.com/seunghyeon1004/lostline](https://github.com/seunghyeon1004/lostline)

## Inspiration

Lose a bag between an airport and a stadium and it could be sitting at four desks: the airport, the metro, the stadium and the taxi co-op. Each one has its own form, phone line and opening hours. None of them can publish what they hold, because then anyone could claim it. So the owner repeats the same description four times and waits.

A central lost-and-found platform would fix the repetition, but it would also ask every desk to hand over its inventory and every visitor to hand over their details. An open agentic web lets us skip the platform: each desk keeps its own site, its own data and its own rules, and an agent carries the question between them.

## What it does

Lostline is an open agentic website. You describe the item once. Its assistant works out which desks are on your route and asks each of them, on that desk's own site, only after you approve a consent card for that desk.

- **One card per desk.** Each card names the desk's origin and shows the exact request that will be sent. You can allow, always allow, or decline. A desk that is off your route is never contacted.
- **Coarse matches only.** A desk answers with things like "blue backpack, found on Line 2, Dec 13". It never lists the details that prove ownership.
- **Prove it to the desk.** The desk asks a question only the owner can answer. Its own server checks the answer: three attempts, then a 15 minute lock. A correct answer returns a signed claim token.
- **Book the return in the desk's own window.** Booking is the irreversible step, so it opens a window on the desk's origin. That window is the only place you type your name and phone number. They never pass through any agent or model call.
- **See what left your browser.** A panel lists every cross-site request, built from the runtime's own trace and not from what the model says it did.

Port Calder, its four desks and all 160 items are fictional demo data.

## Technological Implementation

Five separate origins: Lostline plus four desk sites, each a conforming agentic website with its own `agent-manifest.json` (CORS open), resolved network JSON, actions file, `runtime.js` and page.

- **`lostline` network (one agent, `lostline_assistant`)** runs in the visitor's browser on the visitor's own key. It reads the report the visitor saved in the page form through a site action, then asks each on-route desk network after consent.
- **One `<desk>_desk` network per desk** runs in the visitor's browser, loaded from the desk's origin. It turns SEARCH, VERIFY and RETURN requests into the desk's shared actions.
- **Desk bridge actions** run in a hidden frame on the desk's origin: `get_desk_info`, `search_found` for any agent site, `verify_ownership` for trusted callers only.
- **`request_return`** opens a window on the desk's origin. It is irreversible; the owner picks a pickup slot and types contact details there.
- **`/api/desk`** is the desk's own server function: private inventory, coarse search, answer check with lockout, HMAC claim tokens, idempotent receipts.

Design choices that matter:

- **Deterministic code where decisions bind.** Which desks are on the route, and the fan-out to all of them, is page code and not a model choice. Matching, answer checking, lockout and token signing run on the desk's server. The model writes the report and carries messages.
- **Privacy by construction.** Inventories and answers never leave the desk's server. Desks never receive the visitor's key or chat. No `sly_data` is passed. Contact details exist only in the desk's own window.
- **Works on a small model.** The demo in the video runs on a free model (`nvidia/nemotron-3.5-lightning:free` through OpenRouter) on the visitor's own key. Each agent has a short job and few actions. If the provider rate-limits, the page retries up to four times and can resume a step without asking again for desks already approved.
- **Checked.** 23 unit and API tests and a 19-step full flow in a real browser pass locally and against the live sites. The repo's network check passes for every network and `check_partner` passes for all four desks. The official `conformance/check_site.mjs` (repo commit 0cd82ff, scripted-model mode) ends with Result: PASS for the submitted URL. Community checkers: TrustDesk reports VERIFIED with 18 of 18 checks on all five sites, Agent Atlas scores 100 of 100 on all five, and Petri reports no failures. These are community tools, not the official judging.

Known limits, stated plainly: the wrong-answer scene in the video was recorded with a scripted stand-in model, and the caption says so. Real-model runs are few because we used a free tier; in our runs the free model completed the whole flow, and one run stopped at a provider rate limit before we added retries. The final "try this step again" button after all retries fail has no automated test yet.

## Design

Lostline is meant to be a finished product, not a proof of concept. The page has one form and one conversation. Each desk on the route shows a live status: not contacted, asked, answered, waiting for your OK. Consent cards say in plain words who will be contacted and what will be sent. The irreversible step looks different on purpose: it leaves the chat and opens the desk's own window, with the desk's origin in the title. The receipt and the trace panel close the loop, so a visitor can check what happened without trusting the assistant's summary.

## Potential Impact

Transit operators, venues, airports and taxi firms each run a small lost-property desk. They cannot join a shared database without exposing what they hold, and most have no budget for integrations. With Lostline a desk only publishes its own site.

To make that real we ship a **desk kit** in the repo (MIT). `kit/make-desk.mjs` builds a complete desk site from one config entry and an inventory file: page, agent network, manifest, bridge, return window, server function and headers. Any agentic site, not only Lostline, can call a desk's `search_found`. `kit/make-lostline.mjs` builds a caller for a different city from a list of desks.

For the person who lost something, four forms become one description, and their phone number goes to one desk: the one that has the item.

## Quality of the Idea

Lost property is a case where the plain web fails and a platform is the wrong fix. The holders must not publish their data, the owner does not know which holder to ask, and the step that matters (handing the item over) must be decided by the holder under its own rules. That is the shape of problem the open agentic web is for: many independent sites, a question that has to travel, consent at each border, and a binding action that stays with the site that owns it.

## How we built it

Plain JavaScript and HTML on the Cognizant agentic-web browser runtime (vendored unchanged, Apache 2.0), five Vercel projects for five origins, one small server function per desk, and Playwright for the full-flow tests and for recording the video from the live pages. The visitor brings their own model key; nothing of ours sits between the visitor and the model.

## Challenges we ran into

- A small model sometimes asked only one desk. We moved the fan-out into page code, so every on-route desk is asked every time.
- The model once passed "airport" as a place and the airport desk searched only its rail platform. Places that only name an operator are now ignored.
- Free-tier rate limits stopped a run at the verify step. The page now retries, and resumes without repeating consent.

## What we learned

Keep the model's job small. Everything that binds someone (who is asked, whether an answer is right, whether a return is booked) is better as ordinary code on the site that owns the decision.

## What's next for Lostline

A step-by-step guide for desks, a signed agent card for each desk, a check on the assistant's final answer before it is shown, and a first real desk.
