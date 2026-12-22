import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import test from "node:test";
import {
  createVisitorRouter,
  lookupApproximateLocation,
} from "./visitor-service.js";

class MemoryRedis {
  values = new Map();
  sets = new Map();
  counters = new Map();

  async set(key, value, options = {}) {
    if (options.nx && this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }

  async sadd(key, value) {
    const members = this.sets.get(key) || new Set();
    const size = members.size;
    members.add(value);
    this.sets.set(key, members);
    return members.size === size ? 0 : 1;
  }

  async expire() {
    return 1;
  }

  async eval(_script, [key]) {
    const count = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, count);
    return count;
  }
}

async function createTestServer(options = {}) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "12kb" }));
  const redis = options.redis || new MemoryRedis();
  app.use(
    "/api/track-visit",
    createVisitorRouter({
      redis,
      sendTelegram: options.sendTelegram || (async () => "message-id"),
      geoLookup: options.geoLookup || (() => null),
      env: {
        NODE_ENV: "production",
        VISITOR_TRACKING_ENABLED: "true",
        CONTACT_ALLOWED_ORIGIN: "http://portfolio.example",
        ...options.env,
      },
      logger: options.logger || { warn() {}, error() {} },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    redis,
    server,
    url: `http://127.0.0.1:${server.address().port}/api/track-visit`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function postVisit(server, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    "Cookie": "kl-analytics-consent=accepted",
    "X-Forwarded-Host": "portfolio.example",
    "Origin": "http://portfolio.example",
    "X-Forwarded-For": "8.8.8.8",
    "User-Agent": "Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36",
    "Referer": "https://search.example/results?query=private",
    ...options.headers,
  };
  if (options.withoutConsentCookie) delete headers.Cookie;
  return fetch(server.url, {
    method: "POST",
    headers,
    body: JSON.stringify(
      options.body || { sessionId: randomUUID(), page: "home" },
    ),
  });
}

test("sends one first-session alert and records distinct page views", async (t) => {
  let notifications = 0;
  let visitor;
  const server = await createTestServer({
    geoLookup(ip) {
      assert.equal(ip, "8.8.8.8");
      return { country: "KH", city: "Phnom Penh" };
    },
    async sendTelegram(details) {
      notifications += 1;
      visitor = details;
      return "telegram-message-id";
    },
  });
  t.after(server.close);
  const sessionId = randomUUID();

  const first = await postVisit(server, {
    body: {
      sessionId,
      page: "home",
      location: { country: "Fake", city: "Injected" },
      device: "Fake",
      browser: "Fake",
      visitedAt: "not-a-server-time",
      ip: "203.0.113.1",
    },
  });
  const nextPage = await postVisit(server, {
    body: { sessionId, page: "projects" },
  });
  const refresh = await postVisit(server, {
    body: { sessionId, page: "projects" },
  });

  assert.equal(first.status, 201);
  assert.equal(nextPage.status, 200);
  assert.equal(refresh.status, 200);
  assert.equal(notifications, 1);
  assert.deepEqual(visitor.location, {
    country: "Cambodia",
    city: "Phnom Penh",
  });
  assert.equal(visitor.page, "Home");
  assert.equal(visitor.device, "Desktop");
  assert.equal(visitor.browser, "Chrome");
  assert.equal(visitor.referrerDomain, "search.example");
  assert.equal(visitor.visitedAt, new Date(visitor.visitedAt).toISOString());
  assert.equal(JSON.stringify(visitor).includes("8.8.8.8"), false);
  assert.equal(JSON.stringify(visitor).includes("private"), false);
  assert.ok(
    [...server.redis.sets.values()].some(
      (pages) => pages.has("home") && pages.has("projects"),
    ),
  );
});

test("missing and failed geolocation do not prevent visitor notification", async (t) => {
  for (const geoLookup of [() => null, () => { throw new Error("lookup failed"); }]) {
    let notified = false;
    const warnings = [];
    const server = await createTestServer({
      geoLookup,
      async sendTelegram(visitor) {
        notified = true;
        assert.equal(visitor.location, null);
      },
      logger: {
        warn(message) {
          warnings.push(message);
        },
        error() {},
      },
    });
    t.after(server.close);

    const response = await postVisit(server);
    assert.equal(response.status, 201);
    assert.equal(notified, true);
    assert.equal(warnings.length, geoLookup.toString().includes("throw") ? 1 : 0);
  }
});

test("tracks by default but respects opt-out, environment and localhost", async (t) => {
  let notifications = 0;
  const cases = [
    { env: { NODE_ENV: "development", VISITOR_TRACKING_ENABLED: "true" } },
    { env: { NODE_ENV: "production", VISITOR_TRACKING_ENABLED: "false" } },
    { headers: { Cookie: "kl-analytics-consent=declined" } },
    {
      headers: {
        "X-Forwarded-For": "127.0.0.1",
        "X-Forwarded-Host": "localhost",
      },
    },
  ];

  for (const testCase of cases) {
    const server = await createTestServer({
      ...testCase,
      async sendTelegram() {
        notifications += 1;
      },
    });
    t.after(server.close);
    const response = await postVisit(server, {
      headers: testCase.headers,
    });
    assert.equal(response.status, 204);
  }
  assert.equal(notifications, 0);
});

test("tracks a production visit without requiring an analytics cookie", async (t) => {
  let notifications = 0;
  const server = await createTestServer({
    async sendTelegram() {
      notifications += 1;
    },
  });
  t.after(server.close);

  const response = await postVisit(server, { withoutConsentCookie: true });
  assert.equal(response.status, 201);
  assert.equal(notifications, 1);
});

test("classifies common mobile and tablet user agents", async (t) => {
  const cases = [
    {
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36",
      device: "Mobile",
      browser: "Chrome",
    },
    {
      userAgent:
        "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Version/17.0 Safari/605.1",
      device: "Tablet",
      browser: "Safari",
    },
  ];

  for (const testCase of cases) {
    let visitor;
    const server = await createTestServer({
      async sendTelegram(details) {
        visitor = details;
      },
    });
    t.after(server.close);
    const response = await postVisit(server, {
      headers: { "User-Agent": testCase.userAgent },
    });
    assert.equal(response.status, 201);
    assert.equal(visitor.device, testCase.device);
    assert.equal(visitor.browser, testCase.browser);
  }
});

test("rejects invalid pages and rate-limits abusive visit events", async (t) => {
  const server = await createTestServer();
  t.after(server.close);

  assert.equal(
    (
      await postVisit(server, {
        body: { sessionId: randomUUID(), page: "admin" },
      })
    ).status,
    400,
  );

  const sessionId = randomUUID();
  for (let i = 0; i < 40; i += 1) {
    assert.equal(
      (
        await postVisit(server, {
          body: { sessionId, page: "home" },
        })
      ).status,
      i === 0 ? 201 : 200,
    );
  }
  const limited = await postVisit(server, {
    body: { sessionId: randomUUID(), page: "about" },
  });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
});

test("approximate location returns only country and city, never coordinates", () => {
  assert.deepEqual(
    lookupApproximateLocation("8.8.8.8", () => ({
      country: "KH",
      city: " Phnom Penh ",
      ll: [11.56, 104.92],
    })),
    { country: "Cambodia", city: "Phnom Penh" },
  );
  assert.equal(lookupApproximateLocation("127.0.0.1", () => {
    throw new Error("loopback should not be looked up");
  }), null);
});
