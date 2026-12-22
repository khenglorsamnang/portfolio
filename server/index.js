import "dotenv/config";
import express from "express";
import { Redis } from "@upstash/redis";
import { Resend } from "resend";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  contactQueueKey,
  createContactRouter,
  createNotificationSenders,
} from "./contact-service.js";
import { createVisitorRouter } from "./visitor-service.js";
import {
  geoDatabaseDiagnostics,
  lookupApproximateLocation,
} from "./visitor-location.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const env = process.env;
const redis =
  env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? new Redis({
        url: env.UPSTASH_REDIS_REST_URL,
        token: env.UPSTASH_REDIS_REST_TOKEN,
      })
    : null;
const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;
const senders = createNotificationSenders({ env, resend });
const app = express();

app.disable("x-powered-by");
// Render routes public traffic through one load-balancer hop and does not expose
// the service port directly; Express then resolves req.ip from trusted XFF data.
app.set("trust proxy", 1);
app.use(express.json({ limit: "12kb", strict: true }));
app.use(
  "/api/contact",
  createContactRouter({
    redis,
    sendEmail: senders.email,
    sendTelegram: senders.telegram,
    geoLookup: lookupApproximateLocation,
    env,
  }),
);
app.use(
  "/api/track-visit",
  createVisitorRouter({
    redis,
    sendTelegram: senders.visitor,
    env,
  }),
);
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.type === "entity.parse.failed" || error?.type === "entity.too.large") {
    return res.status(error.type === "entity.too.large" ? 413 : 400).json({
      error: "Please check your contact details.",
    });
  }
  console.error(
    JSON.stringify({ event: "http_request_failed", errorCode: "request_error" }),
  );
  return res.status(500).json({ error: "The request could not be completed." });
});

if (env.NODE_ENV === "production") {
  const dist = resolve(root, "dist");
  app.use(express.static(dist, { index: false }));
  app.get(/.*/, (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    return res.sendFile(resolve(dist, "index.html"));
  });
} else {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
  app.on("close", () => vite.close());
}

if (!redis) {
  console.warn(
    JSON.stringify({
      event: "contact_service_not_configured",
      missing: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
    }),
  );
}

const port = Number(env.PORT) || 3000;
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Portfolio server listening on ${port}`);
  console.info(
    JSON.stringify({
      event: "geo_database_runtime_status",
      ...geoDatabaseDiagnostics,
    }),
  );
  if (
    !geoDatabaseDiagnostics.geoDatabaseAvailable ||
    !geoDatabaseDiagnostics.geoReaderInitialized
  ) {
    console.error("GeoIP database is unavailable or not initialized.");
  }
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
