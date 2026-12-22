import { createHash } from "node:crypto";
import express from "express";
import { originAllowed } from "./contact-service.js";
import {
  geoDatabaseDiagnostics,
  getClientIpFromRequest,
  hasAnalyticsConsent,
  isLoopbackIp,
  lookupApproximateLocation,
} from "./visitor-location.js";

export { lookupApproximateLocation } from "./visitor-location.js";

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
function hash(value) {
  return createHash("sha256").update(value || "unknown").digest("hex");
}

function isLocalRequest(req, clientIp) {
  const host = (req.hostname || "").toLowerCase();
  return (
    isLoopbackIp(clientIp) ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1"
  );
}

function analyticsAllowed(req) {
  return hasAnalyticsConsent(req);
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
  const referrer = body.referrer ?? "";
  if (typeof referrer !== "string" || referrer.length > 2048) {
    return { error: "invalid_referrer" };
  }
  return {
    value: { sessionId: body.sessionId, page: body.page, referrer },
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

function getReferrerDomain(value = "", req, env) {
  if (!value) return "Unavailable";
  try {
    const referrer = new URL(value);
    if (referrer.protocol !== "http:" && referrer.protocol !== "https:") {
      return "Unavailable";
    }

    const ownHosts = new Set([
      (req.hostname || "").toLowerCase(),
      ...((env.CONTACT_ALLOWED_ORIGIN || "")
        .split(",")
        .map((origin) => {
          try {
            return new URL(origin.trim()).hostname.toLowerCase();
          } catch {
            return "";
          }
        })),
    ]);
    if (ownHosts.has(referrer.hostname)) return "Unavailable";
    return referrer.hostname.slice(0, 253);
  } catch {
    return "Unavailable";
  }
}

export function createVisitorRouter({
  redis,
  sendTelegram,
  geoLookup,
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
      isLocalRequest(req, req.ip || req.socket?.remoteAddress) ||
      !analyticsAllowed(req)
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
    const clientIp = getClientIpFromRequest(req);
    const sessionHash = hash(sessionId);
    const clientHash = hash(clientIp.address || "missing");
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
        const geoLookupResult = lookupApproximateLocation(
          clientIp.address,
          geoLookup,
        );
        const diagnostics = {
          ...geoDatabaseDiagnostics,
          clientIpSource: clientIp.clientIpSource,
          clientIpClass: clientIp.clientIpClass,
          geoLookupStatus: geoLookupResult.geoLookupStatus,
        };
        logger.info?.(
          JSON.stringify({
            event: "visitor_geoip_diagnostics",
            ...diagnostics,
          }),
        );
        const visitor = {
          location: geoLookupResult.location,
          page: PAGE_LABELS[page],
          device: describeDevice(userAgent),
          browser: describeBrowser(userAgent),
          visitedAt: new Date().toISOString(),
          referrerDomain: getReferrerDomain(
            validation.value.referrer,
            req,
            env,
          ),
          diagnostics,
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
          return res
            .status(202)
            .json({ ok: true, notification: "FAILED", ...diagnostics });
        }
        return res
          .status(201)
          .json({ ok: true, notification: "SENT", ...diagnostics });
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
