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
background notification worker. Connect the repository to Render and provide
the environment variables from `.env.example` to both services. `NODE_ENV` is
set to `production`; `CONTACT_TO_EMAIL` is prefilled with the fixed inbox. Set
`CONTACT_ALLOWED_ORIGIN` only if you need to allow a separate frontend origin.

No real provider credentials are included. Email and Telegram delivery are
not verified until valid Resend, Telegram, and Upstash credentials are
configured and a real submission is successfully delivered.

## Visitor tracking, GeoIP, and privacy

The current UI behavior automatically records the analytics preference as
accepted when the portfolio loads; there is no privacy popup or settings
section. Visitor tracking runs only in production and when
`VISITOR_TRACKING_ENABLED=true`. Set it to `false` on the Render web service to
disable tracking. The client keeps a random session ID in local storage and
refreshes its 30-minute inactivity timeout. The server stores hashed session
keys, page sets, and a per-session notification marker in Upstash Redis for up
to 30 days. It does not create permanent visitor profiles, returning-visitor
statistics, or an admin dashboard. There is no SQL database or ORM in this
project.

The server validates page IDs and consent, rate-limits tracking requests,
derives device and browser labels from the user agent, and queues at most one
visitor alert per session. Telegram delivery runs in the background worker, so
it does not delay the tracking response or page navigation. Explicitly
retryable Telegram rate-limit errors are retried with exponential backoff (up
to eight attempts);
ambiguous delivery failures are not automatically resent because Telegram
does not support idempotency keys. Telegram delivery and Redis state updates
cannot be atomic together, so a Redis failure after Telegram accepts a message
can still leave delivery uncertain; exactly-once delivery is not guaranteed.
The contact form's email and Telegram delivery remain independent and use the
same worker.

### Client IP and trusted proxies

The web server uses Express's `req.ip` by default, which resolves
`X-Forwarded-For` according to the trusted proxy hop count. The optional
`CLIENT_IP_HEADER` setting supports `x-real-ip`, `cf-connecting-ip`, and
`forwarded` when the selected proxy is configured to overwrite/sanitize that
header. Alternative headers are ignored unless explicitly selected and
Express sees a forwarded proxy chain; no arbitrary header is used as an
automatic fallback. For the Render web service, `render.yaml` sets
`TRUST_PROXY_HOPS=1` and `CLIENT_IP_HEADER=express`, matching the documented
public load-balancer-to-service path. The Node service listens on `0.0.0.0`
and Render's service port is not directly reachable from the public internet.

`TRUST_PROXY_HOPS` must be an integer from 0 to 8. Local development defaults
to 0; Render sets it to 1. Do not increase it just to make a private address
disappear: Express hop-count trust is safe only when every path to the app has
that exact number of proxy hops. If an additional CDN/proxy (such as Cloudflare)
is enabled, verify its forwarding behavior and all public ingress paths before
changing the hop count or setting `CLIENT_IP_HEADER=cf-connecting-ip`.
Configure the proxy to overwrite the selected header and prevent bypass paths
(including the Render hostname, if required). Render's default `onrender.com`
hostname can remain reachable alongside a custom domain unless explicitly
disabled.

For a selected non-public address, server logs and owner-only Telegram alerts
include only the selected address class, forwarding-chain length, and each
forwarded address's class (public/private/invalid), never the addresses
themselves. GeoIP refuses private, reserved, loopback, link-local, multicast,
invalid, and missing addresses. The public tracking API does not return
internal proxy or GeoIP diagnostics.

The `geoip-lite` package supplies the local database under
`node_modules/geoip-lite/data`; Render's build runs `npm run verify:geoip` and
fails if the database files or reader are unavailable. Results include actual
country, country code, city when available, and region code when present.
Country remains available if city data is missing. Raw IP is used transiently
for lookup and hashed for rate limiting; it is not stored, logged, or sent to
Telegram. Database coordinates are discarded; no GPS is collected and no
external geolocation service is called. The bundled database may be stale and
should be updated only through the package's supported GeoLite update process
with a properly licensed MaxMind account.

### Render setup and known limits

`render.yaml` defines a web service (build: install dependencies, verify
GeoIP, build Vite; start: `npm start`; health check: `/healthz`) and a
background worker for contact and visitor notification delivery. Configure `NODE_ENV`,
`VISITOR_TRACKING_ENABLED`, `TRUST_PROXY_HOPS=1`,
`CLIENT_IP_HEADER=express`, the Telegram bot token/chat ID, and both Upstash
Redis credentials in the Render dashboard. Email delivery also requires
`RESEND_API_KEY` and `RESEND_FROM_EMAIL`. `.env.example` contains variable
names only; do not commit real credentials.

The reported `clientIpClass=private` means the address selected by Express
from its trusted chain was non-public. That alone cannot distinguish a visitor
using a VPN/private network from a proxy-hop mismatch. The sanitized
`forwardedChainClasses` diagnostic added here will distinguish a chain such as
`public,private` from a chain containing only a private address. This change
has not been tested against the live Render deployment because no Render
service URL or deployment access is available in this repository. Do not claim
the production IP chain is fixed until a real public request's Render logs are
checked.

The current Redis visitor service is not an analytics warehouse: it does not
provide visitor counts, returning-visitor identification, date-filtered
statistics, or a protected admin dashboard. No admin auth or dashboard exists
in the project, so none is exposed or newly invented here.

## Before publishing (nothing is invented — fill in what you want shown)

Edit `src/data/content.js`:

- `socials`: set `href` for GitHub, LinkedIn, Telegram. Entries left as `null` are hidden.
- `projects`: set `demoUrl` and/or `githubUrl`. The Live Demo / GitHub buttons appear only when a URL exists.
- Add real screenshots for SPS_ES or the portfolio by setting `image` (e.g. `/work/sps.webp`).

## Design

Emerald cyberpunk look: near-black green, dark glass surfaces, emerald/neon accents, digital particles and a subtle code grid. Space Grotesk, Sora, Inter and Noto Khmer fonts. Features: cinematic portrait hero, animated orbital ring, floating technology cards, scroll-linked timeline, magnetic buttons, custom cursor (desktop pointer only), project hover zoom, accessible lightbox, bilingual navigation and responsive mobile menu. `prefers-reduced-motion` is respected.
