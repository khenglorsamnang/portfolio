import { motion } from "framer-motion";
import { skills, tools } from "../data/content";
import { Reveal, RevealText, SectionLabel } from "./ui";

const spans = [
  "lg:col-span-2",
  "lg:col-span-2",
  "lg:col-span-2",
  "lg:col-span-3",
  "lg:col-span-3",
];

function glow(e) {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
}

export function Skills({ t }) {
  return (
    <section id="skills" className="relative py-24 lg:py-32">
      <div className="mx-auto max-w-[1400px] px-5 lg:px-10">
        <div className="mb-14 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
          <div>
            <SectionLabel>{t.skillsLabel}</SectionLabel>
            <RevealText
              as="h2"
              text={t.skillsTitle}
              className="font-display text-[clamp(36px,5.5vw,76px)] leading-[1.05] text-soft"
            />
          </div>
          <Reveal className="max-w-[380px] font-sans text-[14px] font-light leading-relaxed text-cream/65">
            {t.skillsCopy}
          </Reveal>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {skills.map(({ key, icon: Icon, items }, i) => (
            <Reveal key={key} delay={i * 0.07} className={spans[i]}>
              <div
                onMouseMove={glow}
                className="glow-card group relative h-full overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-white/[.05] to-white/[.01] p-7 transition-colors duration-500 hover:border-rose/50"
              >
                <div className="mb-8 flex items-center justify-between">
                  <h3 className="font-serif text-[24px] leading-tight text-soft">
                    {t.categories[key]}
                  </h3>
                  <span className="grid h-11 w-11 place-items-center rounded-full border border-gold/40 text-gold transition group-hover:bg-wine group-hover:text-cream">
                    <Icon size={18} />
                  </span>
                </div>
                <ul className="flex flex-wrap gap-2.5">
                  {items.map(([name, Logo, color]) => (
                    <motion.li
                      key={name}
                      whileHover={{ y: -3 }}
                      className="flex items-center gap-2.5 rounded-full border border-white/10 bg-ink/60 py-2 pl-3 pr-4 font-sans text-[13px] text-cream/90"
                    >
                      <Logo size={16} color={color} aria-hidden="true" />
                      {name}
                    </motion.li>
                  ))}
                </ul>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Tools({ t }) {
  return (
    <section id="tools" className="relative py-20 lg:py-28">
      <div className="mx-auto max-w-[1400px] px-5 lg:px-10">
        <div className="mb-12 text-center">
          <div className="flex justify-center">
            <SectionLabel>{t.toolsLabel}</SectionLabel>
          </div>
          <RevealText
            as="h2"
            text={t.toolsTitle}
            className="font-display text-[clamp(32px,4.6vw,60px)] leading-[1.05] text-soft"
          />
        </div>
        <div className="mx-auto grid max-w-[1100px] grid-cols-2 gap-4 md:grid-cols-4">
          {tools.map(([name, Logo, color], i) => (
            <Reveal key={name} delay={(i % 4) * 0.07}>
              <div
                onMouseMove={glow}
                className="glow-card group relative flex aspect-[5/4] flex-col items-center justify-center gap-4 overflow-hidden rounded-2xl border border-white/10 bg-ink/50 backdrop-blur transition duration-500 hover:-translate-y-1.5 hover:border-gold/50"
              >
                <Logo
                  size={38}
                  color={color}
                  className="transition-transform duration-500 group-hover:scale-110"
                  aria-hidden="true"
                />
                <span className="caps font-sans text-[11px] text-cream/80">
                  {name}
                </span>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
