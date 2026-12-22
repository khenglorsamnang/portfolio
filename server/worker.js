import "dotenv/config";
import { Redis } from "@upstash/redis";
import { Resend } from "resend";
import {
  contactQueueKey,
  createNotificationSenders,
  processContactDelivery,
} from "./contact-service.js";
import {
  processVisitorNotification,
  visitorNotificationQueueKey,
} from "./visitor-service.js";

const env = process.env;
if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) {
  throw new Error("Upstash Redis environment variables are required by the worker.");
}

const redis = new Redis({
  url: env.UPSTASH_REDIS_REST_URL,
  token: env.UPSTASH_REDIS_REST_TOKEN,
});
const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;
const senders = createNotificationSenders({ env, resend });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let running = true;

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

process.on("SIGTERM", () => {
  running = false;
});
process.on("SIGINT", () => {
  running = false;
});

while (running) {
  try {
    const [contactDue, visitorDue] = await Promise.all([
      redis.zrange(contactQueueKey, 0, Date.now(), {
        byScore: true,
        offset: 0,
        count: 10,
      }),
      redis.zrange(visitorNotificationQueueKey, 0, Date.now(), {
        byScore: true,
        offset: 0,
        count: 10,
      }),
    ]);
    if (!contactDue.length && !visitorDue.length) {
      await sleep(5000);
      continue;
    }

    for (const id of contactDue) {
      if (!running) break;
      try {
        await processContactDelivery(String(id), {
          redis,
          sendEmail: senders.email,
          sendTelegram: senders.telegram,
        });
      } catch {
        console.error(
          JSON.stringify({
            event: "contact_worker_job_failed",
            requestId: String(id),
            errorCode: "worker_job_error",
          }),
        );
      }
    }
    for (const id of visitorDue) {
      if (!running) break;
      try {
        await processVisitorNotification(String(id), {
          redis,
          sendTelegram: senders.visitor,
        });
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "visitor_worker_job_failed",
            sessionHash: String(id),
            ...safeWorkerErrorDetails(error),
          }),
        );
      }
    }
  } catch {
    console.error(
      JSON.stringify({
        event: "notification_worker_poll_failed",
        errorCode: "queue_unavailable",
      }),
    );
    await sleep(5000);
  }
}
