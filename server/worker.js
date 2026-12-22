import {
  contactQueueKey,
  processContactDelivery,
} from "./contact-service.js";
import {
  processVisitorNotification,
  visitorNotificationQueueKey,
} from "./visitor-service.js";

const workersByRedis = new WeakMap();
const DEFAULT_POLL_INTERVAL_MS = 5000;
const MAX_QUEUE_BATCH_SIZE = 10;

function safeWorkerErrorDetails(error) {
  const code =
    typeof error?.code === "string" &&
    /^[a-z0-9_.-]{1,60}$/i.test(error.code)
      ? error.code
      : "worker_job_error";
  const errorType =
    typeof error?.name === "string" && /^[a-z0-9_]{1,40}$/i.test(error.name)
      ? error.name
      : "Error";
  return { errorCode: code, errorType };
}

export function createNotificationWorker({
  redis,
  sendEmail,
  sendTelegram,
  sendVisitorTelegram,
  logger = console,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  processContact = processContactDelivery,
  processVisitor = processVisitorNotification,
  now = Date.now,
}) {
  if (!redis || typeof redis !== "object") {
    throw new TypeError("A Redis client is required for notification processing.");
  }
  const existing = workersByRedis.get(redis);
  if (existing) return existing;

  let started = false;
  let stopping = false;
  let loopPromise = null;
  let wakeWait = null;

  function waitForNextPoll() {
    return new Promise((resolve) => {
      let timer;
      const finish = () => {
        if (wakeWait !== finish) return;
        clearTimeout(timer);
        wakeWait = null;
        resolve();
      };
      timer = setTimeout(finish, pollIntervalMs);
      wakeWait = finish;
    });
  }

  async function processContactJobs(ids) {
    for (const id of ids) {
      if (stopping) break;
      try {
        await processContact(String(id), {
          redis,
          sendEmail,
          sendTelegram,
          logger,
        });
      } catch {
        logger.error(
          JSON.stringify({
            event: "contact_worker_job_failed",
            requestId: String(id),
            errorCode: "worker_job_error",
          }),
        );
      }
    }
  }

  async function processVisitorJobs(ids) {
    for (const id of ids) {
      if (stopping) break;
      try {
        await processVisitor(String(id), {
          redis,
          sendTelegram: sendVisitorTelegram,
          logger,
        });
      } catch (error) {
        logger.error(
          JSON.stringify({
            event: "visitor_worker_job_failed",
            sessionHash: String(id),
            ...safeWorkerErrorDetails(error),
          }),
        );
      }
    }
  }

  async function run() {
    while (!stopping) {
      try {
        const queues = await Promise.allSettled([
          redis.zrange(contactQueueKey, 0, now(), {
            byScore: true,
            offset: 0,
            count: MAX_QUEUE_BATCH_SIZE,
          }),
          redis.zrange(visitorNotificationQueueKey, 0, now(), {
            byScore: true,
            offset: 0,
            count: MAX_QUEUE_BATCH_SIZE,
          }),
        ]);
        const failedQueue = queues.find(
          (result) => result.status === "rejected",
        );
        if (failedQueue) throw failedQueue.reason;
        const contactDue = queues[0].value;
        const visitorDue = queues[1].value;
        if (stopping) break;

        await processContactJobs(contactDue);
        await processVisitorJobs(visitorDue);
        if (!stopping) {
          await waitForNextPoll();
        }
      } catch {
        logger.error(
          JSON.stringify({
            event: "notification_worker_poll_failed",
            errorCode: "queue_unavailable",
          }),
        );
        if (!stopping) await waitForNextPoll();
      }
    }
  }

  const worker = {
    start() {
      if (started || stopping) return false;
      started = true;
      loopPromise = run().finally(() => {
        loopPromise = null;
      });
      return true;
    },
    async stop() {
      stopping = true;
      wakeWait?.();
      await loopPromise;
    },
  };

  workersByRedis.set(redis, worker);
  return worker;
}
