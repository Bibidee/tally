'use client';
import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';

/** Fades/slides children in once when they scroll into view. Respects reduced motion via CSS. */
export function Reveal({ children, delay = 0, className = '', as: Tag = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'section' | 'li' | 'article' }) {
  const ref = useRef<HTMLElement | null>(null); const [on, setOn] = useState(false);
  useEffect(() => { const el = ref.current; if (!el) return; if (!('IntersectionObserver' in window)) { setOn(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setOn(true); io.disconnect(); } }, { threshold: 0.15, rootMargin: '0px 0px -8% 0px' }); io.observe(el); return () => io.disconnect(); }, []);
  const T = Tag as any;
  return <T ref={ref} className={`reveal ${on ? 'in' : ''} ${className}`} style={{ '--d': `${delay}ms` } as CSSProperties}>{children}</T>;
}

/** Counts up to a number when first visible. */
export function CountUp({ to, prefix = '', decimals = 2, ms = 1400 }: { to: number; prefix?: string; decimals?: number; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null); const [v, setV] = useState(0);
  useEffect(() => { const el = ref.current; if (!el) return; const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; if (reduce) { setV(to); return; }
    const io = new IntersectionObserver(([e]) => { if (!e.isIntersecting) return; io.disconnect(); const t0 = performance.now();
      const tick = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(to * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }, { threshold: 0.4 }); io.observe(el); return () => io.disconnect(); }, [to, ms]);
  return <span ref={ref}>{prefix}{v.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</span>;
}

/** Browser-window frame for product screenshots. */
export function Frame({ src, alt, w, h, label = 'tally.app', priority, pins }: { src: string; alt: string; w: number; h: number; label?: string; priority?: boolean; pins?: { x: number; y: number; t: string }[] }) {
  return (<figure className="frame"><div className="bar"><i /><i /><i /><span>{label}</span></div>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <div className="shot"><img src={src} alt={alt} width={w} height={h} loading={priority ? 'eager' : 'lazy'} decoding="async" />{pins?.map((p, i) => <span key={i} className="pin" style={{ left: `${p.x}%`, top: `${p.y}%`, '--pd': `${600 + i * 250}ms` } as CSSProperties}><b>{i + 1}</b><em>{p.t}</em></span>)}</div><figcaption>Sample data for illustration</figcaption></figure>);
}

/** Scroll-driven walkthrough: the sticky screenshot changes as each step enters the middle of the viewport. */
export function Walkthrough({ steps }: { steps: { n: string; title: string; body: string; check: string; src: string; alt: string; w: number; h: number }[] }) {
  const [i, setI] = useState(0); const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => { const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) setI(Number((e.target as HTMLElement).dataset.i)); }), { rootMargin: '-45% 0px -45% 0px' });
    refs.current.forEach(el => el && io.observe(el)); return () => io.disconnect(); }, []);
  return (<div className="walk">
    <div className="walk-steps">{steps.map((s, k) => (<article key={s.n} data-i={k} ref={el => { refs.current[k] = el; }} className={`walk-step ${i === k ? 'on' : ''}`}>
      <span className="n">{s.n}</span><h3>{s.title}</h3><p>{s.body}</p><span className="check"><b aria-hidden>✓</b>{s.check}</span>
      <div className="walk-shot-m"><Frame src={s.src} alt={s.alt} w={s.w} h={s.h} /></div></article>))}</div>
    <div className="walk-stage" aria-live="polite">{steps.map((s, k) => <div key={s.n} className={`walk-shot ${i === k ? 'on' : ''}`} aria-hidden={i !== k}><Frame src={s.src} alt={s.alt} w={s.w} h={s.h} /></div>)}</div>
  </div>);
}

/** Subtle pointer-follow tilt for the hero receipt. */
export function Tilt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: React.PointerEvent) => { const el = ref.current; if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return; const r = el.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; el.style.transform = `perspective(900px) rotateY(${x * 7}deg) rotateX(${-y * 7}deg)`; };
  const leave = () => { if (ref.current) ref.current.style.transform = ''; };
  return <div ref={ref} className="tilt" onPointerMove={move} onPointerLeave={leave}>{children}</div>;
}

/** Headline whose words rise into view. */
export function WordRise({ text, className = '' }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null); const [on, setOn] = useState(false);
  useEffect(() => { const el = ref.current; if (!el) return; const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setOn(true); io.disconnect(); } }, { threshold: 0.3 }); io.observe(el); return () => io.disconnect(); }, []);
  return <span ref={ref} className={`wordrise ${on ? 'in' : ''} ${className}`} aria-label={text}>{text.split(' ').map((w, i) => <span key={i} aria-hidden><span><i style={{ '--wd': `${i * 60}ms` } as CSSProperties}>{w}</i></span>{' '}</span>)}</span>;
}
