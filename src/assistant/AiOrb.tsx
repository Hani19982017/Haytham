import React, { useEffect, useRef } from 'react';
import type { OrbState } from './types.js';
import { getLevel } from './voice.js';

/**
 * The assistant's living orb: a soft blob in the faculty's green and the
 * route's yellow that breathes when idle, swirls while thinking, ripples with
 * your voice while listening and pulses with its own voice while speaking.
 * Drawn on a canvas (no re-render per frame); still when motion is reduced.
 */
export const AiOrb: React.FC<{ size?: number; state?: OrbState; className?: string; title?: string }> = ({ size = 44, state = 'idle', className, title }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<OrbState>(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    let smoothLevel = 0;
    let spin = 0;
    let last = performance.now();
    const c = size / 2;
    const R = size * 0.33;
    const conic = (ctx as any).createConicGradient ? true : false;

    const blob = (t: number, amp: number, phase: number, radius: number) => {
      const N = 72;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const wobble =
          Math.sin(a * 3 + t * 1.3 + phase) * 0.5 +
          Math.sin(a * 5 - t * 1.7 + phase * 1.7) * 0.3 +
          Math.sin(a * 2 + t * 0.9 - phase) * 0.4;
        const r = radius * (1 + amp * wobble);
        const x = c + Math.cos(a) * r;
        const y = c + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    const fillFor = (rot: number) => {
      if (conic) {
        const g = (ctx as any).createConicGradient(rot, c, c);
        g.addColorStop(0, '#0b6439');
        g.addColorStop(0.22, '#1b7a4b');
        g.addColorStop(0.42, '#2fb37a');
        g.addColorStop(0.58, '#ffd54d');
        g.addColorStop(0.72, '#f0b000');
        g.addColorStop(0.86, '#1f6fb2');
        g.addColorStop(1, '#0b6439');
        return g;
      }
      const g = ctx.createLinearGradient(0, 0, size, size);
      g.addColorStop(0, '#1b7a4b');
      g.addColorStop(1, '#f0b000');
      return g;
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const st = stateRef.current;
      const live = st === 'listening' || st === 'speaking' ? getLevel() : 0;
      smoothLevel += (live - smoothLevel) * 0.25;
      const spinSpeed = st === 'thinking' ? 2.6 : st === 'acting' ? 1.6 : st === 'speaking' ? 0.9 : 0.45;
      spin += dt * spinSpeed;
      const amp = (st === 'thinking' ? 0.075 : st === 'acting' ? 0.06 : 0.04) + smoothLevel * 0.24;
      const breathe = 1 + Math.sin(t * 1.6) * (st === 'idle' ? 0.025 : 0.012) + smoothLevel * 0.12;

      ctx.clearRect(0, 0, size, size);

      // halo
      const halo = ctx.createRadialGradient(c, c, R * 0.6, c, c, R * (1.55 + smoothLevel * 0.4));
      halo.addColorStop(0, st === 'listening' ? 'rgba(47,179,122,0.45)' : 'rgba(240,176,0,0.32)');
      halo.addColorStop(1, 'rgba(240,176,0,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, size, size);

      // ripples while listening / speaking
      if (st === 'listening' || st === 'speaking') {
        for (let k = 0; k < 3; k++) {
          const p = ((t * 0.9 + k / 3) % 1 + 1) % 1;
          ctx.beginPath();
          ctx.arc(c, c, R * (1.02 + p * (0.5 + smoothLevel * 0.5)), 0, Math.PI * 2);
          ctx.strokeStyle = st === 'listening' ? `rgba(47,179,122,${(1 - p) * (0.25 + smoothLevel * 0.6)})` : `rgba(240,176,0,${(1 - p) * (0.2 + smoothLevel * 0.6)})`;
          ctx.lineWidth = Math.max(1, size * 0.02);
          ctx.stroke();
        }
      }

      // body
      blob(t, amp, 0, R * breathe);
      ctx.fillStyle = fillFor(spin);
      ctx.fill();
      // second, lighter layer for depth
      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.globalCompositeOperation = 'screen';
      blob(t * 1.2, amp * 0.9, 2.1, R * breathe * 0.86);
      ctx.fillStyle = fillFor(-spin * 1.3 + 1.2);
      ctx.fill();
      ctx.restore();
      // glossy light
      const gloss = ctx.createRadialGradient(c - R * 0.35, c - R * 0.4, 0, c - R * 0.2, c - R * 0.25, R * 1.1);
      gloss.addColorStop(0, 'rgba(255,255,255,0.75)');
      gloss.addColorStop(0.35, 'rgba(255,255,255,0.18)');
      gloss.addColorStop(1, 'rgba(255,255,255,0)');
      blob(t, amp, 0, R * breathe);
      ctx.fillStyle = gloss;
      ctx.fill();

      // orbit arcs while thinking / acting
      if (st === 'thinking' || st === 'acting') {
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1.5, size * 0.035);
        for (let k = 0; k < 2; k++) {
          const a0 = spin * (k ? -1.4 : 1.9) + k * Math.PI;
          ctx.beginPath();
          ctx.arc(c, c, R * (1.28 + k * 0.12), a0, a0 + Math.PI * 0.55);
          ctx.strokeStyle = k ? 'rgba(31,111,178,0.75)' : 'rgba(240,176,0,0.9)';
          ctx.stroke();
        }
      }

      if (!reduced && !document.hidden) raf = requestAnimationFrame(draw);
    };

    const start = () => {
      cancelAnimationFrame(raf);
      last = performance.now();
      raf = requestAnimationFrame(draw);
    };
    const onVis = () => (document.hidden ? cancelAnimationFrame(raf) : start());
    if (reduced) draw(performance.now());
    else start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [size]);

  return (
    <canvas
      ref={ref}
      className={className}
      style={{ width: size, height: size, display: 'block' }}
      role="img"
      aria-label={title || 'AI'}
    />
  );
};
