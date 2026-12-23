# Swiggy Event Orders (prototype)

Committee catering for college events of 300 to 600 people, built on Swiggy MCP.
A student case-competition prototype, not an official Swiggy product.

Live demo: https://swiggy-event-orders.vercel.app (always demo mode, demo data only)

## Pages

| URL | Page |
|---|---|
| `/` | Committee home: new event form, your events, saved restaurants |
| `/events/:id` | One event: compare quotes, build a package, vote, lock and pay, manage, wrap up |
| `/vote/:id` | Member vote (share link) |
| `/rsvp/:id` | Member diet RSVP (share link) |
| `/restaurants` and `/restaurants/:id[/:tab]` | Restaurant dashboard (bookings, requests, packages, calendar, payments, feedback, leads, settings) |
| `/api/...` | JSON API used by the pages |

Old `*.html` addresses from earlier versions redirect (301) to these.

## Run it

Needs Node.js 20 or newer.

```bash
npm install
npm start            # demo mode: http://localhost:3000
```

Demo mode uses a built-in stand-in for Swiggy (6 fictional restaurants marked "(demo)"),
so it runs offline and is safe to record.

### Live Swiggy mode

```bash
npm run live         # Mac/Linux
# Windows PowerShell:  $env:SWIGGY_MODE="live"; node server.js
```

1. Open http://localhost:3000 and click "Connect Swiggy". Sign in with your phone number and OTP on Swiggy's page.
2. Save the venue address in the Swiggy app first; the app lists your saved Swiggy addresses.
3. Real orders are capped at ₹1,000 by Swiggy's Builders Club and cannot be cancelled from here
   (cancel in the Swiggy app). The app trims carts to stay under the cap and asks you to confirm every order.

Live sign-in tokens are kept in `data/swiggy-oauth.json`. Delete that file to sign out.

### Optional: AI brief reading

Set `ANTHROPIC_API_KEY` and the brief box is read by Claude (`claude-opus-5-5`).
Without it, a rule-based parser reads the brief. Either way the app works.

## Tests

```bash
npm test             # 25 unit tests (money, rules, event form, brief, quotes, packages)
npm run test:e2e     # 42 browser checks of every feature and route, demo mode (needs Playwright + Chromium)
npm run test:hosted  # hosted-demo check: two servers behind a random proxy, like Vercel
```

## Hosting (Vercel)

`api/index.js` exports the Express app and `vercel.json` sends every path to it. On Vercel the app
always runs in demo mode. Servers there are short-lived, so each browser gets its own demo data,
keeps a copy in `localStorage`, and restores it when a server has lost it. Pushes to GitHub are
not deployed automatically; deploy again after each push.

## Files

- `server.js`: page routes, JSON API, security headers, 404 and error handling
- `src/domain/`: business rules (commission, advance, cancellation slabs, ±10% headcount, delivery waves, quotes)
- `src/swiggy/`: live MCP client (`live.js`) and the offline demo stand-in (`demo.js`)
- `src/pdf.js`: approval pack PDF
- `views/`: HTML shells for each page (committee, restaurant, vote, RSVP, 404)
- `public/js/`: page scripts (`committee.js`, `restaurant.js`, `vote.js`, `rsvp.js`, shared `common.js`)
- `public/css/app.css`: styles
- `api/index.js`, `vercel.json`: Vercel entry point
