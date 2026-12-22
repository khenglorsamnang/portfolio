import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Download, Globe2, Menu, X } from "lucide-react";
import { navIds } from "../data/content";

export default function Header({ t, language, setLanguage, goTo }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState("home");

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  useEffect(() => {
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: "-45% 0px -50% 0px" },
    );
    navIds.forEach((id) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const esc = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      document.body.style.overflow = "";
    };
  }, [open]);

  const go = (id) => {
    setOpen(false);
    setTimeout(() => goTo(id), open ? 350 : 0);
  };

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-50 transition-all duration-500 ${scrolled ? "border-b border-emerald-400/15 bg-ink/75 py-3 backdrop-blur-xl" : "py-5"}`}
      >
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-6 px-5 lg:px-10">
          <button
            onClick={() => go("home")}
            className="flex items-center gap-3"
            aria-label="KHENG LORSAMNANG — home"
          >
            <span className="font-display text-[28px] leading-none text-emerald-300">
              KL
            </span>
            <span className="caps hidden font-sans text-[10px] text-cream/60 sm:block">
              Kheng Lorsamnang
            </span>
          </button>
          <nav
            className="hidden items-center gap-9 lg:flex"
            aria-label="Primary"
          >
            {t.nav.map((label, i) => (
              <button
                key={navIds[i]}
                onClick={() => go(navIds[i])}
                data-cursor
                className={`caps relative py-1 font-sans text-[11px] transition-colors ${active === navIds[i] ? "text-cream" : "text-cream/55 hover:text-cream"}`}
              >
                {label}
                {active === navIds[i] && (
                  <motion.span
                    layoutId="navdot"
                    className="absolute -bottom-1 left-0 right-0 mx-auto h-px bg-emerald-400"
                  />
                )}
              </button>
            ))}
          </nav>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setLanguage(language === "en" ? "km" : "en")}
              aria-label={t.switchTo}
              className="flex items-center gap-2 rounded-full border border-emerald-400/40 px-4 py-2.5 font-sans text-[11px] font-medium tracking-[.15em] text-cream transition hover:border-emerald-300 hover:bg-emerald-950/40"
            >
              <Globe2 size={14} /> {language === "en" ? "EN" : "KH"}
            </button>
            <a
              href="/resume.pdf"
              download
              className="hidden items-center gap-2 rounded-full border border-emerald-400/60 px-5 py-2.5 font-sans text-[11px] text-cream transition hover:bg-emerald-400 hover:text-ink sm:flex"
            >
              <Download size={14} /> {t.resume}
            </a>
            <button
              className="grid h-11 w-11 place-items-center rounded-full border border-emerald-400/40 text-cream lg:hidden"
              onClick={() => setOpen(true)}
              aria-label={t.menu}
              aria-expanded={open}
            >
              <Menu size={18} />
            </button>
          </div>
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-[60] flex flex-col bg-ink/95 px-6 py-6 backdrop-blur-2xl lg:hidden"
            initial={{ clipPath: "circle(0% at 92% 4%)" }}
            animate={{ clipPath: "circle(150% at 92% 4%)" }}
            exit={{ clipPath: "circle(0% at 92% 4%)" }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
            role="dialog"
            aria-modal="true"
            aria-label={t.menu}
          >
            <div className="flex items-center justify-between">
              <span className="font-display text-[28px] text-emerald-300">
                KL
              </span>
              <button
                onClick={() => setOpen(false)}
                className="grid h-11 w-11 place-items-center rounded-full border border-emerald-400/40 text-cream"
                aria-label={t.close}
              >
                <X size={18} />
              </button>
            </div>
            <nav
              className="mt-10 flex flex-1 flex-col justify-center gap-2"
              aria-label="Mobile"
            >
              {t.nav.map((label, i) => (
                <motion.button
                  key={navIds[i]}
                  onClick={() => go(navIds[i])}
                  initial={{ opacity: 0, x: -24 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2 + i * 0.05 }}
                  className="flex items-baseline gap-4 border-b border-white/10 py-3 text-left"
                >
                  <span className="font-sans text-[11px] text-emerald-300">
                    0{i + 1}
                  </span>
                  <span className="font-display text-[clamp(28px,8vw,44px)] leading-tight text-cream">
                    {label}
                  </span>
                </motion.button>
              ))}
            </nav>
            <a
              href="/resume.pdf"
              download
              className="inline-flex w-fit items-center gap-2 rounded-full border border-emerald-400/50 px-5 py-3 font-sans text-[11px] text-cream transition hover:bg-emerald-400 hover:text-ink"
            >
              <Download size={14} /> {t.resume}
            </a>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
