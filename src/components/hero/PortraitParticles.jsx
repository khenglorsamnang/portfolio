import { useEffect, useRef } from 'react'

/**
 * Canvas particle layer that is *sampled from the portrait itself*.
 * Coordinates are normalised (0..1) to the portrait wrapper, so the particles always
 * line up with the image at any size. Particles spawn on opaque pixels in the viewer-left
 * half of the face/shoulder, take on the pixel's tone tinted emerald, and drift away.
 */
const SRC = '/profile.webp'
const GW = 150 // sampling grid width
const PAD = 0.55 // canvas extends this fraction of the portrait width to the left so particles can escape
const EYES = [[0.425, 0.345], [0.585, 0.345]] // normalised eye centres in the portrait
const NOSE_MOUTH = [[0.51, 0.55], [0.505, 0.485]]

export default function PortraitParticles({ className = '' }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const small = window.matchMedia('(max-width: 767px)').matches
    const MAX = small ? 120 : 300
    let raf = 0, alive = true, visible = false, started = false, w = 0, h = 0, dpr = 1
    let spawn = [] // weighted spawn points {x,y,w,tone}
    let totalW = 0
    const ps = []

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      const r = canvas.getBoundingClientRect()
      w = r.width; h = r.height
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    const pick = () => {
      let r = Math.random() * totalW
      for (let i = 0; i < spawn.length; i++) { r -= spawn[i].w; if (r <= 0) return spawn[i] }
      return spawn[spawn.length - 1]
    }

    const make = (initial) => {
      const s = pick()
      const size = Math.random() < 0.08 ? 2.6 + Math.random() * 2.2 : 0.9 + Math.random() * 1.7
      const life = 110 + Math.random() * 190
      return {
        x: s.x + (Math.random() - 0.5) * 0.006, y: s.y + (Math.random() - 0.5) * 0.006,
        vx: -(0.00018 + Math.random() * 0.00075), vy: -(0.00005 + Math.random() * 0.0004) + (Math.random() - 0.5) * 0.00012,
        size, life, age: initial ? Math.random() * life : 0, tone: s.tone,
        frag: size > 2.5, rot: Math.random() * 3, vr: (Math.random() - 0.5) * 0.04,
      }
    }

    const draw = () => {
      if (!alive || !visible) return
      ctx.clearRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'lighter'
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i]
        p.age += 1; p.x += p.vx; p.y += p.vy; p.vy -= 0.0000015; p.rot += p.vr
        if (p.age >= p.life) { ps[i] = make(false); continue }
        const k = p.age / p.life
        const a = Math.sin(Math.PI * Math.min(1, k * 1.15)) * (0.35 + 0.65 * p.tone)
        const px = ((p.x + PAD) / (1 + PAD)) * w, py = p.y * h
        const g = Math.round(190 + 65 * p.tone)
        ctx.fillStyle = `rgba(${Math.round(20 + 120 * p.tone)},${g},${Math.round(130 + 90 * p.tone)},${a.toFixed(3)})`
        if (p.frag) {
          ctx.save(); ctx.translate(px, py); ctx.rotate(p.rot)
          ctx.beginPath(); ctx.moveTo(-p.size, 0); ctx.lineTo(0, -p.size * 0.5); ctx.lineTo(p.size * 1.3, p.size * 0.2); ctx.lineTo(0, p.size * 0.6); ctx.closePath()
          ctx.shadowColor = 'rgba(0,255,178,.9)'; ctx.shadowBlur = 8; ctx.fill(); ctx.restore()
        } else {
          ctx.fillRect(px, py, p.size, p.size)
        }
      }
      if (!reduce) raf = requestAnimationFrame(draw)
    }

    const start = () => {
      started = true
      if (reduce) { // one static frame
        for (let i = 0; i < ps.length; i++) { const p = ps[i]; p.age = p.life * 0.4; for (let s = 0; s < 40; s++) { p.x += p.vx; p.y += p.vy } }
      }
      if (visible) {
        if (reduce) draw()
        else raf = requestAnimationFrame(draw)
      }
    }

    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      if (!alive) return
      const GH = Math.round(GW * img.naturalHeight / img.naturalWidth)
      const off = document.createElement('canvas'); off.width = GW; off.height = GH
      const o = off.getContext('2d', { willReadFrequently: true })
      o.drawImage(img, 0, 0, GW, GH)
      const d = o.getImageData(0, 0, GW, GH).data
      for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
        const i = (y * GW + x) * 4
        if (d[i + 3] < 200) continue
        const nx = x / GW, ny = y / GH
        // dissolve zone: viewer-left of the face centre-line, from hair down to the shoulder
        const side = 0.5 - nx
        if (side < -0.02 || ny > 0.82) continue
        // keep both eyes + the nose/lips visually clear
        if (EYES.some(([ex, ey]) => Math.hypot((nx - ex) * 1.15, ny - ey) < 0.07)) continue
        if (NOSE_MOUTH.some(([mx, my]) => Math.hypot(nx - mx, ny - my) < 0.05)) continue
        const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
        // density grows toward the outer left edge and is strongest around cheek/jaw/hair
        const wgt = Math.pow(Math.max(0, side + 0.02) / 0.5, 1.6) * (0.35 + lum) * (ny > 0.55 ? 0.8 : 1.15)
        if (wgt > 0.002) { spawn.push({ x: nx, y: ny, w: wgt, tone: Math.min(1, 0.25 + lum) }); totalW += wgt }
      }
      if (!spawn.length) return
      for (let i = 0; i < MAX; i++) ps.push(make(true))
      start()
    }
    img.src = SRC

    resize()
    const ro = new ResizeObserver(resize); ro.observe(canvas)
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (!started) return
      if (visible && !raf) {
        if (reduce) draw()
        else raf = requestAnimationFrame(draw)
      } else if (!visible && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }, { threshold: 0 }); io.observe(canvas)
    return () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); img.onload = null }
  }, [])

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />
}
