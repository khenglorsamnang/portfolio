import { useRef } from "react";
import { motion, useScroll, useSpring } from "framer-motion";
import { GraduationCap } from "lucide-react";
import { CircuitTrace, Reveal, RevealText, SectionLabel } from "./ui";

export default function Journey({ t, goTo }) {
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start 70%", "end 60%"],
  });
  const progress = useSpring(scrollYProgress, { stiffness: 90, damping: 24 });

  return (
    <section id="journey" className="relative py-24 lg:py-32">
      <div className="mx-auto max-w-[1400px] px-5 lg:px-10">
        <div className="mb-14">
          <SectionLabel>{t.journeyLabel}</SectionLabel>
          <RevealText
            as="h2"
            text={t.journeyTitle}
            className="font-display text-[clamp(36px,5.5vw,76px)] leading-[1.05] text-soft"
          />
        </div>
        <div className="grid gap-5 lg:grid-cols-12">
          <div ref={ref} className="relative space-y-4 pl-7 lg:col-span-7">
            <div
              className="absolute bottom-8 left-2 top-8 w-px bg-white/10"
              aria-hidden="true"
            >
              <motion.div
                className="h-full origin-top bg-gradient-to-b from-gold via-rose to-transparent"
                style={{ scaleY: progress }}
              />
            </div>
            {t.journey.map(([when, title, text], i) => (
              <Reveal key={title} delay={i * 0.08}>
                <div className="group relative grid gap-3 rounded-2xl border border-white/10 bg-white/[.03] p-6 transition duration-500 hover:border-gold/40 hover:bg-gold/[.025] md:grid-cols-[130px_1fr] md:p-8">
                  <motion.span
                    className="absolute -left-[31px] top-8 h-2.5 w-2.5 rounded-full border border-ink bg-gold shadow-[0_0_14px_rgba(0,255,178,.65)]"
                    initial={{ scale: 0.5, opacity: 0 }}
                    whileInView={{ scale: 1, opacity: 1 }}
                    viewport={{ once: true }}
                    transition={{ delay: i * 0.12 }}
                    aria-hidden="true"
                  />
                  <span className="caps font-sans text-[11px] text-rose">
                    {when}
                  </span>
                  <div>
                    <h3 className="font-serif text-[24px] text-soft">
                      {title}
                    </h3>
                    <p className="mt-2 font-sans text-[14px] font-light leading-relaxed text-cream/65">
                      {text}
                    </p>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal delay={0.15} className="lg:col-span-5">
            <div className="relative h-full overflow-hidden rounded-3xl border border-rose/40 bg-gradient-to-br from-wine via-burgundy to-ink p-8 md:p-10">
              <CircuitTrace className="absolute -right-2 bottom-0 h-56 text-gold/30" />
              <GraduationCap className="text-gold" size={30} />
              <h3 className="mt-6 font-display text-[clamp(28px,3.4vw,44px)] leading-[1.08] text-soft">
                {t.seeking}
              </h3>
              <p className="mt-4 max-w-[380px] font-sans text-[14px] font-light leading-relaxed text-cream/75">
                {t.seekingText}
              </p>
              <button
                onClick={() => goTo("contact")}
                className="caps relative mt-8 rounded-full border border-cream/50 px-6 py-3 font-sans text-[11px] text-cream transition hover:bg-cream hover:text-ink"
              >
                {t.contactMe}
              </button>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
