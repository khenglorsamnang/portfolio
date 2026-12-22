import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring } from 'framer-motion'

const ease = [0.22, 1, 0.36, 1]

export function Magnetic({ children, strength = 0.28, className = '' }) {
  const ref = useRef(null)
  const reduce = useReducedMotion()
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const sx = useSpring(x, { stiffness: 220, damping: 16, mass: 0.4 })
  const sy = useSpring(y, { stiffness: 220, damping: 16, mass: 0.4 })
  const move = (e) => {
    if (reduce || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    x.set((e.clientX - (r.left + r.width / 2)) * strength)
    y.set((e.clientY - (r.top + r.height / 2)) * strength)
  }
  const leave = () => { x.set(0); y.set(0) }
  return <motion.span ref={ref} onMouseMove={move} onMouseLeave={leave} style={{ x: sx, y: sy }} className={`inline-block ${className}`}>{children}</motion.span>
}

export function RevealText({ text, as: Tag = 'span', className = '', delay = 0, immediate = false }) {
  const words = text.split(' ')
  const anim = immediate ? { animate: { y: 0 } } : { whileInView: { y: 0 }, viewport: { once: true, margin: '0px 0px -8% 0px' } }
  return (
    <Tag className={className}>
      {words.map((w, i) => (
        <span key={`${w}-${i}`} className="inline-block overflow-hidden py-[.14em] -my-[.14em] align-bottom">
          <motion.span className="inline-block" initial={{ y: '115%' }} {...anim} transition={{ duration: 0.95, ease, delay: delay + i * 0.06 }}>
            {w}{i < words.length - 1 ? '\u00A0' : ''}
          </motion.span>
        </span>
      ))}
    </Tag>
  )
}

export function Reveal({ children, delay = 0, y = 28, className = '', as = 'div' }) {
  const M = motion[as]
  return (
    <M className={className} initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '0px 0px -10% 0px' }} transition={{ duration: 0.9, ease, delay }}>
      {children}
    </M>
  )
}

export function SectionLabel({ children }) {
  return (
    <div className="mb-5 flex items-center gap-4">
      <span className="h-px w-10 bg-gradient-to-r from-gold to-transparent" />
      <span className="caps font-sans text-[11px] font-medium text-gold">{children}</span>
    </div>
  )
}

export function Spark({ className = '', size = 22 }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 0c.6 7.4 4.6 11.4 12 12-7.4.6-11.4 4.6-12 12-.6-7.4-4.6-11.4-12-12C7.4 11.4 11.4 7.4 12 0z" fill="currentColor" />
    </svg>
  )
}

export function CircuitTrace({ className = '', flip = false }) {
  return (
    <svg className={className} viewBox="0 0 120 200" fill="none" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M60 198V160H39v-25h21V98h24V72H59V48h23V8M60 146H31v-18M84 96h22V78M59 58H38V43" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      {[[60, 160], [39, 135], [60, 98], [83, 72], [82, 48], [82, 8], [31, 128], [106, 78], [38, 43]].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r={i % 3 ? 2.2 : 3.2} fill="currentColor" opacity=".8" />
      ))}
    </svg>
  )
}

export function Loader({ onDone, label }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    const start = Date.now()
    let doneTimer
    const progressTimer = setInterval(() => {
      const progress = Math.min((Date.now() - start) / 600, 1)
      setN(Math.round(progress * 100))
      if (progress === 1) {
        clearInterval(progressTimer)
        doneTimer = setTimeout(onDone, 100)
      }
    }, 50)
    return () => {
      clearInterval(progressTimer)
      clearTimeout(doneTimer)
    }
  }, [onDone])
  return (
    <motion.div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#020A09]" initial={{ opacity: 1 }} exit={{ opacity: 0, y: -12 }} transition={{ duration: 0.35, ease }} role="status" aria-label="Loading">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_55%,rgba(0,223,165,.16),transparent_60%)]" />
      <motion.div className="relative font-display text-[clamp(64px,14vw,150px)] leading-none text-cream" initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1, ease }}>KL</motion.div>
      <div className="relative mt-6 h-px w-48 overflow-hidden bg-white/10"><div className="h-full origin-left scale-x-0 bg-gradient-to-r from-rose to-gold transition-transform duration-100 ease-linear" style={{ transform: `scaleX(${n / 100})` }} /></div>
      <div className="caps relative mt-4 font-sans text-[11px] text-gold">{label} · {String(n).padStart(3, '0')}</div>
    </motion.div>
  )
}

export function Cursor() {
  const [on, setOn] = useState(false)
  const [big, setBig] = useState(false)
  const reduce = useReducedMotion()
  const x = useMotionValue(-100)
  const y = useMotionValue(-100)
  const sx = useSpring(x, { stiffness: 380, damping: 32, mass: 0.4 })
  const sy = useSpring(y, { stiffness: 380, damping: 32, mass: 0.4 })
  useEffect(() => {
    if (reduce || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
    setOn(true)
    const move = (e) => { x.set(e.clientX); y.set(e.clientY) }
    const over = (e) => setBig(!!e.target.closest?.('a,button,[data-cursor],input,textarea'))
    window.addEventListener('mousemove', move, { passive: true })
    window.addEventListener('mouseover', over, { passive: true })
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseover', over) }
  }, [reduce, x, y])
  if (!on) return null
  return (
    <>
      <motion.div aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-[90] -ml-[3px] -mt-[3px] h-[6px] w-[6px] rounded-full bg-cream mix-blend-difference" style={{ x, y }} />
      <motion.div aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-[90] rounded-full border border-rose/70" style={{ x: sx, y: sy, width: 38, height: 38, marginLeft: -19, marginTop: -19 }} animate={{ scale: big ? 1.7 : 1, backgroundColor: big ? 'rgba(0,255,178,.12)' : 'rgba(0,255,178,0)' }} transition={{ duration: 0.25 }} />
    </>
  )
}

export function Button({ children, href, onClick, variant = 'solid', className = '', ...rest }) {
  const base = 'group relative inline-flex items-center justify-center gap-3 overflow-hidden rounded-full px-7 py-4 font-sans text-[12px] font-medium caps transition-colors duration-500'
  const styles = variant === 'solid'
    ? 'bg-gradient-to-r from-wine to-rose text-soft shadow-[0_10px_40px_-10px_rgba(0,223,165,.35)]'
    : 'border border-gold/50 text-cream hover:border-cream'
  const Tag = href ? 'a' : 'button'
  return (
    <Tag href={href} onClick={onClick} className={`${base} ${styles} ${className}`} {...rest}>
      <span className="absolute inset-0 -translate-x-full bg-cream transition-transform duration-500 ease-out group-hover:translate-x-0" aria-hidden="true" />
      <span className="relative z-10 flex items-center gap-3 transition-colors duration-500 group-hover:text-ink">{children}</span>
    </Tag>
  )
}

export { AnimatePresence, ease }
