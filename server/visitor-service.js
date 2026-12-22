import { createHash, randomUUID } from "node:crypto";
import express from "express";
import { originAllowed } from "./contact-service.js";
import {
  geoDatabaseDiagnostics,
  getClientIpFromRequest,
  hasAnalyticsConsent,
  isLoopbackIp,
  lookupApproximateLocation,
  normalizeClientIp,
} from "./visitor-location.js";

export { lookupApproximateLocation } from "./visitor-location.js";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const RATE_WINDOW_SECONDS = 15 * 60;
const RATE_LIMIT = 40;
const MAX_NOTIFICATION_ATTEMPTS = 8;
const VISITOR_QUEUE_KEY = "portfolio:visitor:notification-queue";
const NOTIFICATION_RECORD_PREFIX = "portfolio:visitor:notification:";
const NOTIFICATION_LOCK_PREFIX = "portfolio:visitor:notification-lock:";
const VISIT_RATE_SCRIPT = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return count
`;
const ENQUEUE_NOTIFICATION_SCRIPT = `
  local queued = redis.call('SET', KEYS[1], 'queued', 'NX', 'EX', ARGV[1])
  if not queued then return 0 end
  redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[1])
  redis.call('ZADD', KEYS[3], ARGV[3], ARGV[4])
  return 1
`;
const RELEASE_NOTIFICATION_LOCK_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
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

function notificationRetryDelay(attempts) {
  return Math.min(30000 * 2 ** Math.max(0, attempts - 1), 6 * 60 * 60 * 1000);
}

function notificationErrorCode(error) {
  return typeof error?.code === "string" &&
    /^[a-z0-9_]{1,60}$/i.test(error.code)
    ? error.code
    : "telegram_delivery_failed";
}

function notificationErrorDetails(error) {
  const details = { errorCode: notificationErrorCode(error) };
  if (Number.isInteger(error?.httpStatus)) {
    details.httpStatus = error.httpStatus;
  }
  if (Number.isInteger(error?.telegramErrorCode)) {
    details.telegramErrorCode = error.telegramErrorCode;
  }
  if (
    typeof error?.networkCode === "string" &&
    /^[a-z0-9_-]{1,40}$/i.test(error.networkCode)
  ) {
    details.networkCode = error.networkCode;
  }
  return details;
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
  clientIpHeader = "express",
  trustProxyHops = 1,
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
    const clientIp = getClientIpFromRequest(req, {
      clientIpHeader,
      trustProxyHops,
    });
    const sessionHash = hash(sessionId);
    const clientHash = hash(clientIp.address || "missing");
    const sessionKey = `portfolio:visitor:session:${sessionHash}`;
    const notificationKey = `portfolio:visitor:notified:${sessionHash}`;
    const notificationRecordKey = `${NOTIFICATION_RECORD_PREFIX}${sessionHash}`;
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
      if (clientIp.clientIpClass !== "public") {
        logger.warn?.(
          JSON.stringify({
            event: "visitor_client_ip_not_public",
            clientIpSource: clientIp.clientIpSource,
            clientIpClass: clientIp.clientIpClass,
            socketIpClass: normalizeClientIp(
              req.socket?.remoteAddress,
            ).clientIpClass,
            clientIpHeader,
            forwardedChainLength: clientIp.forwardedChainLength,
            forwardedChainClasses: clientIp.forwardedChainClasses,
            forwardedChainValid: clientIp.forwardedChainValid,
            trustProxyHops,
          }),
        );
      }

      await redis.sadd(sessionKey, page);
      await redis.expire(sessionKey, SESSION_TTL_SECONDS);

      if (!(await redis.get(notificationKey))) {
        const userAgent = req.get("user-agent") || "";
        const geoLookupResult = lookupApproximateLocation(
          clientIp.address,
          geoLookup,
        );
        const diagnostics = {
          ...geoDatabaseDiagnostics,
          clientIpSource: clientIp.clientIpSource,
          clientIpClass: clientIp.clientIpClass,
          socketIpClass: normalizeClientIp(
            req.socket?.remoteAddress,
          ).clientIpClass,
          clientIpHeader,
          forwardedChainLength: clientIp.forwardedChainLength,
          forwardedChainClasses: clientIp.forwardedChainClasses,
          forwardedChainValid: clientIp.forwardedChainValid,
          trustProxyHops,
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
        const enqueued = Number(
          await redis.eval(
            ENQUEUE_NOTIFICATION_SCRIPT,
            [notificationKey, notificationRecordKey, VISITOR_QUEUE_KEY],
            [
              String(SESSION_TTL_SECONDS),
              JSON.stringify({ visitor, attempts: 0 }),
              String(Date.now()),
              sessionHash,
            ],
          ),
        );
        if (enqueued) {
          return res.status(201).json({ ok: true, notification: "QUEUED" });
        }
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

export async function processVisitorNotification(
  sessionHash,
  { redis, sendTelegram, logger = console, now = Date.now },
) {
  if (!/^[0-9a-f]{64}$/i.test(sessionHash)) {
    throw new Error("Invalid visitor notification ID.");
  }
  const recordKey = `${NOTIFICATION_RECORD_PREFIX}${sessionHash}`;
  const notificationKey = `portfolio:visitor:notified:${sessionHash}`;
  const lockKey = `${NOTIFICATION_LOCK_PREFIX}${sessionHash}`;
  const lockToken = randomUUID();
  const acquired = await redis.set(lockKey, lockToken, { nx: true, ex: 30 });
  if (!acquired) return { status: "locked" };

  try {
    const notificationStatus = await redis.get(notificationKey);
    if (notificationStatus === "sent" || notificationStatus === "failed") {
      await redis.del(recordKey);
      await redis.zrem(VISITOR_QUEUE_KEY, sessionHash);
      return { status: notificationStatus };
    }
    const stored = await redis.get(recordKey);
    if (!stored) {
      await redis.zrem(VISITOR_QUEUE_KEY, sessionHash);
      return null;
    }

    let record;
    try {
      record = typeof stored === "object" ? stored : JSON.parse(stored);
    } catch {
      await redis.set(notificationKey, "failed", { ex: SESSION_TTL_SECONDS });
      await redis.del(recordKey);
      await redis.zrem(VISITOR_QUEUE_KEY, sessionHash);
      logger.error?.(
        JSON.stringify({
          event: "visitor_notification_failed",
          sessionHash,
          errorCode: "invalid_queue_record",
        }),
      );
      return { status: "failed" };
    }

    let deliveryError;
    try {
      await sendTelegram(record.visitor);
    } catch (error) {
      deliveryError = error;
    }

    if (deliveryError) {
      const attempts = Number(record.attempts || 0) + 1;
      if (
        deliveryError?.retryable === true &&
        attempts < MAX_NOTIFICATION_ATTEMPTS
      ) {
        record.attempts = attempts;
        await redis.set(recordKey, JSON.stringify(record), {
          ex: SESSION_TTL_SECONDS,
        });
        await redis.zadd(VISITOR_QUEUE_KEY, {
          score: now() + notificationRetryDelay(attempts),
          member: sessionHash,
        });
        logger.warn?.(
          JSON.stringify({
            event: "visitor_notification_retry_scheduled",
            sessionHash,
            attempt: attempts,
            ...notificationErrorDetails(deliveryError),
          }),
        );
        return { status: "retrying", attempts };
      }

      await redis.set(notificationKey, "failed", { ex: SESSION_TTL_SECONDS });
      await redis.del(recordKey);
      await redis.zrem(VISITOR_QUEUE_KEY, sessionHash);
      logger.error?.(
        JSON.stringify({
          event: "visitor_notification_failed",
          sessionHash,
          attempt: attempts,
          ...notificationErrorDetails(deliveryError),
        }),
      );
      return { status: "failed", attempts };
    }

    await redis.set(notificationKey, "sent", { ex: SESSION_TTL_SECONDS });
    await redis.del(recordKey);
    await redis.zrem(VISITOR_QUEUE_KEY, sessionHash);
    logger.info?.(
      JSON.stringify({
        event: "visitor_notification_sent",
        sessionHash,
      }),
    );
    return { status: "sent" };
  } finally {
    await redis.eval(RELEASE_NOTIFICATION_LOCK_SCRIPT, [lockKey], [lockToken]);
  }
}

export const visitorNotificationQueueKey = VISITOR_QUEUE_KEY;
export const visitorSessionTtlSeconds = SESSION_TTL_SECONDS;
