import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, useReducedMotion } from "framer-motion";
import Lenis from "lenis";
import { translations } from "./data/content";
import { getLenis, setLenis } from "./lib/lenis";
import { Cursor, Loader } from "./components/ui";
import Header from "./components/Header";
import Hero from "./components/Hero";
import About from "./components/About";
import { Skills, Tools } from "./components/Skills";
import Projects from "./components/Projects";
import Process from "./components/Process";
import Journey from "./components/Journey";
import Contact from "./components/Contact";
import VisitorAnalytics from "./components/VisitorAnalytics";

const readLang = () => {
  try {
    const l = localStorage.getItem("kl-lang");
    if (l === "en" || l === "km") return l;
  } catch {
    /* storage unavailable */
  }
  return "en";
};

const enableAnalyticsOnEntry = () => {
  try {
    localStorage.setItem("kl-analytics-consent", "accepted");
  } catch {
    console.warn("Analytics preference could not be saved in local storage.");
  }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `kl-analytics-consent=accepted; Path=/; Max-Age=15552000; SameSite=Lax${secure}`;
  return true;
};

export default function App() {
  const reduce = useReducedMotion();
  const [language, setLanguage] = useState(readLang);
  const [analyticsConsent] = useState(enableAnalyticsOnEntry);
  const [loading, setLoading] = useState(
    () => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  const t = translations[language];

  useEffect(() => {
    document.documentElement.lang = language === "km" ? "km" : "en";
    document.documentElement.classList.toggle("km", language === "km");
    document.title = t.metaTitle;
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", t.metaDesc);
    try {
      localStorage.setItem("kl-lang", language);
    } catch {
      /* ignore */
    }
  }, [language, t]);

  useEffect(() => {
    if (reduce) return;
    const lenis = new Lenis({
      duration: 0.9,
      easing: (x) => Math.min(1, 1.001 - Math.pow(2, -10 * x)),
      smoothWheel: true,
      wheelMultiplier: 0.9,
    });
    setLenis(lenis);
    let raf;
    const tick = (time) => {
      lenis.raf(time);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
      setLenis(null);
    };
  }, [reduce]);

  const goTo = useCallback(
    (id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const top =
        id === "home"
          ? 0
          : el.getBoundingClientRect().top + window.scrollY - 70;
      const l = getLenis();
      if (l) l.scrollTo(top, { duration: 1.4 });
      else window.scrollTo({ top, behavior: reduce ? "auto" : "smooth" });
    },
    [reduce],
  );

  const done = useCallback(() => setLoading(false), []);
  return (
    <div className="developer-background relative min-h-screen overflow-x-clip bg-ink text-soft">
      <a
        href="#about"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-full focus:bg-cream focus:px-5 focus:py-3 focus:text-ink"
      >
        {t.skip}
      </a>
      <AnimatePresence>
        {loading && <Loader onDone={done} label="Portfolio 2026" />}
      </AnimatePresence>
      <Cursor />
      <Header t={t} language={language} setLanguage={setLanguage} goTo={goTo} />
      <main>
        <Hero t={t} goTo={goTo} ready={!loading} />
        <About t={t} />
        <Skills t={t} />
        <Projects t={t} language={language} />
        <Process t={t} />
        <Tools t={t} />
        <Journey t={t} goTo={goTo} />
        <Contact t={t} goTo={goTo} />
      </main>
      <VisitorAnalytics consent={analyticsConsent} />
    </div>
  );
}
