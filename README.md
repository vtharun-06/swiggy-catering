# Swiggy Event Orders (prototype)

Committee catering for college events of 300 to 600 people, built on Swiggy MCP.
Two sides: the committee app (`/`) and the restaurant dashboard (`/restaurant.html`).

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
npm test             # 14 unit tests (money, rules, event form, brief, quotes)
npm run test:e2e     # 26 browser checks of every feature, demo mode (needs Playwright + Chromium)
```

## Files

- `server.js`: all routes (committee, vote, RSVP, orders, restaurant dashboard)
- `src/domain/`: business rules (commission, advance, cancellation slabs, ±10% headcount, delivery waves, quotes)
- `src/swiggy/`: live MCP client (`live.js`) and the offline demo stand-in (`demo.js`)
- `src/pdf.js`: approval pack PDF
- `public/`: committee app, vote page, RSVP page, restaurant dashboard
