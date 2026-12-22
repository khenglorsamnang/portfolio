import assert from "node:assert/strict";
import test from "node:test";
import { createNotificationWorker } from "./worker.js";
import { contactQueueKey } from "./contact-service.js";
import { visitorNotificationQueueKey } from "./visitor-service.js";

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("starts one in-process poller and processes contact and visitor jobs", async () => {
  const returned = new Set();
  const redis = {
    async zrange(key) {
      if (returned.has(key)) return [];
      returned.add(key);
      return key === contactQueueKey ? ["contact-id"] : ["visitor-hash"];
    },
  };
  const processed = deferred();
  const calls = [];
  const worker = createNotificationWorker({
    redis,
    sendEmail: async () => {},
    sendTelegram: async () => {},
    sendVisitorTelegram: async () => {},
    pollIntervalMs: 60_000,
    async processContact(id, options) {
      calls.push(["contact", id, options.sendEmail !== undefined]);
      if (calls.length === 2) processed.resolve();
    },
    async processVisitor(id, options) {
      calls.push(["visitor", id, options.sendTelegram !== undefined]);
      if (calls.length === 2) processed.resolve();
    },
  });

  assert.equal(createNotificationWorker({ redis }), worker);
  assert.equal(worker.start(), true);
  assert.equal(worker.start(), false);
  await processed.promise;
  await worker.stop();

  assert.deepEqual(calls, [
    ["contact", "contact-id", true],
    ["visitor", "visitor-hash", true],
  ]);
});

test("graceful stop waits for the active job and skips remaining jobs", async () => {
  const jobStarted = deferred();
  const releaseJob = deferred();
  const calls = [];
  const redis = {
    async zrange(key) {
      return key === contactQueueKey ? ["first", "second"] : [];
    },
  };
  const worker = createNotificationWorker({
    redis,
    sendEmail: async () => {},
    sendTelegram: async () => {},
    sendVisitorTelegram: async () => {},
    async processContact(id) {
      calls.push(id);
      jobStarted.resolve();
      await releaseJob.promise;
    },
  });

  worker.start();
  await jobStarted.promise;
  let stopped = false;
  const stopping = worker.stop().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);

  releaseJob.resolve();
  await stopping;
  assert.deepEqual(calls, ["first"]);
});

test("recovers from Redis polling errors and logs safe failure details", async () => {
  let calls = 0;
  const retryPoll = deferred();
  const logs = [];
  const redis = {
    async zrange() {
      calls += 1;
      if (calls <= 2) throw new Error("Redis request failed");
      if (calls >= 4) retryPoll.resolve();
      return [];
    },
  };
  const worker = createNotificationWorker({
    redis,
    sendEmail: async () => {},
    sendTelegram: async () => {},
    sendVisitorTelegram: async () => {},
    logger: {
      error(message) {
        logs.push(JSON.parse(message));
      },
    },
    pollIntervalMs: 1,
  });

  worker.start();
  await retryPoll.promise;
  await worker.stop();

  assert.ok(logs.some((entry) => entry.event === "notification_worker_poll_failed"));
  assert.ok(logs.every((entry) => !("error" in entry)));
});
