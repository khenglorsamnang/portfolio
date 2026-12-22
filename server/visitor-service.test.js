import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import test from "node:test";
import {
  createVisitorRouter,
  lookupApproximateLocation,
  processVisitorNotification,
  visitorNotificationQueueKey,
} from "./visitor-service.js";
import {
  getClientIpFromRequest,
  getGeoDatabaseDiagnostics,
  geoDatabaseDiagnostics,
  normalizeClientIp,
  parseClientIpHeader,
  parseTrustProxyHops,
} from "./visitor-location.js";

class MemoryRedis {
  values = new Map();
  sets = new Map();
  counters = new Map();
  sortedSets = new Map();

  async set(key, value, options = {}) {
    if (options.nx && this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }

  async get(key) {
    return this.values.get(key) ?? null;
  }

  async del(key) {
    return this.values.delete(key) ? 1 : 0;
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

  async zadd(key, { score, member }) {
    const members = this.sortedSets.get(key) || new Map();
    const existing = members.has(member);
    members.set(member, Number(score));
    this.sortedSets.set(key, members);
    return existing ? 0 : 1;
  }

  async zrem(key, member) {
    return this.sortedSets.get(key)?.delete(member) ? 1 : 0;
  }

  async zrange(key, start, end, options = {}) {
    const members = [...(this.sortedSets.get(key) || new Map()).entries()]
      .sort((left, right) => left[1] - right[1])
      .filter(([, score]) => !options.byScore || (score >= start && score <= end))
      .slice(options.offset || 0, (options.offset || 0) + (options.count || Infinity));
    return members.map(([member]) => member);
  }

  async eval(script, keys, args = []) {
    if (keys.length === 3) {
      if (this.values.has(keys[0])) return 0;
      this.values.set(keys[0], "queued");
      this.values.set(keys[1], args[1]);
      await this.zadd(keys[2], {
        score: Number(args[2]),
        member: args[3],
      });
      return 1;
    }
    if (script.includes("redis.call('GET'")) {
      if (this.values.get(keys[0]) !== args[0]) return 0;
      return this.del(keys[0]);
    }
    const [key] = keys;
    const count = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, count);
    return count;
  }
}

async function createTestServer(options = {}) {
  const app = express();
  const trustProxyHops = options.trustProxyHops ?? 1;
  app.set("trust proxy", trustProxyHops);
  app.use(express.json({ limit: "12kb" }));
  const redis = options.redis || new MemoryRedis();
  app.use(
    "/api/track-visit",
    createVisitorRouter({
      redis,
      sendTelegram: options.sendTelegram || (async () => "message-id"),
      geoLookup: options.geoLookup,
      trustProxyHops,
      env: {
        NODE_ENV: "production",
        VISITOR_TRACKING_ENABLED: "true",
        CONTACT_ALLOWED_ORIGIN: "http://portfolio.example",
        ...options.env,
      },
      logger: options.logger || { info() {}, warn() {}, error() {} },
    }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    redis,
    sendTelegram: options.sendTelegram || (async () => "message-id"),
    server,
    url: `http://127.0.0.1:${server.address().port}/api/track-visit`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function hashSessionId(sessionId) {
  return createHash("sha256").update(sessionId).digest("hex");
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
  if (options.withoutForwardedFor) delete headers["X-Forwarded-For"];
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
  const logs = [];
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
    logger: {
      info(message) {
        logs.push(message);
      },
      warn(message) {
        logs.push(message);
      },
      error(message) {
        logs.push(message);
      },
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
      referrer: "https://search.example/results?query=private",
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
  assert.equal((await first.json()).notification, "QUEUED");
  assert.equal(notifications, 0);
  const processed = await processVisitorNotification(
    hashSessionId(sessionId),
    {
      redis: server.redis,
      sendTelegram: server.sendTelegram,
      logger: {
        info(message) {
          logs.push(message);
        },
        warn(message) {
          logs.push(message);
        },
        error(message) {
          logs.push(message);
        },
      },
    },
  );
  assert.equal(processed.status, "sent");
  assert.equal(notifications, 1);
  const successLogs = logs.map((entry) => JSON.parse(entry));
  assert.equal(
    successLogs.filter(
      (entry) => entry.event === "visitor_notification_sent",
    ).length,
    1,
  );
  assert.deepEqual(visitor.location, {
    country: "Cambodia",
    countryCode: "KH",
    city: "Phnom Penh",
    region: null,
    source: "GeoIP",
  });
  assert.equal(visitor.page, "Home");
  assert.equal(visitor.device, "Desktop");
  assert.equal(visitor.browser, "Chrome");
  assert.equal(visitor.referrerDomain, "search.example");
  assert.equal(visitor.visitedAt, new Date(visitor.visitedAt).toISOString());
  assert.equal(JSON.stringify(visitor).includes("8.8.8.8"), false);
  assert.ok(
    [...server.redis.sets.values()].some(
      (pages) => pages.has("home") && pages.has("projects"),
    ),
  );
  assert.equal(
    server.redis.sortedSets.get(visitorNotificationQueueKey)?.size || 0,
    0,
  );
});

test("concurrent notification processors send only one visitor alert", async (t) => {
  let release;
  const releaseDelivery = new Promise((resolve) => {
    release = resolve;
  });
  let deliveryStarted;
  const started = new Promise((resolve) => {
    deliveryStarted = resolve;
  });
  let sends = 0;
  const server = await createTestServer({
    async sendTelegram() {
      sends += 1;
      deliveryStarted();
      await releaseDelivery;
      return "message-id";
    },
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const sessionHash = hashSessionId(sessionId);
  const queued = await postVisit(server, {
    body: { sessionId, page: "home" },
  });
  assert.equal(queued.status, 201);

  const first = processVisitorNotification(sessionHash, {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
  });
  await started;
  const second = await processVisitorNotification(sessionHash, {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
  });
  assert.deepEqual(second, { status: "locked" });
  assert.equal(sends, 1);

  release();
  assert.deepEqual(await first, { status: "sent" });
  assert.equal(sends, 1);
});

test("retries explicit Telegram rate limits with backoff and stops after delivery", async (t) => {
  let sends = 0;
  const logs = [];
  const logger = {
    info(message) {
      logs.push(message);
    },
    warn(message) {
      logs.push(message);
    },
    error(message) {
      logs.push(message);
    },
  };
  const server = await createTestServer({
    async sendTelegram() {
      sends += 1;
      if (sends === 1) {
        throw Object.assign(new Error("rate limited"), {
          code: "telegram_rate_limited",
          retryable: true,
          httpStatus: 429,
          telegramErrorCode: 429,
        });
      }
    },
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const sessionHash = hashSessionId(sessionId);
  const response = await postVisit(server, {
    body: { sessionId, page: "home" },
  });
  assert.equal(response.status, 201);

  const failedAttempt = await processVisitorNotification(sessionHash, {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
    logger,
    now: () => 1_000,
  });
  assert.deepEqual(failedAttempt, { status: "retrying", attempts: 1 });
  assert.equal(sends, 1);
  assert.equal(
    server.redis.sortedSets.get(visitorNotificationQueueKey).get(sessionHash),
    31_000,
  );
  const retryLog = JSON.parse(logs[0]);
  assert.equal(retryLog.event, "visitor_notification_retry_scheduled");
  assert.equal(retryLog.httpStatus, 429);
  assert.equal(retryLog.telegramErrorCode, 429);

  const retry = await processVisitorNotification(sessionHash, {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
    logger,
  });
  assert.deepEqual(retry, { status: "sent" });
  assert.equal(sends, 2);
  assert.equal(server.redis.values.get(`portfolio:visitor:notified:${sessionHash}`), "sent");
  assert.equal(server.redis.sortedSets.get(visitorNotificationQueueKey).has(sessionHash), false);
});

test("does not resend an ambiguously failed Telegram notification", async (t) => {
  let sends = 0;
  const logs = [];
  const logger = {
    info() {},
    warn(message) {
      logs.push(message);
    },
    error(message) {
      logs.push(message);
    },
  };
  const server = await createTestServer({
    async sendTelegram() {
      sends += 1;
      throw Object.assign(new Error("network outcome unknown"), {
        code: "telegram_delivery_ambiguous",
        networkCode: "ECONNRESET",
      });
    },
    logger,
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const sessionHash = hashSessionId(sessionId);
  assert.equal(
    (await postVisit(server, { body: { sessionId, page: "home" } })).status,
    201,
  );

  assert.deepEqual(
    await processVisitorNotification(sessionHash, {
      redis: server.redis,
      sendTelegram: server.sendTelegram,
      logger,
    }),
    { status: "failed", attempts: 1 },
  );
  assert.deepEqual(
    await processVisitorNotification(sessionHash, {
      redis: server.redis,
      sendTelegram: server.sendTelegram,
      logger,
    }),
    { status: "failed" },
  );
  assert.equal(sends, 1);
  assert.equal(logs.join("\n").includes(sessionId), false);
  const failureLog = JSON.parse(logs[0]);
  assert.equal(failureLog.event, "visitor_notification_failed");
  assert.equal(failureLog.errorCode, "telegram_delivery_ambiguous");
  assert.equal(failureLog.networkCode, "ECONNRESET");
  assert.equal(failureLog.sessionHash, sessionHash);
  assert.equal(logs.join("\n").includes("network outcome unknown"), false);
});

test("keeps a delivered alert queued if its sent marker cannot be persisted", async (t) => {
  const redis = new MemoryRedis();
  let sends = 0;
  let failSentMarkerWrite = true;
  const originalSet = redis.set.bind(redis);
  redis.set = async (key, value, options) => {
    if (
      key.startsWith("portfolio:visitor:notified:") &&
      value === "sent" &&
      failSentMarkerWrite
    ) {
      failSentMarkerWrite = false;
      throw new Error("Redis write failed");
    }
    return originalSet(key, value, options);
  };
  const server = await createTestServer({
    redis,
    async sendTelegram() {
      sends += 1;
    },
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const sessionHash = hashSessionId(sessionId);
  assert.equal(
    (await postVisit(server, { body: { sessionId, page: "home" } })).status,
    201,
  );
  await assert.rejects(
    processVisitorNotification(sessionHash, {
      redis,
      sendTelegram: server.sendTelegram,
    }),
    /Redis write failed/,
  );
  assert.equal(redis.values.get(`portfolio:visitor:notified:${sessionHash}`), "queued");
  assert.ok(redis.values.has(`portfolio:visitor:notification:${sessionHash}`));
  assert.equal(sends, 1);

  assert.deepEqual(
    await processVisitorNotification(sessionHash, {
      redis,
      sendTelegram: server.sendTelegram,
    }),
    { status: "sent" },
  );
  assert.equal(sends, 2);
});

test("missing and failed geolocation do not prevent visitor notification", async (t) => {
  const cases = [
    { geoLookup: () => null, status: "country_not_found" },
    {
      geoLookup: () => {
        throw new Error("lookup failed");
      },
      status: "database_unavailable",
    },
  ];
  for (const testCase of cases) {
    let notified = false;
    const logs = [];
    const server = await createTestServer({
      geoLookup: testCase.geoLookup,
      async sendTelegram(visitor) {
        notified = true;
        assert.equal(visitor.location, null);
        assert.equal(visitor.diagnostics.geoLookupStatus, testCase.status);
      },
      logger: {
        info(message) {
          logs.push(message);
        },
        warn() {},
        error() {},
      },
    });
    t.after(server.close);

    const sessionId = randomUUID();
    const response = await postVisit(server, {
      body: { sessionId, page: "home" },
    });
    assert.equal(response.status, 201);
    assert.equal(notified, false);
    await processVisitorNotification(hashSessionId(sessionId), {
      redis: server.redis,
      sendTelegram: server.sendTelegram,
    });
    assert.equal(notified, true);
    assert.ok(logs.some((message) => message.includes(testCase.status)));
    assert.equal(logs.join("\n").includes("8.8.8.8"), false);
  }
});

test("requires consent and excludes disabled, development and localhost visits", async (t) => {
  let notifications = 0;
  const cases = [
    { env: { NODE_ENV: "development", VISITOR_TRACKING_ENABLED: "true" } },
    { env: { NODE_ENV: "production", VISITOR_TRACKING_ENABLED: "false" } },
    { withoutConsentCookie: true },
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
      withoutConsentCookie: testCase.withoutConsentCookie,
    });
    assert.equal(response.status, 204);
  }
  assert.equal(notifications, 0);
});

test("does not track a production visit without explicit consent", async (t) => {
  let notifications = 0;
  const server = await createTestServer({
    async sendTelegram() {
      notifications += 1;
    },
  });
  t.after(server.close);

  const response = await postVisit(server, { withoutConsentCookie: true });
  assert.equal(response.status, 204);
  assert.equal(notifications, 0);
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
    const sessionId = randomUUID();
    const server = await createTestServer({
      async sendTelegram(details) {
        visitor = details;
      },
    });
    t.after(server.close);
    const response = await postVisit(server, {
      body: { sessionId, page: "home" },
      headers: { "User-Agent": testCase.userAgent },
    });
    assert.equal(response.status, 201);
    await processVisitorNotification(hashSessionId(sessionId), {
      redis: server.redis,
      sendTelegram: server.sendTelegram,
    });
    assert.equal(visitor.device, testCase.device);
    assert.equal(visitor.browser, testCase.browser);
  }
});

test("records sanitized forwarded-chain diagnostics without returning them publicly", async (t) => {
  let visitor;
  const logs = [];
  const server = await createTestServer({
    geoLookup() {
      assert.fail("private address must not be sent to GeoIP");
    },
    async sendTelegram(details) {
      visitor = details;
    },
    logger: {
      info(message) {
        logs.push(message);
      },
      warn(message) {
        logs.push(message);
      },
      error() {},
    },
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const response = await postVisit(server, {
    body: { sessionId, page: "home" },
    headers: { "X-Forwarded-For": "8.8.8.8, 10.1.1.2" },
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  await processVisitorNotification(hashSessionId(sessionId), {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
  });
  assert.equal(visitor.location, null);
  assert.equal(visitor.diagnostics.clientIpClass, "private");
  assert.equal(visitor.diagnostics.socketIpClass, "private");
  assert.deepEqual(visitor.diagnostics.forwardedChainClasses, [
    "public",
    "private",
  ]);
  assert.equal(body.clientIpClass, undefined);
  assert.equal(body.socketIpClass, undefined);
  assert.equal(body.forwardedChainValid, undefined);
  assert.equal(body.geoLookupStatus, undefined);
  assert.equal(logs.join("\n").includes("8.8.8.8"), false);
  assert.equal(logs.join("\n").includes("10.1.1.2"), false);
});

test("Express selects the address by distance from the socket, not publicness", async (t) => {
  const cases = [
    { trustProxyHops: 1, selectedIp: null, selectedClass: "private" },
    { trustProxyHops: 2, selectedIp: "1.1.1.1", selectedClass: "public" },
    { trustProxyHops: 3, selectedIp: "8.8.8.8", selectedClass: "public" },
  ];

  for (const testCase of cases) {
    let visitor;
    let geoLookupIp;
    const logs = [];
    const server = await createTestServer({
      trustProxyHops: testCase.trustProxyHops,
      geoLookup(ip) {
        geoLookupIp = ip;
        return { country: "US", city: null };
      },
      async sendTelegram(details) {
        visitor = details;
      },
      logger: {
        info(message) {
          logs.push(message);
        },
        warn(message) {
          logs.push(message);
        },
        error(message) {
          logs.push(message);
        },
      },
    });
    t.after(server.close);

    const sessionId = randomUUID();
    const response = await postVisit(server, {
      body: { sessionId, page: "home" },
      headers: {
        "X-Forwarded-For": "8.8.8.8, 1.1.1.1, 10.1.1.2",
      },
    });
    assert.equal(response.status, 201);
    await processVisitorNotification(hashSessionId(sessionId), {
      redis: server.redis,
      sendTelegram: server.sendTelegram,
    });

    assert.equal(visitor.diagnostics.trustProxyHops, testCase.trustProxyHops);
    assert.equal(visitor.diagnostics.clientIpClass, testCase.selectedClass);
    assert.equal(visitor.diagnostics.socketIpClass, "private");
    assert.deepEqual(visitor.diagnostics.forwardedChainClasses, [
      "public",
      "public",
      "private",
    ]);
    assert.equal(geoLookupIp ?? null, testCase.selectedIp);
    assert.equal(logs.join("\n").includes("8.8.8.8"), false);
    assert.equal(logs.join("\n").includes("1.1.1.1"), false);
    assert.equal(logs.join("\n").includes("10.1.1.2"), false);
  }
});

test("a fixed two-hop path rejects a leftmost spoof but three hops would trust it", async (t) => {
  const selectedAddresses = [];

  for (const trustProxyHops of [2, 3]) {
    const server = await createTestServer({
      trustProxyHops,
      geoLookup(ip) {
        selectedAddresses.push({ trustProxyHops, ip });
        return { country: "US", city: null };
      },
    });
    t.after(server.close);

    const response = await postVisit(server, {
      body: { sessionId: randomUUID(), page: "home" },
      headers: {
        "X-Forwarded-For": "1.1.1.1, 8.8.8.8, 10.1.1.2",
      },
    });
    assert.equal(response.status, 201);
  }

  assert.deepEqual(selectedAddresses, [
    { trustProxyHops: 2, ip: "8.8.8.8" },
    { trustProxyHops: 3, ip: "1.1.1.1" },
  ]);
});

test("different ingress path lengths require different fixed hop counts", async (t) => {
  const cases = [
    {
      trustProxyHops: 2,
      chain: "1.1.1.1, 8.8.8.8, 10.1.1.2",
      selectedIp: "8.8.8.8",
    },
    {
      trustProxyHops: 2,
      chain: "1.1.1.1, 8.8.8.8, 10.1.1.3, 10.1.1.2",
      selectedIp: null,
    },
    {
      trustProxyHops: 3,
      chain: "1.1.1.1, 8.8.8.8, 10.1.1.3, 10.1.1.2",
      selectedIp: "8.8.8.8",
    },
  ];

  for (const testCase of cases) {
    let geoLookupIp;
    const server = await createTestServer({
      trustProxyHops: testCase.trustProxyHops,
      geoLookup(ip) {
        geoLookupIp = ip;
        return { country: "US", city: null };
      },
    });
    t.after(server.close);

    const response = await postVisit(server, {
      body: { sessionId: randomUUID(), page: "home" },
      headers: { "X-Forwarded-For": testCase.chain },
    });
    assert.equal(response.status, 201);
    assert.equal(geoLookupIp ?? null, testCase.selectedIp);
  }
});

test("missing X-Forwarded-For falls back to the socket and does not GeoIP-lookup it", async (t) => {
  const server = await createTestServer({
    trustProxyHops: 2,
    geoLookup() {
      assert.fail("socket/private address must not be sent to GeoIP");
    },
  });
  t.after(server.close);

  const response = await postVisit(server, { withoutForwardedFor: true });
  assert.equal(response.status, 204);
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

test("GeoIP database is present and the reader initializes", () => {
  assert.equal(geoDatabaseDiagnostics.geoDatabasePathConfigured, true);
  assert.equal(geoDatabaseDiagnostics.geoDatabaseAvailable, true);
  assert.equal(geoDatabaseDiagnostics.geoReaderInitialized, true);
});

test("reports a missing GeoIP database without treating it as not found", () => {
  const status = getGeoDatabaseDiagnostics({
    dataDirectory: "C:\\missing-geoip-data",
    fileExists: () => false,
    fileStat: () => ({ size: 0 }),
    lookup: () => {
      throw new Error("reader not initialized");
    },
  });
  assert.deepEqual(status, {
    geoDatabaseAvailable: false,
    geoDatabasePathConfigured: true,
    geoReaderInitialized: false,
  });
  assert.equal(
    lookupApproximateLocation("8.8.8.8", () => null, status).geoLookupStatus,
    "database_unavailable",
  );
});

test("normalizes IPv4, IPv6 and IPv4-mapped IPv6 before classifying", () => {
  assert.deepEqual(normalizeClientIp("8.8.8.8"), {
    address: "8.8.8.8",
    clientIpClass: "public",
  });
  assert.deepEqual(normalizeClientIp("2001:4860:4860::8888"), {
    address: "2001:4860:4860::8888",
    clientIpClass: "public",
  });
  assert.deepEqual(normalizeClientIp("::ffff:8.8.8.8"), {
    address: "8.8.8.8",
    clientIpClass: "public",
  });
  assert.deepEqual(normalizeClientIp("::ffff:192.168.1.4"), {
    address: "192.168.1.4",
    clientIpClass: "private",
  });
  assert.deepEqual(normalizeClientIp("8.8.8.8:443"), {
    address: "8.8.8.8",
    clientIpClass: "public",
  });
  assert.deepEqual(normalizeClientIp("[2001:4860:4860::8888]:443"), {
    address: "2001:4860:4860::8888",
    clientIpClass: "public",
  });
  assert.equal(normalizeClientIp("not-an-ip").clientIpClass, "invalid");
  assert.equal(normalizeClientIp("").clientIpClass, "missing");
  for (const ip of [
    "10.0.0.1",
    "127.0.0.1",
    "169.254.1.1",
    "100.64.0.1",
    "192.0.2.1",
    "224.0.0.1",
    "fc00::1",
    "fe80::1",
    "2001:db8::1",
  ]) {
    assert.equal(normalizeClientIp(ip).clientIpClass, "private", ip);
  }
});

test("uses trusted Express client IP or socket IP when forwarding is absent", () => {
  assert.deepEqual(
    getClientIpFromRequest({
      ips: ["207.97.227.239"],
      ip: "207.97.227.239",
      socket: { remoteAddress: "10.0.0.1" },
    }),
    {
      address: "207.97.227.239",
      clientIpClass: "public",
      clientIpSource: "x-forwarded-for",
      forwardedChainLength: 0,
      forwardedChainClasses: [],
      forwardedChainValid: true,
    },
  );
  assert.deepEqual(
    getClientIpFromRequest({
      ips: [],
      ip: "",
      socket: { remoteAddress: "::ffff:10.0.0.1" },
    }),
    {
      address: "10.0.0.1",
      clientIpClass: "private",
      clientIpSource: "socket",
      forwardedChainLength: 0,
      forwardedChainClasses: [],
      forwardedChainValid: true,
    },
  );
});

test("reports only address classes for a forwarded chain", () => {
  const result = getClientIpFromRequest({
    ip: "10.0.0.2",
    ips: ["10.0.0.2"],
    headers: { "x-forwarded-for": "8.8.8.8, 10.0.0.2" },
  });
  assert.deepEqual(result, {
    address: "10.0.0.2",
    clientIpClass: "private",
    clientIpSource: "x-forwarded-for",
    forwardedChainLength: 2,
    forwardedChainClasses: ["public", "private"],
    forwardedChainValid: true,
  });
  assert.deepEqual(result.forwardedChainClasses, ["public", "private"]);
});

test("rejects malformed or oversized X-Forwarded-For chains", () => {
  const chains = [
    "8.8.8.8, not-an-ip",
    "8.8.8.8,,10.0.0.1",
    Array(9).fill("8.8.8.8").join(", "),
  ];

  for (const chain of chains) {
    const result = getClientIpFromRequest({
      ip: "8.8.8.8",
      ips: ["8.8.8.8"],
      socket: { remoteAddress: "10.0.0.1" },
      headers: { "x-forwarded-for": chain },
    });
    assert.equal(result.address, null);
    assert.equal(result.clientIpClass, "invalid");
    assert.equal(result.forwardedChainValid, false);
  }
});

test("validates the explicit trusted proxy hop count", () => {
  assert.equal(parseTrustProxyHops(undefined, 0), 0);
  assert.equal(parseTrustProxyHops("1"), 1);
  assert.equal(parseTrustProxyHops("2"), 2);
  for (const invalid of ["-1", "1.5", "true", "9", "1,2"]) {
    assert.throws(() => parseTrustProxyHops(invalid), /TRUST_PROXY_HOPS/);
  }
});

test("supports explicitly configured proxy headers only when Express sees a proxy chain", () => {
  for (const headerName of ["x-real-ip", "cf-connecting-ip"]) {
    const result = getClientIpFromRequest(
      {
        ip: "10.0.0.2",
        ips: ["10.0.0.2"],
        headers: { [headerName]: "8.8.8.8" },
      },
      { clientIpHeader: headerName, trustProxyHops: 1 },
    );
    assert.equal(result.address, "8.8.8.8");
    assert.equal(result.clientIpSource, headerName);
  }

  const forwarded = getClientIpFromRequest(
    {
      ip: "10.0.0.2",
      ips: ["10.0.0.2"],
      headers: {
        forwarded: 'for=8.8.8.8;proto=https, for="[2001:4860:4860::8888]"',
      },
    },
    { clientIpHeader: "forwarded", trustProxyHops: 2 },
  );
  assert.equal(forwarded.address, "8.8.8.8");
  assert.equal(forwarded.clientIpSource, "forwarded");

  const noTrustedChain = getClientIpFromRequest(
    {
      ip: "",
      ips: [],
      socket: { remoteAddress: "10.0.0.2" },
      headers: { "cf-connecting-ip": "8.8.8.8" },
    },
    { clientIpHeader: "cf-connecting-ip", trustProxyHops: 1 },
  );
  assert.equal(noTrustedChain.address, "10.0.0.2");
  assert.equal(noTrustedChain.clientIpSource, "socket");
});

test("validates optional client IP header configuration", () => {
  assert.equal(parseClientIpHeader(undefined), "express");
  for (const header of [
    "express",
    "X-Real-IP",
    "CF-Connecting-IP",
    "Forwarded",
  ]) {
    assert.equal(typeof parseClientIpHeader(header), "string");
  }
  assert.throws(() => parseClientIpHeader(123), /CLIENT_IP_HEADER/);
  assert.throws(() => parseClientIpHeader("x-forwarded-host"), /CLIENT_IP_HEADER/);
});

test("returns meaningful location statuses and preserves country without city", () => {
  assert.equal(
    lookupApproximateLocation("10.0.0.1").geoLookupStatus,
    "private_ip",
  );
  assert.equal(lookupApproximateLocation("").geoLookupStatus, "missing_ip");
  assert.equal(
    lookupApproximateLocation("not-an-ip").geoLookupStatus,
    "invalid_ip",
  );

  const result = lookupApproximateLocation(
    "8.8.8.8",
    () => ({ country: "KH", city: null }),
  );
  assert.equal(result.geoLookupStatus, "city_not_found");
  assert.deepEqual(result.location, {
    country: "Cambodia",
    countryCode: "KH",
    city: null,
    region: null,
    source: "GeoIP",
  });

  const blankCity = lookupApproximateLocation(
    "8.8.8.8",
    () => ({ country: "KH", city: "   " }),
  );
  assert.equal(blankCity.geoLookupStatus, "city_not_found");
  assert.equal(blankCity.location.country, "Cambodia");
  assert.equal(blankCity.location.city, null);
});

test("looks up real country and city data from the bundled GeoIP database", async (t) => {
  let visitor;
  const logs = [];
  const server = await createTestServer({
    async sendTelegram(details) {
      visitor = details;
    },
    logger: {
      info(message) {
        logs.push(message);
      },
      warn() {},
      error() {},
    },
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const response = await postVisit(server, {
    body: {
      sessionId,
      page: "home",
      referrer: "https://search.example/results?query=private",
    },
    headers: { "X-Forwarded-For": "207.97.227.239" },
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  await processVisitorNotification(hashSessionId(sessionId), {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
  });
  assert.equal(visitor.location.country, "United States");
  assert.equal(visitor.location.countryCode, "US");
  assert.equal(visitor.location.city, "San Antonio");
  assert.equal(visitor.location.source, "GeoIP");
  assert.ok(
    visitor.location.region === null ||
      typeof visitor.location.region === "string",
  );
  assert.equal(visitor.referrerDomain, "search.example");
  assert.equal(body.clientIpSource, undefined);
  assert.equal(body.clientIpClass, undefined);
  assert.equal(body.geoLookupStatus, undefined);
  assert.equal(JSON.stringify(visitor).includes("207.97.227.239"), false);
  assert.equal(JSON.stringify(body).includes("207.97.227.239"), false);
  assert.equal(logs.join("\n").includes("207.97.227.239"), false);
});

test("uses country when the local database has no city record", () => {
  const result = lookupApproximateLocation("8.8.8.8");
  assert.equal(result.geoLookupStatus, "city_not_found");
  assert.equal(result.location.country, "United States");
  assert.equal(result.location.city, null);
});

test("does not look up private or invalid IP addresses", () => {
  let lookupCalls = 0;
  const lookup = () => {
    lookupCalls += 1;
    return { country: "US", city: "San Antonio" };
  };
  assert.deepEqual(lookupApproximateLocation("10.0.0.1", lookup), {
    location: null,
    geoLookupStatus: "private_ip",
  });
  assert.deepEqual(lookupApproximateLocation("not-an-ip", lookup), {
    location: null,
    geoLookupStatus: "invalid_ip",
  });
  assert.equal(lookupCalls, 0);
});

test("ignores the API request referrer when it points back to the portfolio", async (t) => {
  let visitor;
  const server = await createTestServer({
    async sendTelegram(details) {
      visitor = details;
    },
  });
  t.after(server.close);

  const sessionId = randomUUID();
  const response = await postVisit(server, {
    body: {
      sessionId,
      page: "about",
      referrer: "https://portfolio.example/projects",
    },
  });
  assert.equal(response.status, 201);
  await processVisitorNotification(hashSessionId(sessionId), {
    redis: server.redis,
    sendTelegram: server.sendTelegram,
  });
  assert.equal(visitor.referrerDomain, "Unavailable");
});

test("approximate location returns only country and city, never coordinates", () => {
  assert.deepEqual(
    lookupApproximateLocation("8.8.8.8", () => ({
      country: "KH",
      city: " Phnom Penh ",
      ll: [11.56, 104.92],
    })),
    {
      location: {
        country: "Cambodia",
        countryCode: "KH",
        city: "Phnom Penh",
        region: null,
        source: "GeoIP",
      },
      geoLookupStatus: "success",
    },
  );
  assert.deepEqual(lookupApproximateLocation("127.0.0.1", () => {
    throw new Error("loopback should not be looked up");
  }), {
    location: null,
    geoLookupStatus: "private_ip",
  });
});
