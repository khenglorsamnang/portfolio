import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import test from "node:test";
import { createContactRouter, DeliveryError } from "./contact-service.js";

class MemoryRedis {
  values = new Map();
  sorted = new Map();
  counters = new Map();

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
    if (script.includes("INCR")) {
      const count = (this.counters.get(keys[0]) || 0) + 1;
      this.counters.set(keys[0], count);
      return count;
    }
    if (this.values.get(keys[0]) === args[0]) {
      this.values.delete(keys[0]);
      return 1;
    }
    return 0;
  }
}

async function createTestServer(options = {}) {
  const app = express();
  app.set("trust proxy", 1);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const redis = Object.hasOwn(options, "redis")
    ? options.redis
    : new MemoryRedis();
  app.use(express.json({ limit: "12kb" }));
  app.use(
    "/api/contact",
    createContactRouter({
      redis,
      sendEmail: options.sendEmail || (async () => "email-id"),
      sendTelegram: options.sendTelegram || (async () => "telegram-id"),
      geoLookup: options.geoLookup,
      env: options.env,
      logger: { error() {}, warn() {} },
    }),
  );
  return {
    redis,
    server,
    url: `http://127.0.0.1:${server.address().port}/api/contact`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

async function post(server, { payload, id = randomUUID(), headers = {} } = {}) {
  return fetch(server.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": id,
      ...headers,
    },
    body: JSON.stringify(
      payload || {
        name: "Alex Example",
        email: "alex@example.com",
        message: "Hello from the test.",
      },
    ),
  });
}

test("contact API rejects invalid fields and honeypot submissions", async (t) => {
  const server = await createTestServer();
  t.after(server.close);

  const invalidCases = [
    { name: "", email: "alex@example.com", message: "Hello." },
    { name: "Alex", email: "invalid", message: "Hello." },
    { name: "Alex", email: "alex@example.com", message: " " },
    {
      name: "Alex",
      email: "alex@example.com",
      message: "x".repeat(3501),
    },
    {
      name: "Alex",
      email: "alex@example.com",
      message: "Hello.",
      website: "spam.example",
    },
  ];

  for (const payload of invalidCases) {
    const response = await post(server, { payload });
    assert.equal(response.status, 400);
  }
});

test("contact API rejects cross-site submissions", async (t) => {
  const server = await createTestServer();
  t.after(server.close);
  const response = await post(server, {
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  assert.equal(response.status, 403);
});

test("contact API returns an explicit unavailable response without durable storage", async (t) => {
  const server = await createTestServer({ redis: null });
  t.after(server.close);
  const response = await post(server);
  assert.equal(response.status, 503);
});

test("contact API confirms both deliveries and does not resend an idempotent request", async (t) => {
  let emailCalls = 0;
  let telegramCalls = 0;
  const server = await createTestServer({
    async sendEmail() {
      emailCalls += 1;
      return "email-id";
    },
    async sendTelegram() {
      telegramCalls += 1;
      return "telegram-id";
    },
  });
  t.after(server.close);
  const id = randomUUID();

  const first = await post(server, { id });
  const repeat = await post(server, { id });
  assert.equal(first.status, 200);
  assert.equal(repeat.status, 200);
  assert.equal(emailCalls, 1);
  assert.equal(telegramCalls, 1);
});

test("contact API records partial delivery while attempting both channels", async (t) => {
  let telegramCalls = 0;
  const server = await createTestServer({
    async sendEmail() {
      throw new DeliveryError("email_temporarily_unavailable", {
        retryable: true,
      });
    },
    async sendTelegram() {
      telegramCalls += 1;
      return "telegram-id";
    },
  });
  t.after(server.close);

  const response = await post(server);
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.accepted, true);
  assert.equal(body.queued, true);
  assert.equal(body.delivery.email, "PENDING");
  assert.equal(body.delivery.telegram, "SUCCESS");
  assert.equal(telegramCalls, 1);
});

test("contact API reports Telegram failure without losing confirmed email delivery", async (t) => {
  const server = await createTestServer({
    async sendEmail() {
      return "email-id";
    },
    async sendTelegram() {
      throw new DeliveryError("telegram_rejected");
    },
  });
  t.after(server.close);

  const response = await post(server);
  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal(body.accepted, true);
  assert.equal(body.queued, false);
  assert.equal(body.delivery.email, "SUCCESS");
  assert.equal(body.delivery.telegram, "FAILED");
});

test("contact API rejects request ID reuse with a different message", async (t) => {
  const server = await createTestServer();
  t.after(server.close);
  const id = randomUUID();

  assert.equal((await post(server, { id })).status, 200);
  const response = await post(server, {
    id,
    payload: {
      name: "Alex Example",
      email: "alex@example.com",
      message: "A different message.",
    },
  });
  assert.equal(response.status, 409);
});

test("contact API rate-limits requests", async (t) => {
  const server = await createTestServer();
  t.after(server.close);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await post(server)).status, 200);
  }
  const limited = await post(server);
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
});

test("contact notifications require analytics consent for approximate location", async (t) => {
  let locationLookups = 0;
  let deliveredRecord;
  const server = await createTestServer({
    env: { NODE_ENV: "production", VISITOR_TRACKING_ENABLED: "true" },
    geoLookup() {
      locationLookups += 1;
      return {
        location: { country: "Cambodia", city: "Phnom Penh" },
        geoLookupStatus: "success",
      };
    },
    async sendTelegram(record) {
      deliveredRecord = record;
      return "telegram-id";
    },
  });
  t.after(server.close);

  const noConsent = await post(server);
  assert.equal(noConsent.status, 200);
  assert.equal(deliveredRecord.visitorLocation, null);
  assert.equal(locationLookups, 0);

  const consented = await post(server, {
    headers: { Cookie: "kl-analytics-consent=accepted" },
  });
  assert.equal(consented.status, 200);
  assert.deepEqual(deliveredRecord.visitorLocation, {
    country: "Cambodia",
    city: "Phnom Penh",
  });
  assert.equal(locationLookups, 1);

  const optedOut = await post(server, {
    headers: { Cookie: "kl-analytics-consent=declined" },
  });
  assert.equal(optedOut.status, 200);
  assert.equal(locationLookups, 1);
});

test("contact delivery continues when approximate location lookup fails", async (t) => {
  let emailSent = false;
  const server = await createTestServer({
    env: { NODE_ENV: "production", VISITOR_TRACKING_ENABLED: "true" },
    geoLookup() {
      throw new Error("local geolocation database unavailable");
    },
    async sendEmail() {
      emailSent = true;
      return "email-id";
    },
  });
  t.after(server.close);

  const response = await post(server, {
    headers: { Cookie: "kl-analytics-consent=accepted" },
  });
  assert.equal(response.status, 200);
  assert.equal(emailSent, true);
});
