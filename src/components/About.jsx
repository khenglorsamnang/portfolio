import { GraduationCap, Languages, MapPin, Target } from "lucide-react";
import { CircuitTrace, Reveal, SectionLabel } from "./ui";

export default function About({ t }) {
  const facts = [
    [GraduationCap, t.eduTitle, t.eduValue, t.eduSub],
    [Languages, t.langTitle, t.langValue, ""],
    [MapPin, t.locTitle, t.locValue, ""],
  ];
  const interests = [
    [t.feTitle, t.feText],
    [t.beTitle, t.beText],
  ];

  return (
    <section
      id="about"
      className="relative isolate overflow-hidden py-20 lg:py-28"
    >
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_60%_50%_at_15%_40%,rgba(0,223,165,.14),transparent_70%)]" />
      <div className="mx-auto grid w-full max-w-[1200px] grid-cols-1 items-center gap-12 px-5 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16 lg:px-10">
        <div className="relative mx-auto w-full max-w-[340px] lg:max-w-[380px]">
          <Reveal className="relative">
            <div className="relative mx-auto w-[82%] sm:w-[75%] lg:w-full">
              <div className="portrait-showcase developer-portrait-bg relative aspect-[4/5] overflow-hidden rounded-t-[999px] rounded-b-[28px] border border-emerald-300/25 bg-emerald-400/[0.04]">
                <div className="absolute inset-0 z-[1] bg-[radial-gradient(circle_at_50%_30%,rgba(140,255,224,.22),transparent_55%)]" />
                <img
                  src="/profile.webp"
                  alt="KHENG LORSAMNANG"
                  loading="lazy"
                  decoding="async"
                  width="1000"
                  height="1200"
                  className="absolute bottom-0 left-1/2 z-[2] w-[112%] max-w-none -translate-x-1/2 transition-transform duration-700 ease-out hover:scale-[1.03]"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-1/3 bg-gradient-to-t from-[#06130f]/70 to-transparent" />
              </div>
              <CircuitTrace className="absolute -left-8 bottom-4 hidden h-40 text-emerald-400/50 lg:block" />
              <div className="absolute -bottom-5 -right-4 z-10 rounded-xl border border-emerald-400/20 bg-[#071510]/90 px-4 py-3 shadow-[0_0_30px_rgba(0,255,178,.08)] backdrop-blur-xl sm:-right-8">
                <p className="font-sans text-[9px] tracking-[.2em] text-emerald-300/70">
                  SOFTWARE DEVELOPER
                </p>
                <p className="mt-1 font-display text-sm font-semibold text-white">
                  Creative & Developer
                </p>
              </div>
            </div>
          </Reveal>
        </div>

        <div className="about-content min-w-0">
          <SectionLabel>{t.aboutLabel}</SectionLabel>
          <Reveal
            as="h2"
            y={12}
            className="about-heading font-display text-soft"
          >
            {t.aboutTitle}
          </Reveal>
          <Reveal
            delay={0.1}
            className="about-body mt-5 max-w-[620px] space-y-3.5 font-sans font-light text-cream/75"
          >
            <p>{t.aboutP1}</p>
            <p>{t.aboutP2}</p>
          </Reveal>
          <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {facts.map(([Icon, title, value, sub], i) => (
              <Reveal
                key={title}
                delay={i * 0.07}
                className="group min-w-0 rounded-xl border border-emerald-400/15 bg-white/[.025] px-4 py-4 transition-colors duration-300 hover:border-emerald-400/40 hover:bg-emerald-400/[.04]"
              >
                <Icon size={18} className="text-emerald-300" />
                <p className="caps mt-3 font-sans text-[10px] text-emerald-300/80">
                  {title}
                </p>
                <p className="about-fact-title mt-1 break-words font-display leading-snug text-soft">
                  {value}
                </p>
                {sub && (
                  <p className="mt-1 font-sans text-[12px] text-cream/55">
                    {sub}
                  </p>
                )}
              </Reveal>
            ))}
          </div>
          <Reveal className="mt-8 border-t border-white/10 pt-6">
            <p className="caps mb-4 font-sans text-[11px] text-emerald-300">
              {t.interestsTitle}
            </p>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              {interests.map(([heading, copy]) => (
                <div key={heading} className="min-w-0">
                  <p className="font-display text-[17px] text-soft">
                    {heading}
                  </p>
                  <p className="mt-2 font-sans text-[13px] leading-relaxed text-cream/60">
                    {copy}
                  </p>
                </div>
              ))}
            </div>
          </Reveal>
          <Reveal
            delay={0.1}
            className="mt-7 rounded-xl border border-emerald-400/15 bg-gradient-to-br from-emerald-950/70 to-[#071510]/80 px-5 py-5 shadow-[0_0_30px_rgba(0,255,178,.04)]"
          >
            <div className="flex items-center gap-2">
              <Target size={18} className="text-emerald-300" />
              <p className="caps font-sans text-[11px] text-emerald-300">
                {t.goalTitle}
              </p>
            </div>
            <p className="about-goal mt-3 font-display leading-relaxed text-soft">
              {t.goal}
            </p>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
