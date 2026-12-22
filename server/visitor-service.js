import { createHash } from "node:crypto";
import express from "express";
import geoip from "geoip-lite";
import { originAllowed } from "./contact-service.js";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const RATE_WINDOW_SECONDS = 15 * 60;
const RATE_LIMIT = 40;
const VISIT_RATE_SCRIPT = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return count
`;
const PAGE_LABELS = {
  home: "Home",
  about: "About",
  skills: "Skills",
  projects: "Projects",
  contact: "Contact",
};
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONSENT_COOKIE = "kl-analytics-consent=accepted";

function hash(value) {
  return createHash("sha256").update(value || "unknown").digest("hex");
}

function isLoopback(ip = "") {
  return (
    ip === "::1" ||
    ip === "::ffff:127.0.0.1" ||
    ip === "127.0.0.1" ||
    ip.startsWith("127.")
  );
}

function isLocalRequest(req) {
  const host = (req.hostname || "").toLowerCase();
  return (
    isLoopback(req.ip) ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1"
  );
}

function hasAnalyticsConsent(req) {
  return (req.get("cookie") || "")
    .split(";")
    .some((cookie) => cookie.trim() === CONSENT_COOKIE);
}

export function validateVisitPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "invalid_body" };
  }
  if (
    typeof body.sessionId !== "string" ||
    !UUID_PATTERN.test(body.sessionId) ||
    typeof body.page !== "string" ||
    !Object.hasOwn(PAGE_LABELS, body.page)
  ) {
    return { error: "invalid_visit" };
  }
  return { value: { sessionId: body.sessionId, page: body.page } };
}

export function lookupApproximateLocation(ip, lookup = geoip.lookup) {
  if (!ip || isLoopback(ip)) return null;
  const result = lookup(ip);
  if (!result?.country) return null;

  const country = new Intl.DisplayNames(["en"], { type: "region" }).of(
    result.country,
  );
  return {
    country: country && country !== result.country ? country : null,
    city:
      typeof result.city === "string" && result.city.trim()
        ? result.city.trim().slice(0, 100)
        : null,
  };
}

function describeDevice(userAgent = "") {
  if (/ipad|tablet|kindle|silk|playbook/i.test(userAgent)) return "Tablet";
  if (/android/i.test(userAgent) && !/mobile/i.test(userAgent)) return "Tablet";
  if (/mobile|iphone|ipod|android/i.test(userAgent)) return "Mobile";
  return "Desktop";
}

function describeBrowser(userAgent = "") {
  if (/edg\//i.test(userAgent)) return "Edge";
  if (/opr\//i.test(userAgent)) return "Opera";
  if (/firefox\//i.test(userAgent)) return "Firefox";
  if (/chrome\//i.test(userAgent) || /chromium\//i.test(userAgent)) {
    return "Chrome";
  }
  if (/safari\//i.test(userAgent)) return "Safari";
  return "Other";
}

function getReferrerDomain(value = "") {
  try {
    return value ? new URL(value).hostname.slice(0, 253) : "Direct";
  } catch {
    return "Unknown";
  }
}

function safeLocation(ip, lookup, logger) {
  try {
    return lookupApproximateLocation(ip, lookup);
  } catch {
    logger.warn(
      JSON.stringify({
        event: "visitor_location_lookup_failed",
        errorCode: "geoip_lookup_error",
      }),
    );
    return null;
  }
}

export function createVisitorRouter({
  redis,
  sendTelegram,
  geoLookup = geoip.lookup,
  env = process.env,
  logger = console,
}) {
  const router = express.Router();

  router.post("/", async (req, res) => {
    if (!originAllowed(req, env)) {
      return res.status(403).json({ error: "Request origin is not allowed." });
    }
    if (
      env.VISITOR_TRACKING_ENABLED === "false" ||
      env.NODE_ENV !== "production" ||
      isLocalRequest(req) ||
      !hasAnalyticsConsent(req)
    ) {
      return res.status(204).end();
    }

    const validation = validateVisitPayload(req.body);
    if (validation.error) {
      return res.status(400).json({ error: "Invalid visit." });
    }
    if (!redis) {
      return res.status(503).json({ error: "Visitor tracking is unavailable." });
    }

    const { sessionId, page } = validation.value;
    const sessionHash = hash(sessionId);
    const clientHash = hash(req.ip);
    const sessionKey = `portfolio:visitor:session:${sessionHash}`;
    const notificationKey = `portfolio:visitor:notified:${sessionHash}`;
    const rateKey = `portfolio:visitor:rate:${clientHash}`;

    try {
      const count = Number(
        await redis.eval(
          VISIT_RATE_SCRIPT,
          [rateKey],
          [String(RATE_WINDOW_SECONDS)],
        ),
      );
      if (count > RATE_LIMIT) {
        res.set("Retry-After", String(RATE_WINDOW_SECONDS));
        return res.status(429).json({ error: "Too many visit events." });
      }

      await redis.sadd(sessionKey, page);
      await redis.expire(sessionKey, SESSION_TTL_SECONDS);

      const firstVisit = await redis.set(
        notificationKey,
        "sent",
        { nx: true, ex: SESSION_TTL_SECONDS },
      );
      if (firstVisit) {
        const userAgent = req.get("user-agent") || "";
        const visitor = {
          location: safeLocation(req.ip, geoLookup, logger),
          page: PAGE_LABELS[page],
          device: describeDevice(userAgent),
          browser: describeBrowser(userAgent),
          visitedAt: new Date().toISOString(),
          referrerDomain: getReferrerDomain(req.get("referer")),
        };
        try {
          await sendTelegram(visitor);
        } catch {
          logger.error(
            JSON.stringify({
              event: "visitor_notification_failed",
              sessionHash,
              errorCode: "telegram_delivery_failed",
            }),
          );
          return res.status(202).json({ ok: true, notification: "FAILED" });
        }
        return res.status(201).json({ ok: true, notification: "SENT" });
      }

      return res.status(200).json({ ok: true, notification: "DUPLICATE" });
    } catch {
      logger.error(
        JSON.stringify({
          event: "visitor_tracking_failed",
          sessionHash,
          errorCode: "tracking_service_error",
        }),
      );
      return res.status(503).json({ error: "Visitor tracking is unavailable." });
    }
  });

  return router;
}

export const visitorSessionTtlSeconds = SESSION_TTL_SECONDS;
