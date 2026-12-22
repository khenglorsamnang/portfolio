import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  Briefcase,
  Code2,
  GraduationCap,
  Play,
  Trophy,
  Code as CodeIcon,
} from "lucide-react";
import { projects, socials } from "../data/content";
import { Magnetic } from "./ui";
import PortraitParticles from "./hero/PortraitParticles";

const shards = [
  { top: "9%", left: "30%", w: 30, h: 42, d: 0 },
  { top: "30%", right: "-2%", w: 22, h: 32, d: 1.1 },
  { top: "70%", left: "-8%", w: 36, h: 50, d: 1.8 },
  { top: "17%", right: "4%", w: 40, h: 54, d: 0.7 },
];

export default function Hero({ t, goTo, ready }) {
  const reduceMotion = useReducedMotion();
  const links = socials.filter((s) => s.href);
  const stats = [
    [Trophy, String(projects.length).padStart(2, "0"), t.statLabels[0]],
    [Code2, t.statYear, t.statLabels[1]],
    [GraduationCap, t.statUniversity, t.statLabels[2]],
    [Briefcase, t.statOpen, t.statLabels[3]],
  ];
  const renderName = (word, offset = 0) =>
    Array.from(word).map((letter, index) => {
      const position = offset + index;
      return (
        <motion.span
          key={`${word}-${index}`}
          className="inline-block"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: ready || reduceMotion ? 1 : 0 }}
          transition={{
            duration: reduceMotion ? 0 : 0.28,
            delay: reduceMotion ? 0 : 0.08 + position * 0.035,
            ease: "easeOut",
          }}
          aria-hidden="true"
        >
          {letter}
        </motion.span>
      );
    });

  return (
    <section
      id="home"
      className="hero-cine relative isolate flex min-h-[100svh] flex-col overflow-hidden"
    >
      <div className="hero-cine-bg absolute inset-0 -z-20" aria-hidden="true" />
      <div
        className="hero-cine-grid absolute inset-0 -z-10"
        aria-hidden="true"
      />
      <div className="grain absolute inset-0 -z-10" aria-hidden="true" />
      <div
        className="hero-cine-vignette pointer-events-none absolute inset-0 z-[5]"
        aria-hidden="true"
      />

      <motion.div
        className="hero-stage"
        initial={{ opacity: 0 }}
        animate={{ opacity: ready ? 1 : 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="portrait-wrap">
          <div className="orbit-scene" aria-hidden="true">
            <span className="orbit orbit-a" />
            <span className="orbit orbit-b" />
            <span className="orbit orbit-c" />
          </div>
          <div className="portrait-glow" aria-hidden="true" />
          <span className="portrait-planet" aria-hidden="true" />
          <div className="portrait-layers">
            <img
              src="/profile.webp"
              alt="Portrait of KHENG LORSAMNANG"
              width="1000"
              height="1200"
              fetchPriority="high"
              decoding="async"
              draggable="false"
              className="portrait-base"
            />
            <img
              src="/profile.webp"
              alt=""
              aria-hidden="true"
              draggable="false"
              className="portrait-ghost"
            />
            <span className="portrait-rim" aria-hidden="true" />
            <span className="portrait-grade" aria-hidden="true" />
          </div>
          <PortraitParticles className="portrait-particles" />
          <div className="orbit-scene orbit-front" aria-hidden="true">
            <span className="orbit orbit-a" />
            <span className="orbit orbit-b" />
          </div>
          <div
            className="pointer-events-none absolute inset-0 z-[7]"
            aria-hidden="true"
          >
            {shards.map(({ w, h, d, ...pos }, i) => (
              <svg
                key={i}
                viewBox="0 0 48 64"
                className="shard-float absolute text-emerald-300"
                style={{ ...pos, width: w, height: h, animationDelay: `${d}s` }}
              >
                <path
                  d="M24 2 45 20 34 55 12 62 3 28 24 2Z"
                  fill="rgba(0,255,178,.07)"
                  stroke="currentColor"
                  strokeOpacity=".75"
                />
                <path
                  d="m24 2 3 28-15 32m15-32 18-10m-18 10 7 25"
                  stroke="currentColor"
                  strokeOpacity=".45"
                />
              </svg>
            ))}
          </div>
        </div>

        <div className="glass-card role-card hidden lg:flex">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-emerald-400/50 bg-emerald-400/10 text-emerald-300">
            <CodeIcon size={16} />
          </span>
          <div>
            <p className="font-sans text-[12px] font-semibold text-soft">
              {t.heroTitle}
            </p>
            <p className="mt-1 max-w-[170px] font-sans text-[10px] leading-snug text-cream/65">
              {t.heroRoleCard}
            </p>
          </div>
        </div>
        <button
          onClick={() => goTo("projects")}
          className="glass-card works-card hidden items-center gap-5 text-left md:flex"
          aria-label={t.selectedWorks}
        >
          <span>
            <span className="block font-sans text-[8px] text-cream/50">
              {t.portfolioLabel}
            </span>
            <span className="mt-0.5 block font-sans text-[13px] font-semibold text-soft">
              {t.selectedWorks}
            </span>
          </span>
          <span className="grid h-9 w-9 place-items-center rounded-full border border-emerald-400/60 text-emerald-300">
            <ArrowRight size={15} />
          </span>
        </button>
        {links.length > 0 && (
          <ul className="social-rail glass-card" aria-label={t.followMe}>
            {links.map(({ id, label, href, Icon }) => (
              <li key={id}>
                <a
                  href={href}
                  target={href.startsWith("http") ? "_blank" : undefined}
                  rel="noreferrer"
                  className="flex items-center gap-3 py-2.5 font-sans text-[10px] text-soft/85 transition hover:text-emerald-300"
                >
                  <Icon size={14} />
                  <span className="hidden xl:inline">{label}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </motion.div>

      <div className="hero-body relative z-20 mx-auto flex w-full max-w-[1400px] flex-1 flex-col px-5 pt-[clamp(88px,12svh,130px)] lg:px-10">
        <div className="hero-copy">
          <p className="mb-5 flex items-center gap-3 font-sans text-[11px] font-medium tracking-[.4em] text-cream/80">
            {t.heroGreeting}
            <span className="h-px w-14 bg-gradient-to-r from-emerald-300/70 to-transparent" />
          </p>
          <h1
            className="hero-name font-display font-bold text-soft"
            aria-label="KHENG LORSAMNANG"
          >
            <span className="block" aria-hidden="true">
              {renderName("KHENG")}
            </span>
            <span className="text-gradient-emerald block" aria-hidden="true">
              {renderName("LORSAMNANG", 5)}
            </span>
          </h1>
          <p className="text-gradient-emerald hero-role mt-3 font-display font-bold uppercase">
            {t.heroTitle}
          </p>
          <p className="mt-6 max-w-[430px] font-sans text-[14px] leading-6 text-soft/75 sm:text-[15px]">
            {t.heroIntro}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-5">
            <Magnetic>
              <button
                onClick={() => goTo("projects")}
                className="hero-cta group inline-flex items-center gap-3 rounded-full px-7 py-3.5 font-sans text-[13px] font-semibold text-ink"
              >
                {t.explore}
                <ArrowRight
                  size={16}
                  className="transition-transform group-hover:translate-x-1"
                />
              </button>
            </Magnetic>
            <button
              onClick={() => goTo("about")}
              className="group flex items-center gap-3 font-sans text-[13px] text-soft/90 transition hover:text-emerald-300"
            >
              <span className="grid h-12 w-12 place-items-center rounded-full border border-emerald-400/60 bg-ink/40 text-emerald-300 shadow-[0_0_24px_rgba(0,255,178,.25)] backdrop-blur-md transition group-hover:bg-emerald-400 group-hover:text-ink">
                <Play
                  size={15}
                  className="translate-x-px"
                  fill="currentColor"
                />
              </span>
              {t.watchIntro}
            </button>
          </div>
          <div className="hero-stats glass-card mt-10 grid grid-cols-2 md:grid-cols-4">
            {stats.map(([Icon, value, label], i) => (
              <div
                key={label}
                className={`px-4 py-4 sm:px-5 ${i % 2 ? "border-l border-white/10" : ""} ${i > 0 ? "md:border-l md:border-white/10" : ""} ${i > 1 ? "border-t border-white/10 md:border-t-0" : ""}`}
              >
                <Icon size={17} className="mb-2 text-emerald-300/80" />
                <p className="hero-stat-value font-display font-bold leading-none text-emerald-300">
                  {value}
                </p>
                <p className="mt-1.5 font-sans text-[10px] leading-tight text-soft/65">
                  {label}
                </p>
              </div>
            ))}
          </div>
        </div>
        <div className="relative z-20 mt-auto flex items-center justify-between py-5">
          <button
            onClick={() => goTo("about")}
            className="flex items-center gap-3 font-sans text-[10px] tracking-[.2em] text-cream/65 transition hover:text-emerald-300"
            aria-label={t.scroll}
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(0,255,178,.8)]" />
            {t.scroll}
            <span className="hidden h-px w-24 bg-gradient-to-r from-emerald-400/70 to-transparent sm:block" />
            <ArrowDown size={12} />
          </button>
          <span className="font-sans text-[10px] tracking-[.3em] text-cream/55">
            {t.heroTagline}
          </span>
        </div>
      </div>
    </section>
  );
}
