# Lostline

Lost and found across independent desks, with no platform in the middle.

You lost a bag somewhere between the airport and the stadium. It could be at four desks,
each with its own form, phone line and hours, and none of them can publish what they
hold, or anyone could claim it. Lostline is an open agentic website: describe the item
once, and its assistant asks each desk on your route, on that desk's own site, only after
you agree on a card. Desks answer with coarse matches only. You prove the item is yours
to the desk itself, and you book the return in the desk's own window, the only place
where you type your name and phone number.

Port Calder, its four desks and all 160 items are fictional demo data.

## How it works

| Piece | Where it runs | What it does |
|---|---|---|
| `lostline` network (one agent, `lostline_assistant`) | the visitor's browser, on the visitor's own key | reads the report the visitor saved in the page form (site action `get_lostline_state`), asks every desk on the route through `search_desks`, one consent card per desk, then calls the matching desk network to verify and book |
| `<desk>_desk` network (one per desk) | the visitor's browser, loaded from the desk's origin | turns `SEARCH`, `VERIFY` and `RETURN` requests into the desk's shared actions |
| Desk bridge actions | a hidden frame on the desk's origin | `get_desk_info`, `search_found` (any agent site), `verify_ownership` (trusted callers only) |
| `request_return` | a window on the desk's origin | irreversible; the owner picks a pickup and types contact details there |
| `/api/desk` | the desk's own server (Vercel Function) | private inventory, coarse search, answer check with 3 attempts then a 15 minute lock, HMAC claim tokens, idempotent receipts |

Privacy by construction: the inventory and the answers never leave the desk's server;
desks never get the visitor's key or chat; no `sly_data` is passed; the visitor's contact
details never enter any agent or model call. The page's "What left your browser" panel
is built from the runtime's own trace, not from the model's words.

## Run it locally

```shell
npm install
npm run data            # regenerate the fictional inventories (deterministic)
npm run build:local     # builds build/local/{lostline,desks/*} and checks every network
npm run dev             # Lostline http://localhost:8700, desks http://127.0.0.1:8701-8704
npm test                # unit, API and kit tests
npm run test:e2e        # full flow in Chromium with a deterministic stand-in model
```

## Publish your own desk

`kit/make-desk.mjs` builds a complete desk site from one entry in
`kit/desks.config.json` and an inventory file: page, agent network, manifest, bridge,
return window, serverless function and headers. Set `DESK_SECRET` on the host.
A step-by-step guide follows.

## Credits and licence

MIT. The browser runtime and the agentify-website scripts in `vendor/agentify/` are from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web)
(Apache 2.0), unchanged.
