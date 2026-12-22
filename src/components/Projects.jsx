import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  Github,
  Globe2,
  Images,
  Mail,
  Pause,
  Play,
  X,
} from "lucide-react";
import { EMAIL, gallery, projects } from "../data/content";
import { getLenis } from "../lib/lenis";
import { CircuitTrace, Reveal, RevealText, SectionLabel, Spark } from "./ui";

function ExpertVisual({ t }) {
  const col = [
    [t.criteria, ["Budget", "Use", "Brand"]],
    [t.rules, ["IF · THEN", "IF · THEN"]],
    [t.match, ["✦"]],
  ];
  return (
    <div
      className="absolute inset-0 flex items-center justify-center gap-3 bg-[radial-gradient(circle_at_30%_20%,#063B2D,#020A09_70%)] p-5"
      role="img"
      aria-label={`${t.criteria} → ${t.rules} → ${t.match}`}
    >
      {col.map(([h, rows], i) => (
        <div key={h} className="flex flex-1 flex-col items-center gap-2">
          <span className="caps mb-1 font-sans text-[9px] text-gold">{h}</span>
          {rows.map((r, rowIndex) => (
            <span
              key={`${r}-${rowIndex}`}
              className={`w-full rounded-lg border px-2 py-2 text-center font-sans text-[11px] ${i === 2 ? "border-rose bg-rose/20 py-5 text-[22px] text-cream" : "border-white/15 bg-white/5 text-cream/80"}`}
            >
              {r}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function PortfolioVisual() {
  return (
    <div className="absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_68%_28%,#00DFA5_0%,#063B2D_38%,#061512_68%,#020A09_100%)]">
      <img
        src="/profile.webp"
        alt=""
        loading="lazy"
        className="absolute bottom-0 left-1/2 h-full w-auto max-w-[70%] -translate-x-1/2 object-contain object-bottom opacity-95"
      />
      <span className="absolute left-4 top-4 z-[1] max-w-[55%] font-display text-[clamp(18px,2vw,28px)] leading-none text-cream/90">
        PORTFOLIO
      </span>
      <CircuitTrace className="absolute right-3 bottom-3 h-24 text-gold/60" />
    </div>
  );
}

function Lightbox({ index, setIndex, t, km }) {
  const close = () => setIndex(null);
  const step = useCallback(
    (d) => setIndex((i) => (i + d + gallery.length) % gallery.length),
    [setIndex],
  );
  useEffect(() => {
    if (index === null) return;
    const key = (e) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", key);
    getLenis()?.stop();
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", key);
      getLenis()?.start();
      document.body.style.overflow = "";
    };
  }, [index, step]);
  const img = index !== null ? gallery[index] : null;
  return (
    <AnimatePresence>
      {img && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-ink/95 p-4 backdrop-blur-md"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={close}
          role="dialog"
          aria-modal="true"
          aria-label={img.alt}
        >
          <button
            autoFocus
            onClick={close}
            aria-label={t.closeShot}
            className="absolute right-5 top-5 grid h-12 w-12 place-items-center rounded-full border border-gold/40 text-cream"
          >
            <X size={20} />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              step(-1);
            }}
            aria-label={t.prev}
            className="absolute left-3 top-1/2 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full border border-gold/40 text-cream md:left-8"
          >
            <ChevronLeft />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              step(1);
            }}
            aria-label={t.next}
            className="absolute right-3 top-1/2 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full border border-gold/40 text-cream md:right-8"
          >
            <ChevronRight />
          </button>
          <motion.figure
            key={index}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.4 }}
            className="max-h-full max-w-[min(1200px,86vw)]"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={img.src}
              alt={km ? img.altKm : img.alt}
              className="max-h-[78vh] w-full rounded-xl border border-white/10 object-contain"
            />
            <figcaption className="caps mt-4 text-center font-sans text-[11px] text-gold">
              {km ? img.labelKm : img.label}
            </figcaption>
          </motion.figure>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function Projects({ t, language }) {
  const km = language === "km";
  const [shot, setShot] = useState(null);
  const [paused, setPaused] = useState(false);
  const loop = [...gallery, ...gallery];
  return (
    <section id="projects" className="relative py-24 lg:py-32">
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(180deg,transparent,rgba(6,21,18,.62)_30%,rgba(6,21,18,.62)_75%,transparent)]" />
      <div className="mx-auto max-w-[1400px] px-5 lg:px-10">
        <div className="mb-14 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div>
            <SectionLabel>{t.projectsLabel}</SectionLabel>
            <RevealText
              as="h2"
              text={t.projectsTitle}
              className="font-display text-[clamp(36px,5.5vw,76px)] leading-[1.05] text-soft"
            />
          </div>
          <Reveal className="max-w-[380px] font-sans text-[14px] font-light leading-relaxed text-cream/65">
            {t.projectsCopy}
          </Reveal>
        </div>

        <div className="projects-grid">
          {projects.map((p, i) => (
            <Reveal
              key={p.id}
              delay={i * 0.1}
              className="h-full w-full max-w-[340px]"
            >
              <motion.article
                className="project-card group flex h-[540px] flex-col overflow-hidden rounded-2xl border border-emerald-400/15 bg-ink/60 transition duration-500 hover:border-emerald-400/55 hover:shadow-[0_24px_60px_-28px_rgba(0,223,165,.32)]"
                whileHover={{ y: -6 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              >
                <div
                  className="relative aspect-[16/10] w-full shrink-0 overflow-hidden bg-[#020A09]"
                  data-cursor
                >
                  {p.image ? (
                    <img
                      src={p.image}
                      alt={`${p.title} screenshot`}
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-contain object-center"
                    />
                  ) : p.id === "sps" ? (
                    <ExpertVisual t={t} />
                  ) : (
                    <PortfolioVisual />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-ink/90 via-transparent to-ink/20" />
                  <span className="caps absolute right-4 top-4 rounded-full border border-cream/30 bg-ink/50 px-3 py-1.5 font-sans text-[9px] text-cream backdrop-blur">
                    {typeof p.category === "object"
                      ? p.category[km ? "km" : "en"]
                      : p.category}
                  </span>
                  <Spark
                    className="absolute bottom-4 right-4 text-gold opacity-0 transition duration-500 group-hover:rotate-90 group-hover:opacity-100"
                    size={20}
                  />
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <p className="caps font-sans text-[10px] text-gold">
                    {p.sub}
                  </p>
                  <h3 className="mt-2 font-serif text-[22px] leading-[1.15] text-soft">
                    {p.title}
                  </h3>
                  <p className="mt-2.5 line-clamp-4 font-sans text-[12.5px] font-light leading-[1.65] text-cream/65">
                    {typeof p.description === "object"
                      ? p.description[km ? "km" : "en"]
                      : p.description}
                  </p>
                  <ul className="mt-4 flex flex-wrap gap-1.5">
                    {p.tags.map((tag) => (
                      <li
                        key={tag}
                        className="rounded-full border border-white/10 bg-white/[.04] px-2.5 py-1 font-sans text-[10px] text-cream/80"
                      >
                        {tag}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 font-sans text-[9px]">
                    {p.status && (
                      <span
                        className={`rounded-full border px-2.5 py-1 ${
                          p.status === "Live"
                            ? "border-emerald-400/50 bg-emerald-400/10 text-emerald-300"
                            : p.status === "In Development"
                              ? "border-amber-300/40 bg-amber-300/10 text-amber-200"
                              : "border-white/15 bg-white/[.04] text-cream/75"
                        }`}
                      >
                        {p.status}
                      </span>
                    )}
                    {p.deploymentPlatform && (
                      <span className="rounded-full border border-emerald-400/20 px-2.5 py-1 text-cream/60">
                        {p.deploymentPlatform}
                      </span>
                    )}
                  </div>
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
                    {p.demoUrl && (
                      <a
                        href={p.demoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="caps inline-flex items-center gap-2 rounded-full border border-emerald-400/50 bg-emerald-400/10 px-4 py-2.5 font-sans text-[10px] text-emerald-300 transition hover:bg-emerald-400 hover:text-ink"
                      >
                        <Globe2 size={13} /> {t.demo}
                      </a>
                    )}
                    {p.githubUrl && (
                      <a
                        href={p.githubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="caps inline-flex items-center gap-2 rounded-full border border-gold/50 px-4 py-2.5 font-sans text-[10px] text-cream transition hover:border-emerald-400/60 hover:text-emerald-300"
                      >
                        <Github size={13} /> {t.repo}
                      </a>
                    )}
                    {p.gallery && (
                      <button
                        onClick={() => setShot(0)}
                        className="caps inline-flex items-center gap-2 rounded-full border border-gold/50 px-4 py-2.5 font-sans text-[10px] text-cream transition hover:bg-gold hover:text-ink"
                      >
                        <Images size={13} /> {t.viewShots}
                      </button>
                    )}
                    <a
                      href={`mailto:${EMAIL}?subject=${encodeURIComponent(p.title)}`}
                      className="caps inline-flex items-center gap-2 rounded-full px-3 py-2.5 font-sans text-[10px] text-cream/60 transition hover:text-cream"
                    >
                      <Mail size={13} /> {t.ask}
                    </a>
                  </div>
                </div>
              </motion.article>
            </Reveal>
          ))}
        </div>

        <div className="mt-24">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <h3 className="font-serif text-[clamp(24px,3vw,36px)] text-soft">
                {t.galleryTitle}
              </h3>
              <p className="mt-1 font-sans text-[13px] text-cream/55">
                {t.galleryCopy}
              </p>
            </div>
            <button
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? t.resume : t.pause}
              className="hidden h-11 w-11 place-items-center rounded-full border border-gold/40 text-cream md:grid"
            >
              {paused ? <Play size={15} /> : <Pause size={15} />}
            </button>
          </div>
          <div
            className="gallery-wrap overflow-x-auto md:overflow-hidden"
            data-lenis-prevent
          >
            <div
              className={`gallery-track flex w-max gap-4 ${paused ? "is-paused" : ""}`}
            >
              {loop.map((g, i) => (
                <button
                  key={i}
                  onClick={() => setShot(i % gallery.length)}
                  aria-label={`${t.open}: ${km ? g.altKm : g.alt}`}
                  aria-hidden={i >= gallery.length ? true : undefined}
                  tabIndex={i >= gallery.length ? -1 : 0}
                  className="group relative h-[200px] w-[320px] shrink-0 overflow-hidden rounded-2xl border border-white/10 sm:h-[240px] sm:w-[400px]"
                  data-cursor
                >
                  <img
                    src={g.src}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover object-left-top transition-transform duration-700 group-hover:scale-110"
                  />
                  <span className="caps absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/90 to-transparent px-4 pb-3 pt-8 text-left font-sans text-[10px] text-cream">
                    {km ? g.labelKm : g.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <Lightbox index={shot} setIndex={setShot} t={t} km={km} />
    </section>
  );
}
