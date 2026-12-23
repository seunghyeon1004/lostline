# Security

A lost-property desk has a secret: what makes an item unique. Anyone who learns it can take the item home. The owner has secrets too: a name, a phone number, sometimes an address, and the key to their AI provider.

Lostline does not trust the model, the desks or the visitor to keep these safe. Models read text from other sites, and that text can try to change what they do. So every rule below is ordinary code, outside any model, and has a test that tries to break it.

| Somebody tries to | What stops them | Test |
|---|---|---|
| Browse what a desk holds | A search needs a kind of item and a day. It returns at most five coarse matches, and never a question or an answer | `desk-core`: no search at any desk ever shows a question, an answer, a decoy or a detail |
| Guess an owner's answer | Three tries, then 15 minutes locked. Every copy of the server counts them, and one copy takes guesses that arrive together one by one. A list of guesses fails | `desk-core`: right answers pass; wrong ones, lists of guesses and decoys fail. `desk-api`: guesses sent at the same time still get three tries |
| Book the same item twice | One booking at a time. An item handed in at the counter goes to one owner | `desk-api`: returns and hand-ins sent at the same time all count |
| Book without answering | The desk signs a claim token with its own secret, for one item and at most two hours | `desk-core`: a claim token works this hour and the next, for one item and one desk's secret |
| Make Lostline's model pass on what the owner typed | Lostline sends a desk one of two fixed messages, a search or a claim. Everything else is stopped before the visitor even sees a card | `hostile-desk`: a desk cannot use Lostline's agent to send the owner's details to another desk. `sam`: a proof typed in the chat is not passed on |
| Get a yes that was meant for another desk | The cards come one at a time, and the next one waits 0.6 seconds. A yes counts for one message to one desk | `sam`: a double click on one card does not answer the next one |
| Let a desk's agent send more than the visitor allowed | It decides nothing. Whatever its model picks, only the action and the values on the card go to the desk's server. It may also ask for the desk's public facts | `hostile-desk`: a desk's agent sends what the visitor allowed, whatever it decides itself |
| Bring more than an agent into Lostline's page | A desk's files must be on the desk's own site. Its agent gets its own site's actions and nothing else: no code, no other server, no other agent | `hostile-desk`: a desk is not used when its agent is on another site, brings code or calls another server |
| Hide instructions in a desk's answer | Lostline takes five fields of a match from the desk's server and checks each one. The model gets only those. After a claim it does read the desk's reply, and can then still send only the two fixed messages above, each on a card | `hostile-desk`: only checked fields of a search answer reach the page and the model |
| Hide instructions in a desk's name or places | Every fact is one short line without markup, and `add:desk` prints them all for a person to read. A form cannot tell a name from an order. If one gets through, the model can still send only the two messages above | `kit-input`: a desk's facts are checked for their form before a caller uses them |
| Send the visitor to another site after they agreed to this one | Requests to a desk do not follow redirects | `hostile-desk`: a desk that redirects to another site is not followed |
| Open a desk's claim window from a site the desk does not know | The desk lists the callers it trusts. The runtime checks the caller's origin | `kit`: the example desk is built, passes the check and joins a Lostline |
| Call a desk's server from another website | It answers its own pages only: no CORS header, JSON bodies only, cross-site requests refused | `desk-api`: the API refuses other sites, other methods, other formats, bad JSON and unknown operations |
| Run a script in a page, or put a page in a frame | A content security policy and Trusted Types on every page. Only the bridge can be framed, because other sites need it | `hostile-desk`: the page runs no foreign script, turns no text into HTML and cannot be framed |
| Get the visitor's AI key | It stays in their browser, in Lostline's storage, and goes to their provider only | `own-key`: a claim survives a provider that is rate limited and then down. The desk's site has no key |

The unit tests are in `tests/unit`, the others in `tests/e2e`. Run them with `npm test` and `npm run test:e2e`. `npm run check:desk -- <address>` tries a desk that is already online.

## What this does not stop

- **Many addresses.** Wrong answers are counted for each network address. Somebody with many addresses gets three tries from each. A real desk should also set a limit for each item. The demo has none, because one visitor could then lock an item for all the others.
- **Two copies of a desk's server in the same instant.** They share their counts and bookings through a cache that has no atomic writes. Guesses that reach both copies at once can get a few tries more, and two bookings of one item could both go through. A real desk counts and books in its own database.
- **People who know the bag.** A friend may know what hangs on the zip. That is why the counter asks for photo ID in the name on the request.
- **What you type in the chat.** With your own AI key, your messages go to your AI provider. Lostline does not pass a proof on to a desk, but your provider has read it. The desk's own form sends nothing to any model.
- **What a desk learns.** A desk you allow gets the kind of item, its colours, the days and the places. Like any website, it also sees your network address.
- **The demo's own secrets.** The items and answers here are invented and in this public repo. A real desk keeps its list out of it.

Nobody outside the project has reviewed this code. If you find a hole, open an issue: every item is invented, so a public report harms nobody.
