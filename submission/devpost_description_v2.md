**Try it:** [lostline.vercel.app](https://lostline.vercel.app). Press "Ask the desks for the backpack". No key and no account needed. To run the same story on a real model, add your own key under "AI model settings"; a free one is enough.

**Code, desk kit and security notes (MIT):** [github.com/seunghyeon1004/lostline](https://github.com/seunghyeon1004/lostline)

## Inspiration

Sam flew in, took the metro to the stadium and came home without the backpack. It could be at the airport's desk, the metro's, the stadium's or the taxi company's. Each has its own form and its own opening hours. None of them will say in public what it holds, and they are right: a list of found bags is a shopping list for thieves. So Sam describes the same bag four times. Then somebody hands it in the next morning, and nobody tells Sam.

A shared database would save the typing. It would also put every desk's list and every owner's phone number in one company's hands. Lostline does it without that company. Each desk keeps its own website, its own list and its own rules, and an agent carries one short question from desk to desk.

## What it does

You describe the bag once. Lostline finds the desks on your route and asks each one on that desk's own site. Before it does, a card shows you the desk's address and the exact words that will be sent. You can say no to any of them.

- **A search gives little away.** A desk answers with the kind of item, its colour, the place and the day. What makes the bag unique stays on the desk's server.
- **You claim it at the desk.** "Claim this" opens a window on the desk's own site. It asks something only the owner can answer. There you also pick a time and leave your name and number. Lostline gets back a request number and the pickup time.
- **It is not over when nobody has it.** Your browser keeps the report, without your name or number. Press "Check again" tomorrow, and Lostline marks what has turned up since. To see this in the demo, hand in an umbrella at a desk's counter page and check again.
- **You can see what left your browser.** A panel lists every message to another site, taken from the runtime's own record and not from what the model says it did.

Port Calder, its four desks and their 160 items are invented.

## Technological Implementation

Five sites on five origins, each a complete agentic website with its own manifest, agent network and page. The runtime is Cognizant's, unchanged. Lostline's agent asks the desks' agents, and each desk's agent works only with its own server.

**Code decides, the model talks.** Page code picks the desks on the route, the dates and the message to each desk. The desk's server does the matching, checks the answer, locks an item after three wrong ones and signs the claim. The model understands the visitor and explains the result. So a small free model is enough: our real-model run on `nvidia/nemotron-3.5-lightning:free` found the bag, claimed it and got the right request number, with 13 model requests.

**Agents that do not trust each other.** Lostline can send a desk one of two fixed messages, a search or a claim. Anything else a model writes is stopped before you even see a card. A desk's answer is cut down to six checked fields before the model reads it. A hostile desk, a redirect, a question with instructions in it: each has a browser test that tries it. [SECURITY.md](https://github.com/seunghyeon1004/lostline/blob/main/SECURITY.md) lists every attack, what stops it, the test, and what we do not stop.

**Checked from outside.** 48 unit tests and 18 browser scenarios, among them a visitor who reads a card for 100 seconds and a provider that fails halfway through a claim. They read every request to a model and to a desk, and find no proof, name or phone number in them. The official `check_site.mjs` ends with PASS for all five sites.

## Design

The page is a route map. Each desk is a stop with its operator's sign and colour, and a stop stays an empty ring until you say yes to that desk. One look tells you who knows about your loss and who does not. The chat and the map sit side by side, so an answer and its source are in view together.

The step you cannot undo looks different on purpose. It leaves the chat and opens the desk's own window, with the same sign and the desk's own address. Everything also works with a keyboard and on a phone. An automatic check of 30 states against WCAG 2.2 AA (axe) finds nothing to fix.

## Potential Impact

Every airport, bus company and arena runs a desk like these, and hardly any can pay for an integration. The desk kit in the repo turns two files into a working desk site: one with the desk's facts, one with a list of found items as a spreadsheet would export it. Then:

- `npm run desk` builds the site: search page, claim form, staff counter, agent network and server function.
- `npm run check:desk -- <address>` tries a live desk as a stranger would. It fails the desk if a search leaks a question or an answer, or if a site the desk does not trust can open a claim.
- `npm run add:desk -- <address>` lets a caller add a desk by its address alone, from the facts the desk publishes.

Our tests build a fifth desk for a harbour ferry from its two files, put it online, check it and add it to a Lostline. Other agentic websites can ask the same desks without Lostline.

## Quality of the Idea

Lost property needs exactly what separate websites with agents can do. The owner does not know whom to ask. The holders must not publish what they have. And the decision to hand a bag over belongs to the desk that has it. A form on one site cannot do that, and a platform in the middle would have to be trusted with all of it.

## What is not done

No real desk has used it. The items are invented, the staff counter has no login because it is a demo, and nobody outside the project has reviewed the security. The number of wrong answers is limited for each network address, not for each item, and a real desk needs both.

## Built with

Plain JavaScript, HTML and CSS on the Cognizant agentic-web runtime (Apache 2.0), five Vercel projects, one small server function per desk, and Playwright for the browser tests.
