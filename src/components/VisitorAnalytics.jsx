import { useEffect, useRef } from "react";

const SESSION_KEY = "kl-visitor-session";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const PAGE_IDS = ["home", "about", "skills", "projects", "contact"];
const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getSessionId() {
  try {
    const now = Date.now();
    const saved = localStorage.getItem(SESSION_KEY);
    let session;
    try {
      session = saved ? JSON.parse(saved) : null;
    } catch {
      session = null;
    }
    if (
      !session ||
      typeof session.id !== "string" ||
      !SESSION_ID_PATTERN.test(session.id) ||
      !Number.isFinite(session.lastActive) ||
      now - session.lastActive > SESSION_TIMEOUT_MS
    ) {
      session = { id: window.crypto.randomUUID(), lastActive: now };
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return session.id;
  } catch {
    return null;
  }
}

function touchSession(sessionId) {
  try {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ id: sessionId, lastActive: Date.now() }),
    );
  } catch {
    console.warn("Visitor session could not be refreshed.");
  }
}

export default function VisitorAnalytics({ consent }) {
  const seenPages = useRef(new Set());
  const activeSessionId = useRef(null);

  useEffect(() => {
    if (!consent || import.meta.env.DEV) return undefined;
    const sessionId = getSessionId();
    if (!sessionId) {
      console.warn("Visitor analytics unavailable: session storage is disabled.");
      return undefined;
    }
    activeSessionId.current = sessionId;
    let initialReferrer = "";
    try {
      if (document.referrer) initialReferrer = new URL(document.referrer).origin;
    } catch {
      initialReferrer = "";
    }

    const trackPage = (page) => {
      const currentSessionId = getSessionId();
      if (!currentSessionId) {
        console.warn("Visitor analytics unavailable: session storage is disabled.");
        return;
      }
      if (currentSessionId !== activeSessionId.current) {
        activeSessionId.current = currentSessionId;
        seenPages.current.clear();
      }
      if (seenPages.current.has(page)) return;
      seenPages.current.add(page);
      touchSession(currentSessionId);
      fetch("/api/track-visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: currentSessionId,
          page,
          referrer: initialReferrer,
        }),
      }).then(async (response) => {
        if (response.status === 204) return;
        if (!response.ok) {
          console.warn("Visitor analytics request was not accepted.");
          return;
        }
        try {
          const result = await response.json();
          if (result?.notification === "FAILED") {
            console.warn("Visitor notification could not be delivered.");
          }
        } catch {
          console.warn("Visitor analytics response was invalid.");
        }
      }).catch(() => {
        console.warn("Visitor analytics request failed.");
      });
    };

    const sections = PAGE_IDS.map((id) => document.getElementById(id)).filter(
      Boolean,
    );
    if (!("IntersectionObserver" in window)) {
      trackPage("home");
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) trackPage(entry.target.id);
        });
      },
      { rootMargin: "-30% 0px -55% 0px", threshold: 0 },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [consent]);

  return null;
}
