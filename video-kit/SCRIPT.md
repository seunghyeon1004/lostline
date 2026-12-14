# Lostline demo video: script and shot list

Length: 1:50.5 (cap 2:00). Sixteen clips in `clips/`, in this order, each already cut to its slot.
Written to be understood with the sound off: every point the voiceover makes is also on screen,
either in the footage or in the caption.

What the footage is:

- Shots 03, 04a, 04b, 06a, 06b, 07, 08 and 09 come from one continuous take on the live sites, run by a
  real free model (`nvidia/nemotron-3.5-lightning:free` through OpenRouter, the key held only in the
  test browser). Waiting for the model is sped up (1.5x to 2.9x); nothing else is changed.
- Shot 05 (the refused wrong answer) comes from a separate take on the same live sites that uses a
  scripted stand-in model, so the refusal is repeatable. Its caption says so.
- Shots 02, 11 and 12 are the live sites, their published files and two community checkers.
  Shots 01, 10 and 13 are title cards made in HTML.
- The yellow ring is a pointer marker added by the recorder, so viewers can follow the clicks.

Voiceover pace: about 2.5 words a second. Each line fits its slot.

| # | Time | Clip | On screen | Caption (burn in) | Voiceover |
|---|---|---|---|---|---|
| 1 | 0:00.0 to 0:08.5 | `01-problem.mp4` | Title card: the backpack and the four desks, each with its own site, form and hours | One lost bag. Four separate lost-property desks. | You lost a backpack between the airport and the stadium. Four desks might have it, and none can publish what they found. |
| 2 | 0:08.5 to 0:15.5 | `02-four-desk-sites.mp4` | The four desk sites, one after another, each on its own address | Four independent sites. Each keeps its records private. | Each desk runs its own site. Publishing their records would let anyone claim your bag. |
| 3 | 0:15.5 to 0:22.5 | `03-lostline-report.mp4` | Lostline: the visitor types one sentence about the bag and the route | Describe it once, in plain words. Your own AI key stays in your browser. | On Lostline you describe it once. The assistant runs in your browser, on your own AI key. |
| 4 | 0:22.5 to 0:31.5 | `04a-consent-per-desk.mp4` | A consent card for the airport, then the metro, then the stadium, each allowed; desk statuses change | One consent card per desk. The cab desk is not on the route, so it is never contacted. | Lostline works out your route and asks each desk on it, one consent card at a time. The off-route cab desk is never contacted. |
| 5 | 0:31.5 to 0:36.5 | `04b-matches.mp4` | Three coarse matches, each with the desk's question | Desks answer with coarse matches and a question only the owner can answer. | Each desk's own agent searches its records and sends back coarse matches. |
| 6 | 0:36.5 to 0:42.5 | `05-wrong-answer-refused.mp4` | "a red carabiner" is refused: 2 attempts left | Wrong answer refused by the desk's server. 3 tries, then a lock. (Retake with a scripted stand-in model.) | A wrong answer is refused by the desk's own server, with a limit on tries. |
| 7 | 0:42.5 to 0:45.5 | `06a-answer-sent.mp4` | The visitor answers the metro desk's question | The visitor answers in their own words. | The right answer... |
| 8 | 0:45.5 to 0:52.5 | `06b-verified-claim-token.mp4` | Consent card for the metro desk; "Verified" with a claim token | Verified on the metro desk's server. Claim token issued. | ...is verified on the metro desk's server, which issues a claim token. |
| 9 | 0:52.5 to 1:00.0 | `07-book-return-consent.mp4` | "Yes, please book the return", another consent card, then the prompt to open the desk's window | Booking is irreversible, so it happens on the desk's own site. | Booking the return can't be undone, so it opens on the desk's own site. |
| 10 | 1:00.0 to 1:08.0 | `08-desk-window.mp4` | The metro desk's own window: pickup time, name and phone, Book this return | Your name and phone go only to this desk, from its own window. | Your name and phone go only to that desk, typed into its own window. |
| 11 | 1:08.0 to 1:17.5 | `09-receipt-and-trace.mp4` | Return booked with a request number; the "What left your browser" panel: 3 desks contacted, personal details through any agent: Never, model calls go to openrouter.ai | Receipt on the page. The trace shows what left your browser. | You get a receipt. The trace shows what left your browser, and your contact details never went through an agent. |
| 12 | 1:17.5 to 1:26.5 | `10-architecture.mp4` | Diagram: five origins, agents in the visitor's browser, consent per desk, BYOK | Five origins. No platform in the middle. | Five separate origins, no platform in the middle. Agents run in your browser; each desk keeps its records on its own server. |
| 13 | 1:26.5 to 1:33.5 | `11-manifests.mp4` | The metro desk's and Lostline's published `agent-manifest.json`: closed peer policy, allowed peers | Each site publishes an agent manifest and a closed peer policy. | Each site publishes its agent manifest, so any agentic site can find and call it. |
| 14 | 1:33.5 to 1:38.5 | `12a-trustdesk.mp4` | TrustDesk checks Lostline: VERIFIED, pass 18, fail 0 | Community checker TrustDesk: 18 of 18 passed. | Community checkers agree: TrustDesk passes eighteen of eighteen... |
| 15 | 1:38.5 to 1:44.5 | `12b-agent-atlas.mp4` | Agent Atlas report: Conformant, 100/100, the network chart | Community checker Agent Atlas: 100 of 100, conformant. Same results on all five sites. | ...and Agent Atlas scores a hundred, on all five sites. |
| 16 | 1:44.5 to 1:50.5 | `13-end.mp4` | End card: lostline.vercel.app, the repo, the publish-your-own-desk kit | Try it with your own key. Publish your own desk with the kit (MIT). | Try it with your own key, or publish your own desk with the kit. |

## How each judging criterion is covered on screen

| Criterion (25% each) | Where the video shows it |
|---|---|
| Technological Implementation: built well, uses the spec | Shots 4 to 11: partner networks loaded from other origins after consent, server-side site actions, an irreversible action opened in the partner's own window, BYOK. Shot 13: published manifests and peer policy. Shots 14 and 15: two independent conformance checkers. |
| Design: a complete product, not a proof of concept | Shots 3 to 11 are one unbroken real run: report, consent, matches, verification, booking, receipt and trace, on live sites with a real free model. |
| Potential Impact: a real problem and audience, solved in the demo | Shots 1 and 2 state the problem (items spread over operators who cannot publish records). Shots 8 to 11 show it solved. Shot 16 points to the kit any small venue can use to publish its own desk. |
| Quality of the Idea: a non-obvious use of an agentic site | Shots 5 and 6: matching and proof of ownership happen without any desk exposing its records, which a plain search page cannot do. Shot 4: the route decides which desks are asked, each after consent. |

## Honesty notes for captions and description

- Port Calder, the desks and every item are fictional; every desk site says so in its banner.
- The checker results are from community-built tools (TrustDesk, Agent Atlas), not from the
  challenge's judges. All five sites were re-checked on 2026-12-14: TrustDesk VERIFIED 18 of 18,
  Agent Atlas 100 of 100.
- The real-model take used a free model on OpenRouter; any OpenAI-compatible router works.
