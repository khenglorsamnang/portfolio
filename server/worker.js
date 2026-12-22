import "dotenv/config";
import { Redis } from "@upstash/redis";
import { Resend } from "resend";
import {
  contactQueueKey,
  createNotificationSenders,
  processContactDelivery,
} from "./contact-service.js";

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

process.on("SIGTERM", () => {
  running = false;
});
process.on("SIGINT", () => {
  running = false;
});

while (running) {
  try {
    const due = await redis.zrange(contactQueueKey, 0, Date.now(), {
      byScore: true,
      offset: 0,
      count: 10,
    });
    if (!due.length) {
      await sleep(5000);
      continue;
    }

    for (const id of due) {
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
  } catch {
    console.error(
      JSON.stringify({
        event: "contact_worker_poll_failed",
        errorCode: "queue_unavailable",
      }),
    );
    await sleep(5000);
  }
}
