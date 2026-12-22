# KHENG LORSAMNANG — Portfolio

Premium bilingual (English/Khmer) developer portfolio built with React 18, Vite, Tailwind CSS, Framer Motion, Lenis and Lucide / react-icons.

## Run locally

1. Install Node.js 24+
2. `npm install`
3. `npm run dev` (http://localhost:5173)
4. `npm run build` to create the production build

The development server runs the Vite app and `/api/contact` together at
`http://localhost:3000`.

## Project structure

- `src/App.jsx` — app shell: language state (saved in localStorage), Lenis smooth scroll, loader, section order
- `src/data/content.js` — **all text (EN + KM), skills, tools, projects, gallery and social links**
- `src/components/` — `Header`, `Hero`, `About`, `Skills` (+ `Tools`), `Projects` (+ gallery, lightbox), `Process`, `Journey`, `Contact`, and shared `ui.jsx` (Loader, Cursor, Magnetic, RevealText, Reveal, CircuitTrace, Button)
- `server/` — Node contact and visitor APIs, email/Telegram delivery, and retry worker
- `public/` — `profile.webp` (transparent portrait), `work/*.webp` (project screenshots), `resume.pdf`

## Contact notifications

The contact form submits to the same-origin `POST /api/contact` endpoint. The
Node service validates the request, checks a honeypot, rate-limits by IP, and
uses an idempotency key to prevent duplicate delivery. Email is sent with
Resend; Telegram notifications use the official Bot API. Upstash Redis stores
delivery state and failed retry jobs. Email and Telegram are attempted
independently. A persistent worker retries transient failures with exponential
backoff; a permanently failed channel is reported to the visitor and can be
retried by submitting the same form again. Telegram has no Bot API
idempotency-key support, so ambiguous Telegram network/API outcomes are held
for manual retry instead of being automatically resent (avoiding duplicate
alerts when Telegram may already have accepted the message).

### Local setup

1. Copy `.env.example` to `.env` and set the real values locally. `.env` is
   ignored by Git and must never be committed.
2. Verify a sender address/domain with Resend, then set `RESEND_API_KEY` and
   `RESEND_FROM_EMAIL`.
3. Create a Telegram bot, start a chat with it, then set
   `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
4. Create an Upstash Redis database and set its REST URL and token.
5. In one terminal run `npm run worker` to process persistent retries.
6. In another terminal run `npm run dev`. The site and contact endpoint are
   available together at `http://localhost:3000`.

The fixed recipient defaults to `khenglorsamnang.nu@gmail.com` and can be
overridden only by the server's `CONTACT_TO_EMAIL` environment variable; it is
never accepted from a visitor. `CONTACT_ALLOWED_ORIGIN` is optional and can
contain a comma-separated allowlist of website origins. When unset, requests
must use the same origin as the API.

### Render deployment

`render.yaml` defines a web service (built Vite app and contact API) plus a
background worker (durable notification retries). Connect the repository to
Render and provide the environment variables from `.env.example` to both
services. `NODE_ENV` is set to `production`; `CONTACT_TO_EMAIL` is prefilled
with the fixed inbox. Set `CONTACT_ALLOWED_ORIGIN` only if you need to allow a
separate frontend origin.

No real provider credentials are included. Email and Telegram delivery are
not verified until valid Resend, Telegram, and Upstash credentials are
configured and a real submission is successfully delivered.

## Visitor analytics and privacy

Visitor analytics is on by default, without a consent popup. The footer shows
the current status, and **Privacy settings** lets visitors turn analytics off
or enable it again. The preference is stored in the browser;
`VISITOR_TRACKING_ENABLED=false` disables the feature globally. Development
and localhost requests are excluded even when enabled.

When enabled, the client sends only a random session ID and an allowlisted
section name to `POST /api/track-visit`. The server records unique section
views in Upstash for up to 30 days and sends one Telegram alert per session;
navigation and refreshes do not produce more alerts. Session IDs expire after
30 minutes of inactivity. Device category, browser, timestamp, and referrer
hostname are derived or minimized on the server. Admin or other page names are
not accepted.

Country and city are estimated on the server with the local `geoip-lite`
database. The raw IP is used transiently for lookup and hashed for rate limiting;
the application does not store it or include it in notifications. Geolocation
is approximate, may be unavailable, and never uses GPS or sends IP addresses
to an external lookup service. Only country and city are used; coordinates from the local database are
discarded. The bundled GeoLite snapshot can be outdated; refresh it from a
MaxMind GeoLite account as part of deployment maintenance. The application
does not transmit visitor IPs to MaxMind or another lookup service. This
product includes GeoLite data created by MaxMind, available from maxmind.com.

The contact API remains available when analytics is disabled or unavailable.
Approximate location is added to contact email and Telegram notifications only
when analytics is enabled and the local lookup returns a result. Local
automated tests use stubbed providers; no live Telegram delivery is claimed
until real credentials and a production notification have been verified.

The analytics API requires the existing Upstash Redis configuration. The
Render blueprint enables it by default in production; set
`VISITOR_TRACKING_ENABLED=false` on the web service to turn it off.

## Before publishing (nothing is invented — fill in what you want shown)

Edit `src/data/content.js`:

- `socials`: set `href` for GitHub, LinkedIn, Telegram. Entries left as `null` are hidden.
- `projects`: set `demoUrl` and/or `githubUrl`. The Live Demo / GitHub buttons appear only when a URL exists.
- Add real screenshots for SPS_ES or the portfolio by setting `image` (e.g. `/work/sps.webp`).

## Design

Emerald cyberpunk look: near-black green, dark glass surfaces, emerald/neon accents, digital particles and a subtle code grid. Space Grotesk, Sora, Inter and Noto Khmer fonts. Features: cinematic portrait hero, animated orbital ring, floating technology cards, scroll-linked timeline, magnetic buttons, custom cursor (desktop pointer only), project hover zoom, accessible lightbox, bilingual navigation and responsive mobile menu. `prefers-reduced-motion` is respected.
