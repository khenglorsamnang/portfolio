import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import test from "node:test";
import {
  createVisitorRouter,
  lookupApproximateLocation,
} from "./visitor-service.js";
import {
  getClientIpFromRequest,
  getGeoDatabaseDiagnostics,
  geoDatabaseDiagnostics,
  normalizeClientIp,
} from "./visitor-location.js";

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
      geoLookup: options.geoLookup,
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
  const cases = [
    { geoLookup: () => null, status: "not_found" },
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

    const response = await postVisit(server);
    assert.equal(response.status, 201);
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
    },
  );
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

  const response = await postVisit(server, {
    body: {
      sessionId: randomUUID(),
      page: "home",
      referrer: "https://search.example/results?query=private",
    },
    headers: { "X-Forwarded-For": "207.97.227.239" },
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.deepEqual(visitor.location, {
    country: "United States",
    city: "San Antonio",
  });
  assert.equal(visitor.referrerDomain, "search.example");
  assert.equal(body.clientIpSource, "x-forwarded-for");
  assert.equal(body.clientIpClass, "public");
  assert.equal(body.geoLookupStatus, "success");
  assert.equal(JSON.stringify(visitor).includes("207.97.227.239"), false);
  assert.equal(JSON.stringify(body).includes("207.97.227.239"), false);
  assert.equal(logs.join("\n").includes("207.97.227.239"), false);
});

test("uses country when the local database has no city record", () => {
  const result = lookupApproximateLocation("8.8.8.8");
  assert.equal(result.geoLookupStatus, "success");
  assert.deepEqual(result.location, {
    country: "United States",
    city: null,
  });
});

test("does not look up private or invalid IP addresses", () => {
  let lookupCalls = 0;
  const lookup = () => {
    lookupCalls += 1;
    return { country: "US", city: "San Antonio" };
  };
  assert.deepEqual(lookupApproximateLocation("10.0.0.1", lookup), {
    location: null,
    geoLookupStatus: "invalid_ip",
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

  const response = await postVisit(server, {
    body: {
      sessionId: randomUUID(),
      page: "about",
      referrer: "https://portfolio.example/projects",
    },
  });
  assert.equal(response.status, 201);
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
      location: { country: "Cambodia", city: "Phnom Penh" },
      geoLookupStatus: "success",
    },
  );
  assert.deepEqual(lookupApproximateLocation("127.0.0.1", () => {
    throw new Error("loopback should not be looked up");
  }), {
    location: null,
    geoLookupStatus: "invalid_ip",
  });
});
