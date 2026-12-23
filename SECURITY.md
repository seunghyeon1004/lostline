# Security

A lost-property desk has a secret: what makes an item unique. Anyone who learns it can take the item home. The owner has secrets too: a name, a phone number, sometimes an address, and the key to their AI provider.

Lostline does not trust the model, the desks or the visitor to keep these safe. Models read text from other sites, and that text can try to change what they do. So every rule below is ordinary code, outside any model, and has a test that tries to break it.

| Somebody tries to | What stops them | Test |
|---|---|---|
| Browse what a desk holds | A search needs a kind of item and a day. It returns at most five coarse matches, and never a question or an answer | `desk-core`: no search at any desk ever shows a question, an answer, a decoy or a detail |
| Guess an owner's answer | Three tries, then 15 minutes locked. Every copy of the server counts them, and one copy takes guesses that arrive together one by one. A list of guesses fails | `desk-core`: right answers pass; wrong ones, lists of guesses and decoys fail. `desk-api`: guesses sent at the same time still get three tries |
| Book the same item twice | One booking at a time. An item handed in at the counter goes to one owner | `desk-api`: returns and hand-ins sent at the same time all count |
| Book without answering | The desk signs a claim token with its own secret, for one item and at most two hours | `desk-core`: a claim token works this hour and the next, for one item and one desk's secret |
| Make Lostline's model pass on what the owner typed | The model can send a desk one thing, a claim with an item's reference. Lostline's own code writes the searches. Everything else is stopped before the visitor even sees a card | `hostile-desk`: a desk's words do not reach Lostline's model, and the model cannot pass on the owner's details. `sam`: a proof typed in the chat is not passed on |
| Get a yes that was meant for another desk | The cards come one at a time, and the next one waits 0.6 seconds. A yes counts for one message to one desk | `sam`: a double click on one card does not answer the next one |
| Let a desk's agent send more than the visitor allowed | It decides nothing. Whatever its model picks, only the action and the values on the card go to the desk's server. It may also ask for the desk's public facts | `hostile-desk`: a desk's agent sends what the visitor allowed, whatever it decides itself |
| Bring more than an agent into Lostline's page | A desk's files must be on the desk's own site. Its agent gets its own site's actions and nothing else: no code, no other server, no other agent | `hostile-desk`: a desk is not used when its agent is on another site, brings code or calls another server |
| Hide instructions in a desk's answer, or a booking that is none | The model never reads a desk's words. Lostline takes five fields of a match and five of a receipt from the desk's server, checks each one, and writes the sentence itself. A receipt that does not fit is not called a booking | `hostile-desk`: only checked fields of a search answer reach the page and the model. A receipt that is not one is not called a booking |
| Hide instructions in a desk's name or places | Every fact is one short line without markup, and `add:desk` prints them all for a person to read. A form cannot tell a name from an order. If one gets through, the model can still send nothing but claims, each on a card | `kit-input`: a desk's facts are checked for their form before a caller uses them |
| Talk to the assistant before these limits are in place | The page puts them around the runtime before anyone can type. If that fails, it takes the chat away | `sam`: without its own limits around it, the chat does not run |
| Send the visitor to another site after they agreed to this one | Requests to a desk do not follow redirects | `hostile-desk`: a desk that redirects to another site is not followed |
| Open a desk's claim window from a site the desk does not know | The desk lists the callers it trusts. The runtime checks the caller's origin | `kit`: the example desk is built, passes the check and joins a Lostline |
| Call a desk's server from another website | It answers its own pages only: no CORS header, JSON bodies only, cross-site requests refused | `desk-api`: the API refuses other sites, other methods, other formats, bad JSON and unknown operations |
| Run a script in a page, or put a page in a frame | A content security policy and Trusted Types on every page. Only the bridge can be framed, because other sites need it | `hostile-desk`: the page runs no foreign script, turns no text into HTML and cannot be framed |
| Get the visitor's AI key | It stays in their browser, in Lostline's storage, and goes to their provider only | `own-key`: a claim survives a provider that is rate limited and then down. The desk's site has no key |
| Spend the money behind the model that answers visitors without a key | The sites share a budget for each day, and one visitor gets at most 40% of it. When it is used up, the script answers. This count is a rough one, because it lives in a shared cache. The limit that always holds is on the key itself: Anthropic stops it at an amount for each month. The key is on the server only | `site-model`: the allowance: a share for each visitor, a limit for the day, a new day |
| Use that model for something else | It answers only a page of the same site, and only a prompt with the exact instructions of one of our agents. A program can imitate both, and then the two limits above hold | `site-model`: the script answers in Claude's place, and the reply says so |

The unit tests are in `tests/unit`, the others in `tests/e2e`. Run them with `npm test` and `npm run test:e2e`. `npm run check:desk -- <address>` tries a desk that is already online.

## What this does not stop

- **Many addresses.** Wrong answers are counted for each network address. Somebody with many addresses gets three tries from each. A real desk should also set a limit for each item. The demo has none, because one visitor could then lock an item for all the others.
- **Two copies of a desk's server in the same second.** They share their counts and bookings through a cache that has no atomic writes and shows a new record to the other copy up to a second later. Guesses that reach both copies in that time can get a few tries more, and two bookings of one item could both go through. A real desk counts and books in its own database.
- **People who know the bag.** A friend may know what hangs on the zip. That is why the counter asks for photo ID in the name on the request.
- **What you type in the chat.** An AI model reads it. Without a key of your own, your messages go through this site's server to Anthropic. The server keeps and logs none of them, and Anthropic [normally deletes them within 30 days](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data). With your own key they go to your provider only. Lostline does not pass a proof on to a desk, but the model has read it. The desk's own form sends nothing to any model.
- **What the host's log shows.** A search is in the address of a request to the desk, so the kind of item, colours, days and places stand in the hosting company's log for a while, next to the network address. Our own servers log no message, and they know a visitor only by a code that is made from the address with a secret.
- **Using up the day's AI budget.** Somebody with a few addresses can do that. The sites then answer with the script until midnight UTC, and everything except free conversation still works.
- **What a desk learns.** A desk you allow gets the kind of item, its colours, the days and the places. Like any website, it also sees your network address.
- **The demo's own secrets.** The items and answers here are invented and in this public repo. A real desk keeps its list out of it.

Nobody outside the project has reviewed this code. If you find a hole, open an issue: every item is invented, so a public report harms nobody.
