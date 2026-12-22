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
        body: JSON.stringify({ sessionId: currentSessionId, page }),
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

export function PrivacyNotice({
  open,
  consent,
  onConsentChange,
  onClose,
  t,
}) {
  if (!open) return null;

  return (
    <aside
      className="fixed inset-x-4 bottom-4 z-[70] mx-auto max-h-[calc(100svh-2rem)] max-w-[620px] overflow-y-auto rounded-2xl border border-emerald-400/30 bg-[#04120f]/95 p-5 text-soft shadow-[0_20px_70px_rgba(0,0,0,.55)] backdrop-blur-xl sm:inset-x-6 sm:p-6"
      role="dialog"
      aria-modal="false"
      aria-labelledby="privacy-title"
    >
      <h2 id="privacy-title" className="font-display text-lg text-emerald-300">
        {t.privacyTitle}
      </h2>
      <p className="mt-2 font-sans text-[12px] leading-relaxed text-cream/75 sm:text-[13px]">
        {t.privacyNotice}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {consent !== null && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-full px-4 py-2 font-sans text-[12px] text-cream/70 transition hover:text-cream"
          >
            {t.close}
          </button>
        )}
        <button
          type="button"
          onClick={() => onConsentChange(false)}
          className="rounded-full border border-emerald-400/35 px-4 py-2 font-sans text-[12px] text-cream transition hover:border-emerald-300"
        >
          {t.privacyDecline}
        </button>
        <button
          type="button"
          onClick={() => onConsentChange(true)}
          className="rounded-full bg-emerald-400 px-4 py-2 font-sans text-[12px] font-semibold text-ink transition hover:bg-emerald-300"
        >
          {t.privacyAccept}
        </button>
      </div>
    </aside>
  );
}
