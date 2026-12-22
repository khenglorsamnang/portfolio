import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  createNotificationSenders,
  escapeHtml,
  processContactDelivery,
  validateContactPayload,
} from "./contact-service.js";

class MemoryRedis {
  values = new Map();
  sorted = new Map();

  async get(key) {
    const value = this.values.get(key);
    if (typeof value !== "string") return value ?? null;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  async set(key, value, options = {}) {
    if (options.nx && this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }

  async zadd(key, { score, member }) {
    const entries = this.sorted.get(key) || new Map();
    entries.set(member, score);
    this.sorted.set(key, entries);
    return 1;
  }

  async zrem(key, member) {
    this.sorted.get(key)?.delete(member);
    return 1;
  }

  async eval(script, keys, args) {
    if (script.includes("INCR")) return 1;
    const lock = this.values.get(keys[0]);
    if (lock === args[0]) {
      this.values.delete(keys[0]);
      return 1;
    }
    return 0;
  }
}

const samplePayload = {
  name: "Alex Example",
  email: "alex@example.com",
  message: "Hello, I am interested in your work.",
};

function makeRecord(overrides = {}) {
  return {
    id: randomUUID(),
    payload: samplePayload,
    payloadHash: "payload-hash",
    createdAt: new Date("2026-12-22T00:00:00.000Z").toISOString(),
    delivery: {
      email: { status: "PENDING", attempts: 0, providerId: null },
      telegram: { status: "PENDING", attempts: 0, providerId: null },
    },
    ...overrides,
  };
}

test("validates and trims contact fields on the server", () => {
  assert.deepEqual(validateContactPayload(samplePayload).value, samplePayload);
  assert.equal(validateContactPayload({ ...samplePayload, name: "  " }).error, "invalid_name");
  assert.equal(validateContactPayload({ ...samplePayload, email: "not-an-email" }).error, "invalid_email");
  assert.equal(validateContactPayload({ ...samplePayload, message: " " }).error, "invalid_message");
  assert.equal(
    validateContactPayload({ ...samplePayload, message: "x".repeat(3501) }).error,
    "invalid_message",
  );
});

test("escapes untrusted email HTML", () => {
  assert.equal(escapeHtml(`<script a="b">&'`), "&lt;script a=&quot;b&quot;&gt;&amp;&#39;");
});

test("email sender includes reply-to and escaped HTML and requires provider confirmation", async () => {
  let sent;
  const senders = createNotificationSenders({
    env: {
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "Portfolio <verified@example.com>",
      CONTACT_TO_EMAIL: "owner@example.com",
    },
    resend: {
      emails: {
        async send(message, options) {
          sent = { message, options };
          return { data: { id: "email-provider-id" } };
        },
      },
    },
  });
  const record = makeRecord({
    payload: { ...samplePayload, name: "<Visitor>" },
    visitorLocation: { country: "Cambodia", city: "Phnom Penh" },
  });

  assert.equal(await senders.email(record), "email-provider-id");
  assert.equal(sent.message.replyTo, samplePayload.email);
  assert.equal(sent.message.to, "owner@example.com");
  assert.match(sent.message.html, /&lt;Visitor&gt;/);
  assert.match(sent.message.html, /Phnom Penh, Cambodia/);
  assert.match(sent.message.text, /Phnom Penh, Cambodia/);
  assert.equal(sent.options.idempotencyKey, `${record.id}:email`);
});

test("Telegram sender validates the official API response", async () => {
  let request;
  const senders = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async (url, options) => {
      request = { url, body: JSON.parse(options.body) };
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, result: { message_id: 42 } };
        },
      };
    },
  });
  const record = makeRecord({
    visitorLocation: { country: "Cambodia", city: "Phnom Penh" },
  });

  assert.equal(await senders.telegram(record), "42");
  assert.equal(
    request.url,
    "https://api.telegram.org/bottest-token/sendMessage",
  );
  assert.equal(request.body.chat_id, "123");
  assert.match(request.body.text, /NEW PORTFOLIO MESSAGE/);
  assert.match(request.body.text, /Portfolio Contact Form/);
  assert.match(request.body.text, /Phnom Penh, Cambodia/);
  assert.equal(request.body.text.includes("8.8.8.8"), false);
});

test("visitor Telegram sender includes approximate metadata but no IP", async () => {
  let message;
  const senders = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async (_url, options) => {
      message = JSON.parse(options.body).text;
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, result: { message_id: 43 } };
        },
      };
    },
  });

  assert.equal(
    await senders.visitor({
      location: {
        country: "Cambodia",
        countryCode: "KH",
        city: "Phnom Penh",
        region: "12",
      },
      ip: "8.8.8.8",
      page: "Projects",
      device: "Desktop",
      browser: "Chrome",
      visitedAt: "2026-12-22T00:00:00.000Z",
      referrerDomain: "search.example",
      diagnostics: {
        geoDatabaseAvailable: true,
        geoDatabasePathConfigured: true,
        geoReaderInitialized: true,
        clientIpSource: "x-forwarded-for",
        clientIpClass: "public",
        socketIpClass: "private",
        geoLookupStatus: "success",
      },
    }),
    "43",
  );
  assert.match(message, /New portfolio visitor/);
  assert.match(message, /Approximate location: Phnom Penh, Cambodia/);
  assert.match(message, /Page: Projects/);
  assert.match(message, /Device: Desktop/);
  assert.match(message, /Browser: Chrome/);
  assert.match(message, /Time: 2026-12-22T00:00:00\.000Z/);
  assert.match(message, /Referrer: search\.example/);
  assert.doesNotMatch(message, /Geo diagnostics|forwardedHops|socketIpClass/);
  assert.equal(message.includes("8.8.8.8"), false);
});

test("visitor Telegram alert keeps missing-location details concise and preserves country", async () => {
  let message;
  const senders = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async (_url, options) => {
      message = JSON.parse(options.body).text;
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, result: { message_id: 44 } };
        },
      };
    },
  });

  await senders.visitor({
    location: null,
    page: "Home",
    device: "Mobile",
    browser: "Safari",
    visitedAt: "2026-12-22T13:01:20.112Z",
    referrerDomain: "facebook.com",
    diagnostics: {
      geoLookupStatus: "private_ip",
      forwardedChainClasses: ["public", "public", "private"],
      trustProxyHops: 1,
    },
  });
  assert.match(message, /Approximate location: Unavailable/);
  assert.match(message, /Selected IP was not public; GeoIP was skipped/);
  assert.match(message, /Referrer: facebook\.com/);
  assert.doesNotMatch(message, /forwardedClasses|forwardedHops|trustProxyHops/);

  await senders.visitor({
    location: { country: "United States", city: null },
    page: "About",
    device: "Desktop",
    browser: "Chrome",
    visitedAt: "2026-12-22T13:01:20.112Z",
    referrerDomain: "Unavailable",
    diagnostics: { geoLookupStatus: "city_not_found" },
  });
  assert.match(message, /Approximate location: United States/);
  assert.doesNotMatch(message, /Unavailable/);
});

test("Telegram configuration errors identify the missing setting without exposing values", async () => {
  const missingToken = createNotificationSenders({
    env: { TELEGRAM_CHAT_ID: "123" },
  });
  await assert.rejects(
    missingToken.visitor({}),
    (error) => error.code === "telegram_bot_token_missing",
  );

  const missingChat = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token" },
  });
  await assert.rejects(
    missingChat.visitor({}),
    (error) => error.code === "telegram_chat_id_missing",
  );
});

test("Telegram rejection reports safe status and retries only rate limits", async () => {
  const rateLimited = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      async json() {
        return {
          ok: false,
          error_code: 429,
          description: "Too many requests",
        };
      },
    }),
  });
  await assert.rejects(
    rateLimited.visitor({}),
    (error) =>
      error.code === "telegram_rejected" &&
      error.httpStatus === 429 &&
      error.telegramErrorCode === 429 &&
      error.retryable === true &&
      error.message === "telegram_rejected",
  );

  const unauthorized = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      async json() {
        return { ok: false, error_code: 401, description: "Unauthorized" };
      },
    }),
  });
  await assert.rejects(
    unauthorized.visitor({}),
    (error) =>
      error.code === "telegram_rejected" &&
      error.httpStatus === 401 &&
      error.telegramErrorCode === 401 &&
      error.retryable === false,
  );
});

test("Telegram sender rejects malformed and unconfirmed API responses", async () => {
  const missingMessageId = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      async json() {
        return { ok: true, result: {} };
      },
    }),
  });
  await assert.rejects(
    missingMessageId.visitor({}),
    (error) =>
      error.code === "telegram_rejected" &&
      error.httpStatus === 200 &&
      error.retryable === false,
  );

  const invalidJson = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async () => ({
      ok: false,
      status: 502,
      async json() {
        throw new Error("upstream response body");
      },
    }),
  });
  await assert.rejects(
    invalidJson.visitor({}),
    (error) =>
      error.code === "telegram_invalid_response" &&
      error.httpStatus === 502 &&
      error.message === "telegram_invalid_response",
  );
});

test("Telegram network errors are not automatically retried because acceptance is ambiguous", async () => {
  const senders = createNotificationSenders({
    env: { TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_CHAT_ID: "123" },
    fetchImpl: async () => {
      throw Object.assign(new Error("network timeout"), {
        cause: { code: "ECONNRESET" },
      });
    },
  });
  await assert.rejects(
    senders.telegram(makeRecord()),
    (error) =>
      error.code === "telegram_network_error" &&
      error.networkCode === "ECONNRESET" &&
      error.retryable === false &&
      error.message === "telegram_network_error",
  );
});

test("both notification channels are attempted concurrently and partial success is retained", async () => {
  const redis = new MemoryRedis();
  const record = makeRecord();
  await redis.set(`portfolio:contact:record:${record.id}`, JSON.stringify(record));
  let started = 0;
  let release;
  const bothStarted = new Promise((resolve) => {
    release = resolve;
  });
  const sendEmail = async () => {
    started += 1;
    if (started === 2) release();
    await bothStarted;
    throw new Error("provider unavailable");
  };
  const sendTelegram = async () => {
    started += 1;
    if (started === 2) release();
    await bothStarted;
    return "42";
  };

  const result = await processContactDelivery(record.id, {
    redis,
    sendEmail,
    sendTelegram,
    logger: { error() {} },
  });

  assert.equal(started, 2);
  assert.equal(result.delivery.email.status, "PENDING");
  assert.equal(result.delivery.telegram.status, "SUCCESS");
  assert.equal(result.delivery.telegram.providerId, "42");
});

test("concurrent contact workers do not deliver the same record twice", async () => {
  const redis = new MemoryRedis();
  const record = makeRecord();
  await redis.set(`portfolio:contact:record:${record.id}`, JSON.stringify(record));
  let release;
  const sendStarted = new Promise((resolve) => {
    release = resolve;
  });
  let started;
  const deliveryStarted = new Promise((resolve) => {
    started = resolve;
  });
  let sends = 0;
  const send = async () => {
    sends += 1;
    started();
    await sendStarted;
    return "provider-id";
  };
  const first = processContactDelivery(record.id, {
    redis,
    sendEmail: send,
    sendTelegram: send,
    logger: { error() {} },
  });

  await deliveryStarted;
  await processContactDelivery(record.id, {
    redis,
    sendEmail: send,
    sendTelegram: send,
    logger: { error() {} },
  });
  assert.equal(sends, 2);

  release();
  const result = await first;
  assert.equal(result.delivery.email.status, "SUCCESS");
  assert.equal(result.delivery.telegram.status, "SUCCESS");
});

test("successful channels are not sent again when retrying a partial delivery", async () => {
  const redis = new MemoryRedis();
  const record = makeRecord({
    delivery: {
      email: { status: "SUCCESS", attempts: 1, providerId: "already-sent" },
      telegram: { status: "PENDING", attempts: 0, providerId: null },
    },
  });
  await redis.set(`portfolio:contact:record:${record.id}`, JSON.stringify(record));
  let emailCalls = 0;
  let telegramCalls = 0;

  const result = await processContactDelivery(record.id, {
    redis,
    async sendEmail() {
      emailCalls += 1;
    },
    async sendTelegram() {
      telegramCalls += 1;
      return "43";
    },
    logger: { error() {} },
  });

  assert.equal(emailCalls, 0);
  assert.equal(telegramCalls, 1);
  assert.equal(result.delivery.email.providerId, "already-sent");
  assert.equal(result.delivery.telegram.status, "SUCCESS");
});

test("provider configuration and unconfirmed provider responses are never reported as success", async () => {
  const missing = createNotificationSenders({ env: {} });
  await assert.rejects(
    missing.email(makeRecord()),
    (error) => error.code === "email_not_configured",
  );

  const noConfirmation = createNotificationSenders({
    env: {
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "verified@example.com",
    },
    resend: { emails: { async send() { return { data: null, error: null }; } } },
  });
  await assert.rejects(
    noConfirmation.email(makeRecord()),
    (error) => error.code === "resend_unconfirmed",
  );
});

test("Resend transient API errors are marked retryable", async () => {
  const senders = createNotificationSenders({
    env: {
      RESEND_API_KEY: "test-key",
      RESEND_FROM_EMAIL: "verified@example.com",
    },
    resend: {
      emails: {
        async send() {
          return {
            data: null,
            error: { name: "internal_server_error", message: "provider error" },
          };
        },
      },
    },
  });
  await assert.rejects(
    senders.email(makeRecord()),
    (error) => error.code === "resend_rejected" && error.retryable,
  );
});
