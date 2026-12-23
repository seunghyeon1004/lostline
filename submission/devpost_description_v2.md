Lostline asks every lost-property desk on your route for your bag. It asks each one on that desk's own site, and only after you say yes. You claim the bag in the desk's own window.

**Try it:** [lostline.vercel.app](https://lostline.vercel.app). Press "Ask the desks for the backpack". You need no key and no account. Claude Haiku 5.5 answers you, and we pay for it. When the day's budget is used up, a small script stands in for it, and the page says so.

**Code, desk kit and security notes (MIT):** [github.com/seunghyeon1004/lostline](https://github.com/seunghyeon1004/lostline)

## Inspiration

Sam flew in, took the metro to the stadium and came home without the backpack. It could be at the airport's desk, the metro's, the stadium's or the taxi company's. Each has its own form and its own opening hours. A careful desk does not publish what it holds, because a list of found bags is a shopping list for thieves. So Sam describes the same bag four times. Then somebody hands it in the next morning, and nobody tells Sam.

In 2025, [Brussels Airport](https://www.brusselsairport.be/en/pressroom/news/32-000-lost-items-in-2025) registered 31,861 lost or abandoned items. 23% of them went back to their owners.

A shared database would save the typing. It would also put every desk's list and every owner's phone number in one company's hands. Lostline does it without that company. Each desk keeps its own website, its own list and its own rules, and an agent carries one short question from desk to desk.

## What it does

You describe the bag once. Lostline finds the desks on your route and asks each one on that desk's own site. Before it does, a card shows you the desk's address and the exact words that will be sent. You can say no to any of them. "Always allow" ends the cards for that one desk until you load the page again.

- **A search gives little away.** A desk answers with the kind of item, its colour, the place and the day. What makes the bag unique stays on the desk's server.
- **You claim it at the desk.** "Claim this" opens a window on the desk's own site. It asks something only the owner can answer. There you also pick a time and leave your name and number. Lostline gets back a request number and the pickup time.
- **It is not over when nobody has it.** Your browser keeps the report, without your name or number. Press "Check again" tomorrow, and Lostline marks what has turned up since. To see this in the demo, hand in an umbrella at a desk's counter page and check again.
- **You can see what left your browser.** A panel lists every message to a desk and what the desk's server was asked. It is written by the code that sends them, not by the model.

Port Calder, its four desks and their 160 items are invented.

## Technological Implementation

Five sites on five origins, each a complete agentic website with its own manifest, agent network and page. The runtime is Cognizant's, unchanged. Lostline's agent asks the desks' agents, and each desk's agent works only with its own server.

**Code decides, the model talks.** Page code picks the desks on the route, the dates and the message to each desk. The desk's server does the matching, checks the answer, locks an item after three wrong ones and signs the claim. The model understands the visitor and explains the result. So a small model is enough. Claude Haiku 5.5 plays the whole story, from the lost bag to the request number, in 13 requests for about 0.6 US cents. `nvidia/nemotron-3.5-lightning:free` did it too, on 23 December.

**A model that visitors need not pay for.** A key of your own works, and then your messages go to your provider only. Without one, the site's server passes them to Claude within a daily budget that all five sites share. If the budget is gone or Claude fails, a script takes over in the middle of the conversation. It reads the same prompts and calls the same tools, so a claim that you have started still ends with a pickup time.

**Agents that do not trust each other.** Lostline's model can send a desk one thing, a claim with an item's reference. Page code writes the searches. Anything else the model writes is stopped before you even see a card. The desk's agent is not trusted either: apart from reading the desk's public facts, it can do only what your card says, with the values on your card. And Lostline's model never reads a desk's words. It gets a few fields of a match or a receipt, each checked, in sentences that Lostline writes. Browser tests play a desk that gives orders to Lostline's agent, asks its server for something else, sends a receipt that is not one, brings its own code or redirects to another site. [SECURITY.md](https://github.com/seunghyeon1004/lostline/blob/main/SECURITY.md) lists the attacks we tried, what stops each one, the test, and what we do not stop.

**Checked from outside.** 59 unit tests and 33 browser scenarios, among them a visitor who reads a card for 100 seconds and a provider that fails halfway through a claim. In the story of the backpack they read every request that the browser sends. The proof, the name and the phone number go to one place: the server of the desk that holds the bag. The official `check_site.mjs` ends with PASS for all five sites.

## Design

The page is a route map. Each desk is a stop with its operator's sign and colour, and a stop stays an empty ring until you say yes to that desk. The cards come one at a time, with a short pause between them, so a double click cannot say yes to two desks. The chat and the map sit side by side, so an answer and its source are in view together.

Claiming looks different on purpose. It leaves the chat and opens the desk's own window, with the same sign and the desk's own address. The desk's forms work with the keyboard alone. Two of the browser scenarios walk through 30 states, half of them on a phone's screen. Every page fits, and axe, the checker for WCAG 2.2 AA, finds nothing to fix.

## Potential Impact

A desk needs no integration project to take part. It writes one file of facts, exports its found items from a spreadsheet and hosts the site that the kit in our repo makes from the two. The aim is that owners' questions stop being phone calls, and that a claim arrives with the proof already checked. The kit has three commands:

- `npm run desk` builds the site: search page, claim form, staff counter, agent network and server function.
- `npm run check:desk -- <address>` tries a live desk as a stranger would. It fails the desk if a search leaks a question or an answer, if a wrong answer gets through, or if a site the desk does not trust can open a claim.
- `npm run add:desk -- <address>` lets a caller add a desk by its address alone, from the facts the desk publishes.

Our tests build a fifth desk for a harbour ferry from its two files, run it on their own computer, check it and add it to a Lostline. Any agentic website can search these desks, not only Lostline. The check itself is such a site.

## Quality of the Idea

Lost property needs exactly what separate websites with agents can do. The owner does not know whom to ask. The holders must not publish what they have. And the decision to hand a bag over belongs to the desk that has it. A form on one site cannot do that, and a platform in the middle would have to be trusted with all of it. A public register is the other way. Taiwan's police publish theirs as open data, so anyone can read what was found, where and when. Here the desk keeps its list and still answers the owner.

## What is not done

No real desk has used it. The items are invented, the staff counter has no login because it is a demo, and nobody outside the project has reviewed the security. The number of wrong answers is limited for each network address, not for each item, and a real desk needs both. It also needs its own database: the demo's bookings live in a cache and are forgotten after two hours.

## Built with

Plain JavaScript, HTML and CSS on the Cognizant agentic-web runtime (Apache 2.0), five Vercel projects with a few small server functions, Claude Haiku 5.5 through Anthropic's TypeScript SDK, and Playwright and axe-core for the browser tests.
