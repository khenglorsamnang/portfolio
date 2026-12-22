import { useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowUp,
  ArrowUpRight,
  Copy,
  Download,
  LoaderCircle,
  MapPin,
  Send,
} from "lucide-react";
import { EMAIL, socials } from "../data/content";
import {
  Button,
  CircuitTrace,
  Magnetic,
  Reveal,
  SectionLabel,
  Spark,
  ease,
} from "./ui";

export default function Contact({
  t,
  goTo,
  analyticsEnabled,
  onOpenPrivacySettings,
}) {
  const [note, setNote] = useState("");
  const [form, setForm] = useState({ name: "", email: "", message: "" });
  const [submitting, setSubmitting] = useState(false);
  const [submission, setSubmission] = useState({
    message: "",
    detail: "",
    type: "",
  });
  const requestId = useRef(window.crypto.randomUUID());
  const submissionLock = useRef(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(EMAIL);
      setNote(t.copied);
    } catch {
      setNote(t.copyFail);
    }
    setTimeout(() => setNote(""), 3500);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (submissionLock.current) return;
    submissionLock.current = true;
    setSubmitting(true);
    setSubmission({ message: "", detail: "", type: "" });

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": requestId.current,
        },
        body: JSON.stringify({ ...form, website: "" }),
      });
      const result = await response.json().catch(() => null);

      if (response.ok && result?.ok) {
        setSubmission({
          message: t.contactSuccess,
          detail: "",
          type: "success",
        });
        setForm({ name: "", email: "", message: "" });
        requestId.current = window.crypto.randomUUID();
      } else if (response.status === 202 && result?.accepted) {
        setSubmission({
          message: result.queued ? t.contactPending : t.contactPartial,
          detail: `${t.emailTitle}: ${result.delivery.email} · Telegram: ${result.delivery.telegram}`,
          type: result.queued ? "pending" : "error",
        });
      } else {
        setSubmission({
          message: t.contactError,
          detail: "",
          type: "error",
        });
      }
    } catch {
      setSubmission({
        message: t.contactError,
        detail: "",
        type: "error",
      });
    } finally {
      submissionLock.current = false;
      setSubmitting(false);
    }
  };
  const field =
    "w-full rounded-xl border border-white/15 bg-ink/50 px-4 py-3.5 font-sans text-[15px] text-soft placeholder:text-cream/35 transition focus:border-rose focus:outline-none focus:ring-1 focus:ring-rose";
  const links = socials.filter((s) => s.href && s.id !== "email");
  return (
    <section id="contact" className="relative overflow-hidden pt-24 lg:pt-32">
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_80%_60%_at_50%_30%,rgba(0,223,165,.15),transparent_70%),radial-gradient(ellipse_50%_40%_at_90%_100%,rgba(0,255,178,.08),transparent_70%)]" />
      <div className="mx-auto max-w-[1400px] px-5 lg:px-10">
        <SectionLabel>{t.contactLabel}</SectionLabel>
        <h2
          className="flex flex-wrap items-baseline gap-x-3 font-display text-[clamp(18px,4.5vw,64px)] leading-[1.05] tracking-[-.02em] text-gradient-emerald lg:flex-nowrap"
          aria-label={t.headline.join(" ")}
        >
          {t.headline.map((line, i) => (
            <span
              key={line}
              className="inline-block overflow-hidden whitespace-nowrap py-[.08em] -my-[.08em]"
            >
              <motion.span
                className="block"
                initial={{ y: "110%" }}
                whileInView={{ y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 1.1, ease, delay: i * 0.12 }}
              >
                {line}
              </motion.span>
            </span>
          ))}
        </h2>
        <div className="mt-14 grid gap-10 lg:grid-cols-12">
          <Reveal className="lg:col-span-5">
            <p className="max-w-[420px] font-serif text-[22px] leading-snug text-cream/85">
              {t.contactCopy}
            </p>
            <dl className="mt-10 space-y-6">
              <div>
                <dt className="caps font-sans text-[11px] text-gold">
                  {t.emailTitle}
                </dt>
                <dd className="mt-1 break-all font-serif text-[22px] text-soft">
                  <a
                    href={`mailto:${EMAIL}`}
                    className="underline decoration-rose/50 underline-offset-4 transition hover:decoration-cream"
                  >
                    {EMAIL}
                  </a>
                </dd>
              </div>
              <div>
                <dt className="caps font-sans text-[11px] text-gold">
                  {t.locationTitle}
                </dt>
                <dd className="mt-1 flex items-center gap-2 font-serif text-[22px] text-soft">
                  <MapPin size={16} className="text-rose" /> {t.locValue}
                </dd>
              </div>
              <div>
                <dt className="caps font-sans text-[11px] text-gold">
                  {t.availTitle}
                </dt>
                <dd className="mt-2 inline-flex items-center gap-3 rounded-full border border-rose/40 bg-wine/30 px-4 py-2 font-sans text-[13px] text-cream">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-gold shadow-[0_0_12px_rgba(0,255,178,.8)]" />
                  {t.availText}
                </dd>
              </div>
            </dl>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                onClick={copy}
                className="caps inline-flex items-center gap-2 rounded-full border border-gold/40 px-5 py-3 font-sans text-[12px] text-cream transition hover:bg-gold hover:text-ink"
              >
                <Copy size={13} /> {t.copyEmail}
              </button>
              <a
                href="/resume.pdf"
                download
                className="caps inline-flex items-center gap-2 rounded-full border border-gold/40 px-5 py-3 font-sans text-[12px] text-cream transition hover:bg-gold hover:text-ink"
              >
                <Download size={13} /> {t.resume}
              </a>
              {links.map(({ id, label, href, Icon }) => (
                <a
                  key={id}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={label}
                  className="grid h-11 w-11 place-items-center rounded-full border border-gold/40 text-cream transition hover:bg-gold hover:text-ink"
                >
                  <Icon size={16} />
                </a>
              ))}
            </div>
            <p
              className="mt-3 min-h-[20px] font-sans text-[13px] text-rose"
              role="status"
              aria-live="polite"
            >
              {note}
            </p>
          </Reveal>
          <Reveal delay={0.1} className="lg:col-span-7">
            <form
              onSubmit={submit}
              className="relative overflow-hidden rounded-3xl border border-white/10 bg-white/[.04] p-6 backdrop-blur md:p-9"
            >
              <CircuitTrace className="pointer-events-none absolute -right-3 -top-4 h-36 rotate-12 text-gold/25" />
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="caps mb-2 block font-sans text-[12px] text-gold">
                    {t.fName}
                  </span>
                  <input
                    required
                    maxLength={120}
                    className={field}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    autoComplete="name"
                  />
                </label>
                <label className="block">
                  <span className="caps mb-2 block font-sans text-[12px] text-gold">
                    {t.fEmail}
                  </span>
                  <input
                    required
                    type="email"
                    maxLength={254}
                    className={field}
                    value={form.email}
                    onChange={(e) =>
                      setForm({ ...form, email: e.target.value })
                    }
                    autoComplete="email"
                  />
                </label>
              </div>
              <label className="mt-4 block">
                <span className="caps mb-2 block font-sans text-[12px] text-gold">
                  {t.fMsg}
                </span>
                <textarea
                  required
                  rows={5}
                  maxLength={3500}
                  className={`${field} resize-none`}
                  value={form.message}
                  onChange={(e) =>
                    setForm({ ...form, message: e.target.value })
                  }
                />
              </label>
              <label
                className="absolute -left-[10000px] top-auto h-px w-px overflow-hidden"
                aria-hidden="true"
              >
                Website
                <input
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                />
              </label>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                <p className="max-w-[260px] font-sans text-[13px] text-cream/60">
                  {t.formNote}
                </p>
                <Magnetic>
                  <Button
                    type="submit"
                    disabled={submitting}
                    className="text-[13px]"
                  >
                    {submitting ? (
                      <LoaderCircle size={15} className="animate-spin" />
                    ) : (
                      <Send size={15} />
                    )}
                    {submitting ? t.contactSending : t.send}
                    {!submitting && <ArrowUpRight size={15} />}
                  </Button>
                </Magnetic>
              </div>
              <p
                className={`mt-4 min-h-[20px] font-sans text-[13px] ${
                  submission.type === "success"
                    ? "text-emerald-300"
                    : submission.type === "pending"
                      ? "text-amber-200"
                      : "text-rose"
                }`}
                role="status"
                aria-live="polite"
              >
                {submission.message}
              </p>
              {submission.detail && (
                <p className="mt-1 font-sans text-[11px] text-cream/55">
                  {submission.detail}
                </p>
              )}
            </form>
          </Reveal>
        </div>
      </div>
      <footer className="mx-auto mt-24 flex max-w-[1400px] flex-col items-center justify-between gap-5 border-t border-white/10 px-5 py-8 md:flex-row lg:px-10">
        <div className="flex items-center gap-3">
          <span className="font-display text-[24px] text-gold">KL</span>
          <span className="font-sans text-[12px] text-cream/55">
            © 2026 KHENG LORSAMNANG. {t.rights}
          </span>
        </div>
        <Spark className="text-rose" size={16} />
        <div className="flex items-center gap-5">
          <span className="font-sans text-[10px] text-cream/40">
            {analyticsEnabled ? t.privacyOn : t.privacyOff}
          </span>
          <button
            onClick={onOpenPrivacySettings}
            className="font-sans text-[11px] text-cream/55 transition hover:text-emerald-300"
          >
            {t.privacySettings}
          </button>
          <button
            onClick={() => goTo("home")}
            className="caps inline-flex items-center gap-3 font-sans text-[11px] text-cream/70 transition hover:text-cream"
          >
            {t.top}{" "}
            <span className="grid h-10 w-10 place-items-center rounded-full border border-gold/40">
              <ArrowUp size={15} />
            </span>
          </button>
        </div>
      </footer>
    </section>
  );
}
