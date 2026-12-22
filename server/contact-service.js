import { createHash, randomUUID } from "node:crypto";
import express from "express";
import {
  getClientIpFromRequest,
  hasAnalyticsConsent,
} from "./visitor-location.js";

const RECORD_PREFIX = "portfolio:contact:record:";
const LOCK_PREFIX = "portfolio:contact:lock:";
const QUEUE_KEY = "portfolio:contact:retry-queue";
const RECORD_TTL_SECONDS = 60 * 60 * 24 * 30;
const RATE_WINDOW_SECONDS = 15 * 60;
const RATE_LIMIT = 5;
const RETRYABLE_RESEND_ERRORS = new Set([
  "rate_limit_exceeded",
  "application_error",
  "internal_server_error",
  "concurrent_idempotent_requests",
]);
const RATE_LIMIT_SCRIPT = `
  local count = redis.call('INCR', KEYS[1])
  if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return count
`;
const RELEASE_LOCK_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
`;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export class DeliveryError extends Error {
  constructor(
    code,
    {
      retryable = false,
      httpStatus,
      telegramErrorCode,
      networkCode,
    } = {},
  ) {
    super(code);
    this.name = "DeliveryError";
    this.code = code;
    this.retryable = retryable;
    this.httpStatus = Number.isInteger(httpStatus) ? httpStatus : undefined;
    this.telegramErrorCode = Number.isInteger(telegramErrorCode)
      ? telegramErrorCode
      : undefined;
    this.networkCode =
      typeof networkCode === "string" &&
      /^[a-z0-9_-]{1,40}$/i.test(networkCode)
        ? networkCode
        : undefined;
  }
}

export function validateContactPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "invalid_body" };
  }

  const { name, email, message } = body;
  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof message !== "string"
  ) {
    return { error: "required_fields" };
  }

  const clean = {
    name: name.trim(),
    email: email.trim(),
    message: message.trim(),
  };
  if (!clean.name || clean.name.length > 120 || /[\u0000-\u001f]/.test(clean.name)) {
    return { error: "invalid_name" };
  }
  if (
    clean.email.length > 254 ||
    /[\u0000-\u001f]/.test(clean.email) ||
    !EMAIL_PATTERN.test(clean.email)
  ) {
    return { error: "invalid_email" };
  }
  if (
    !clean.message ||
    clean.message.length > 3500 ||
    clean.message.includes("\u0000")
  ) {
    return { error: "invalid_message" };
  }

  return { value: clean };
}

export function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

export function createNotificationSenders({
  env = process.env,
  resend = null,
  fetchImpl = fetch,
}) {
  const sendTelegramText = async (text) => {
    const token = env.TELEGRAM_BOT_TOKEN?.trim();
    const chatId = env.TELEGRAM_CHAT_ID?.trim();
    if (!token) throw new DeliveryError("telegram_bot_token_missing");
    if (!chatId) throw new DeliveryError("telegram_chat_id_missing");

    let response;
    try {
      response = await fetchImpl(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
    } catch (error) {
      const code = error?.cause?.code || error?.code;
      throw new DeliveryError("telegram_network_error", {
        networkCode:
          typeof code === "string" && /^[a-z0-9_-]{1,40}$/i.test(code)
            ? code
            : undefined,
      });
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new DeliveryError("telegram_invalid_response", {
        httpStatus: response.status,
      });
    }
    if (
      !response.ok ||
      result?.ok !== true ||
      !Number.isInteger(result?.result?.message_id)
    ) {
      throw new DeliveryError("telegram_rejected", {
        retryable: response.status === 429,
        httpStatus: response.status,
        telegramErrorCode: result?.error_code,
      });
    }
    return String(result.result.message_id);
  };

  return {
    async email(record) {
      if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL || !resend) {
        throw new DeliveryError("email_not_configured");
      }

      const { name, email, message } = record.payload;
      const received = new Date(record.createdAt).toISOString();
      const location = record.visitorLocation;
      const locationText = location
        ? [location.city, location.country].filter(Boolean).join(", ") ||
          "Unavailable"
        : null;
      const html = [
        "<h1>New Portfolio Contact Message</h1>",
        `<p><strong>Visitor Name:</strong> ${escapeHtml(name)}</p>`,
        `<p><strong>Visitor Email:</strong> ${escapeHtml(email)}</p>`,
        `<p><strong>Message:</strong><br>${escapeHtml(message).replace(/\r?\n/g, "<br>")}</p>`,
        `<p><strong>Submission Date and Time:</strong> ${escapeHtml(received)}</p>`,
        ...(locationText
          ? [
              `<p><strong>Approximate Location:</strong> ${escapeHtml(locationText)} (IP-based)</p>`,
            ]
          : []),
        "<p><strong>Source:</strong> Personal Portfolio Website</p>",
      ].join("");
      const text = [
        "New Portfolio Contact Message",
        `Visitor Name: ${name}`,
        `Visitor Email: ${email}`,
        "Message:",
        message,
        `Submission Date and Time: ${received}`,
        ...(locationText
          ? [`Approximate Location: ${locationText} (IP-based)`]
          : []),
        "Source: Personal Portfolio Website",
      ].join("\n\n");

      const result = await resend.emails.send(
        {
          from: env.RESEND_FROM_EMAIL,
          to: env.CONTACT_TO_EMAIL || "khenglorsamnang.nu@gmail.com",
          replyTo: email,
          subject: `New Portfolio Contact Message - ${name}`,
          html,
          text,
        },
        { idempotencyKey: `${record.id}:email` },
      );
      if (result?.error) {
        throw new DeliveryError("resend_rejected", {
          retryable: RETRYABLE_RESEND_ERRORS.has(result.error.name),
        });
      }
      if (!result?.data?.id) {
        throw new DeliveryError("resend_unconfirmed", { retryable: true });
      }
      return result.data.id;
    },

    async telegram(record) {
      const { name, email, message } = record.payload;
      const received = new Date(record.createdAt).toISOString();
      const location = record.visitorLocation;
      const text = [
        "🔔 NEW PORTFOLIO MESSAGE",
        "",
        `👤 Name: ${name}`,
        "",
        `📧 Email: ${email}`,
        "",
        "💬 Message:",
        message,
        "",
        `🕒 Received: ${received}`,
        ...(location
          ? [
              "",
              `📍 Approximate location: ${[location.city, location.country].filter(Boolean).join(", ") || "Unavailable"}`,
            ]
          : []),
        "",
        "🌐 Source: Portfolio Contact Form",
      ].join("\n");

      return sendTelegramText(text);
    },

    async visitor(visitor) {
      const place = [visitor.location?.city, visitor.location?.country]
        .filter(Boolean)
        .join(", ");
      const diagnostics = visitor.diagnostics || {};
      const text = [
        "NEW PORTFOLIO VISITOR",
        "",
        `Country: ${visitor.location?.country || "Unavailable"}`,
        `Country Code: ${visitor.location?.countryCode || "Unavailable"}`,
        `City: ${visitor.location?.city || "Unavailable"}`,
        `Region: ${visitor.location?.region || "Unavailable"}`,
        `Location: ${place || "Unavailable"} (approximate IP-based location)`,
        `Page: ${visitor.page}`,
        `Device: ${visitor.device}`,
        `Browser: ${visitor.browser}`,
        `Time: ${visitor.visitedAt}`,
        `Referrer: ${visitor.referrerDomain}`,
        "",
        `Geo diagnostics: database=${diagnostics.geoDatabaseAvailable ? "available" : "unavailable"}, reader=${diagnostics.geoReaderInitialized ? "initialized" : "not_initialized"}, clientIpSource=${diagnostics.clientIpSource || "unknown"}, clientIpClass=${diagnostics.clientIpClass || "unknown"}, socketIpClass=${diagnostics.socketIpClass || "unknown"}, forwardedHops=${diagnostics.forwardedChainLength ?? 0}, forwardedClasses=${diagnostics.forwardedChainClasses?.join(",") || "none"}, forwardedChainValid=${diagnostics.forwardedChainValid ?? "unknown"}, trustProxyHops=${diagnostics.trustProxyHops ?? "unknown"}, geoLookupStatus=${diagnostics.geoLookupStatus || "unknown"}`,
      ].join("\n");
      return sendTelegramText(text);
    },
  };
}

function recordKey(id) {
  return `${RECORD_PREFIX}${id}`;
}

async function readRecord(redis, id) {
  const stored = await redis.get(recordKey(id));
  if (!stored) return null;
  if (typeof stored === "object") return stored;
  try {
    return JSON.parse(stored);
  } catch {
    throw new Error("Stored contact record is invalid");
  }
}

async function writeRecord(redis, record) {
  await redis.set(recordKey(record.id), JSON.stringify(record), {
    ex: RECORD_TTL_SECONDS,
  });
}

function getDeliveryStatus(record) {
  return {
    email: record.delivery.email.status,
    telegram: record.delivery.telegram.status,
  };
}

function hasPendingDelivery(record) {
  return Object.values(record.delivery).some(
    (channel) => channel.status === "PENDING",
  );
}

function retryDelay(attempts) {
  return Math.min(30000 * 2 ** Math.max(0, attempts - 1), 6 * 60 * 60 * 1000);
}

async function rateLimit(redis, ip) {
  const ipHash = createHash("sha256").update(ip || "unknown").digest("hex");
  const count = Number(
    await redis.eval(
      RATE_LIMIT_SCRIPT,
      [`portfolio:contact:rate:${ipHash}`],
      [String(RATE_WINDOW_SECONDS)],
    ),
  );
  return count <= RATE_LIMIT;
}

export function originAllowed(req, env) {
  if (req.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.get("origin");
  if (!origin) return true;

  const configuredOrigins = (env.CONTACT_ALLOWED_ORIGIN || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const sameOrigin = `${req.protocol}://${req.get("host")}`;
  return origin === sameOrigin || configuredOrigins.includes(origin);
}

function logFailure(logger, requestId, channel, error) {
  const code =
    error instanceof DeliveryError ? error.code : "provider_unexpected_error";
  logger.error(
    JSON.stringify({
      event: "contact_delivery_failed",
      requestId,
      channel,
      errorCode: code,
    }),
  );
}

export async function processContactDelivery(
  id,
  { redis, sendEmail, sendTelegram, logger = console, retryFailed = false },
) {
  const lockToken = randomUUID();
  const lockKey = `${LOCK_PREFIX}${id}`;
  const acquired = await redis.set(lockKey, lockToken, { nx: true, ex: 30 });
  if (!acquired) return readRecord(redis, id);

  try {
    const record = await readRecord(redis, id);
    if (!record) {
      await redis.zrem(QUEUE_KEY, id);
      return null;
    }
    if (retryFailed) {
      for (const channel of Object.values(record.delivery)) {
        if (channel.status === "FAILED") {
          channel.status = "PENDING";
          channel.attempts = 0;
          channel.lastError = null;
        }
      }
    }
    const channels = [
      ["email", sendEmail],
      ["telegram", sendTelegram],
    ].filter(([name]) => record.delivery[name].status === "PENDING");
    const results = await Promise.allSettled(
      channels.map(([, send]) => send(record)),
    );

    let nextAttempt = Date.now() + 6 * 60 * 60 * 1000;
    results.forEach((result, index) => {
      const [channelName] = channels[index];
      const channel = record.delivery[channelName];
      channel.attempts += 1;
      if (result.status === "fulfilled") {
        channel.status = "SUCCESS";
        channel.providerId = result.value;
        channel.lastError = null;
        return;
      }

      logFailure(logger, id, channelName, result.reason);
      channel.status =
        result.reason instanceof DeliveryError && !result.reason.retryable
          ? "FAILED"
          : "PENDING";
      channel.lastError =
        result.reason instanceof DeliveryError
          ? result.reason.code
          : "provider_unexpected_error";
      if (channel.status === "PENDING") {
        nextAttempt = Math.min(
          nextAttempt,
          Date.now() + retryDelay(channel.attempts),
        );
      }
    });

    await writeRecord(redis, record);
    if (hasPendingDelivery(record)) {
      await redis.zadd(QUEUE_KEY, {
        score: nextAttempt,
        member: id,
      });
    } else {
      await redis.zrem(QUEUE_KEY, id);
    }
    return record;
  } finally {
    await redis.eval(RELEASE_LOCK_SCRIPT, [lockKey], [lockToken]);
  }
}

export function createContactRouter({
  redis,
  sendEmail,
  sendTelegram,
  geoLookup = () => null,
  clientIpHeader = "express",
  trustProxyHops = 1,
  env = process.env,
  logger = console,
}) {
  const router = express.Router();

  router.post("/", async (req, res) => {
    const requestId = req.get("Idempotency-Key") || "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return res.status(400).json({ error: "Invalid request. Please try again." });
    }
    if (!originAllowed(req, env)) {
      return res.status(403).json({ error: "Request origin is not allowed." });
    }

    if (!redis) {
      return res.status(503).json({
        error: "The contact service is temporarily unavailable.",
      });
    }

    try {
      if (!(await rateLimit(redis, req.ip))) {
        res.set("Retry-After", String(RATE_WINDOW_SECONDS));
        return res.status(429).json({
          error: "Too many messages. Please try again later.",
        });
      }

      const validation = validateContactPayload(req.body);
      if (validation.error || req.body?.website) {
        return res.status(400).json({
          error: "Please check your contact details.",
        });
      }
      const payload = validation.value;
      const analyticsAllowed = hasAnalyticsConsent(req);
      let visitorLocation = null;
      if (
        analyticsAllowed &&
        env.NODE_ENV === "production" &&
        env.VISITOR_TRACKING_ENABLED !== "false"
      ) {
        const clientIp = getClientIpFromRequest(req, {
          clientIpHeader,
          trustProxyHops,
        });
        let lookupResult = {
          location: null,
          geoLookupStatus: "database_unavailable",
        };
        try {
          lookupResult = geoLookup(clientIp.address);
        } catch {
          lookupResult = {
            location: null,
            geoLookupStatus: "database_unavailable",
          };
        }
        visitorLocation = lookupResult?.location || null;
        if (lookupResult?.geoLookupStatus !== "success") {
          logger.warn(
            JSON.stringify({
              event: "contact_location_lookup_failed",
              clientIpSource: clientIp.clientIpSource,
              clientIpClass: clientIp.clientIpClass,
              clientIpHeader,
              forwardedChainLength: clientIp.forwardedChainLength,
              forwardedChainClasses: clientIp.forwardedChainClasses,
              trustProxyHops,
              geoLookupStatus: lookupResult.geoLookupStatus,
            }),
          );
        }
      }
      const payloadHash = createHash("sha256")
        .update(JSON.stringify(payload))
        .digest("hex");
      let record = await readRecord(redis, requestId);
      if (record && record.payloadHash !== payloadHash) {
        return res.status(409).json({
          error: "This request ID was already used for a different message.",
        });
      }

      if (!record) {
        const now = new Date().toISOString();
        const candidate = {
          id: requestId,
          payload,
          visitorLocation,
          payloadHash,
          createdAt: now,
          delivery: {
            email: { status: "PENDING", attempts: 0, providerId: null },
            telegram: { status: "PENDING", attempts: 0, providerId: null },
          },
        };
        const created = await redis.set(
          recordKey(requestId),
          JSON.stringify(candidate),
          { nx: true, ex: RECORD_TTL_SECONDS },
        );
        if (created) {
          record = candidate;
          await redis.zadd(QUEUE_KEY, {
            score: Date.now(),
            member: requestId,
          });
        } else {
          record = await readRecord(redis, requestId);
        }
      }

      const delivery = await processContactDelivery(requestId, {
        redis,
        sendEmail,
        sendTelegram,
        logger,
        retryFailed: true,
      });
      if (!delivery) {
        return res.status(503).json({
          error: "The contact service is temporarily unavailable.",
        });
      }

      const statuses = getDeliveryStatus(delivery);
      const complete =
        statuses.email === "SUCCESS" && statuses.telegram === "SUCCESS";
      if (complete) return res.status(200).json({ ok: true, delivery: statuses });

      return res.status(202).json({
        ok: false,
        accepted: true,
        queued: hasPendingDelivery(delivery),
        delivery: statuses,
      });
    } catch (error) {
      logger.error(
        JSON.stringify({
          event: "contact_request_failed",
          requestId,
          errorCode: "contact_service_error",
        }),
      );
      return res.status(503).json({
        error: "The contact service is temporarily unavailable.",
      });
    }
  });

  return router;
}

export const contactQueueKey = QUEUE_KEY;
