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
  parseClientIpHeader,
  parseTrustProxyHops,
} from "./visitor-location.js";
import { createNotificationWorker } from "./worker.js";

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
const notificationWorker = redis
  ? createNotificationWorker({
      redis,
      sendEmail: senders.email,
      sendTelegram: senders.telegram,
      sendVisitorTelegram: senders.visitor,
    })
  : null;
const app = express();
const trustProxyHops = parseTrustProxyHops(
  env.TRUST_PROXY_HOPS,
  env.NODE_ENV === "production" ? 1 : 0,
);
const clientIpHeader = parseClientIpHeader(env.CLIENT_IP_HEADER);

app.disable("x-powered-by");
app.set("trust proxy", trustProxyHops);
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
  if (env.NODE_ENV === "production") {
    res.setHeader("Strict-Transport-Security", "max-age=15552000");
  }
  next();
});
app.use(express.json({ limit: "12kb", strict: true }));
app.get("/healthz", (_req, res) => res.status(200).json({ status: "ok" }));
app.use(
  "/api/contact",
  createContactRouter({
    redis,
    sendEmail: senders.email,
    sendTelegram: senders.telegram,
    geoLookup: lookupApproximateLocation,
    clientIpHeader,
    trustProxyHops,
    env,
  }),
);
app.use(
  "/api/track-visit",
  createVisitorRouter({
    redis,
    sendTelegram: senders.visitor,
    clientIpHeader,
    trustProxyHops,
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
  if (notificationWorker?.start()) {
    console.info(JSON.stringify({ event: "notification_worker_started" }));
  }
  console.log(`Portfolio server listening on ${port}`);
  console.info(
    JSON.stringify({
      event: "geo_database_runtime_status",
      clientIpHeader,
      trustProxyHops,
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

let shutdownPromise;
function shutdown() {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    const serverClosed = new Promise((resolve) => server.close(resolve));
    await Promise.all([serverClosed, notificationWorker?.stop()]);
  })()
    .then(() => process.exit(0))
    .catch(() => {
      console.error(
        JSON.stringify({
          event: "server_shutdown_failed",
          errorCode: "shutdown_error",
        }),
      );
      process.exit(1);
    });
  return shutdownPromise;
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
