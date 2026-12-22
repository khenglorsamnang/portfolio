import { useRef } from "react";
import { motion, useScroll, useSpring } from "framer-motion";
import { Reveal, RevealText, SectionLabel } from "./ui";

export default function Process({ t }) {
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start 70%", "end 60%"],
  });
  const progress = useSpring(scrollYProgress, { stiffness: 90, damping: 24 });
  return (
    <section id="process" className="relative py-24 lg:py-32">
      <div className="mx-auto grid max-w-[1400px] gap-12 px-5 lg:grid-cols-12 lg:px-10">
        <div className="lg:col-span-5">
          <div className="lg:sticky lg:top-32">
            <SectionLabel>{t.processLabel}</SectionLabel>
            <RevealText
              as="h2"
              text={t.processTitle}
              className="font-display text-[clamp(34px,5vw,68px)] leading-[1.06] text-soft"
            />
          </div>
        </div>
        <div ref={ref} className="relative lg:col-span-7">
          <div
            className="absolute bottom-6 left-[19px] top-6 w-px bg-white/10 md:left-[27px]"
            aria-hidden="true"
          >
            <motion.div
              className="h-full w-full origin-top bg-gradient-to-b from-gold via-rose to-wine"
              style={{ scaleY: progress }}
            />
          </div>
          <ol>
            {t.steps.map(([name, text], i) => (
              <li
                key={name}
                className="relative pb-12 pl-14 last:pb-0 md:pl-20"
              >
                <motion.span
                  className="absolute left-0 top-2 grid h-10 w-10 place-items-center rounded-full border border-gold/50 bg-ink font-sans text-[11px] text-gold md:h-14 md:w-14"
                  initial={{ scale: 0.6, opacity: 0 }}
                  whileInView={{ scale: 1, opacity: 1 }}
                  viewport={{ once: true, margin: "-20% 0px" }}
                  transition={{ type: "spring", stiffness: 220, damping: 16 }}
                >
                  0{i + 1}
                </motion.span>
                <Reveal>
                  <div className="group rounded-3xl border border-white/10 bg-white/[.03] p-6 transition duration-500 hover:border-rose/50 hover:bg-wine/20 md:p-8">
                    <div className="flex items-baseline justify-between gap-4">
                      <h3 className="font-display text-[clamp(28px,4vw,48px)] leading-none text-cream">
                        {name}
                      </h3>
                      <span className="font-display text-[clamp(40px,6vw,76px)] leading-none text-rose/25 transition group-hover:text-rose/60">
                        0{i + 1}
                      </span>
                    </div>
                    <p className="mt-4 max-w-[440px] font-sans text-[14px] font-light leading-relaxed text-cream/65">
                      {text}
                    </p>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
