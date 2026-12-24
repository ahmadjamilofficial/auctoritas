import { useEffect, useRef } from 'react';
import type { AssistantState } from '../types';

interface JigglyOrbProps {
  state: AssistantState;
  audioLevelRef: React.MutableRefObject<number>;
  frequencyBinsRef: React.MutableRefObject<Uint8Array | null>;
  clapPulseRef: React.MutableRefObject<number>;
  onClick?: () => void;
}

const POINT_COUNT = 72;

export function JigglyOrb({
  state,
  audioLevelRef,
  frequencyBinsRef,
  clapPulseRef,
  onClick,
}: JigglyOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AssistantState>(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const offsets = new Float32Array(POINT_COUNT);
    const velocities = new Float32Array(POINT_COUNT);

    let width = 0;
    let height = 0;
    let rafId = 0;
    let lastTime = performance.now();
    let phase = 0;
    let lastClapSeen = clapPulseRef.current;
    let reducedMotion = false;

    if (typeof window !== 'undefined' && window.matchMedia) {
      reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function resize() {
      if (!canvas || !ctx) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    resize();
    window.addEventListener('resize', resize);

    function drawSmoothClosedCurve(points: Array<{ x: number; y: number }>) {
      if (!ctx) return;
      const n = points.length;
      ctx.beginPath();
      const startX = (points[n - 1].x + points[0].x) * 0.5;
      const startY = (points[n - 1].y + points[0].y) * 0.5;
      ctx.moveTo(startX, startY);
      for (let i = 0; i < n; i++) {
        const current = points[i];
        const next = points[(i + 1) % n];
        const midX = (current.x + next.x) * 0.5;
        const midY = (current.y + next.y) * 0.5;
        ctx.quadraticCurveTo(current.x, current.y, midX, midY);
      }
      ctx.closePath();
    }

    function tick(now: number) {
      if (!ctx) return;
      const dt = Math.min(0.032, Math.max(0.008, (now - lastTime) / 1000));
      lastTime = now;
      phase += dt;

      const currentState = stateRef.current;
      const energy = Math.min(1, Math.max(0, audioLevelRef.current));
      const bins = frequencyBinsRef.current;

      // Clap wake impulse shockwave
      if (clapPulseRef.current !== lastClapSeen) {
        lastClapSeen = clapPulseRef.current;
        for (let i = 0; i < POINT_COUNT; i++) {
          const wave = Math.sin((i / POINT_COUNT) * Math.PI * 8) * 0.5 + 0.5;
          velocities[i] += 260 + wave * 340;
        }
      }

      const minDim = Math.min(width, height);
      const baseRadius =
        minDim *
        (currentState === 'speaking'
          ? 0.295 + energy * 0.045
          : currentState === 'thinking'
            ? 0.285
            : currentState === 'listening'
              ? 0.29 + energy * 0.03
              : 0.275);

      const springK =
        currentState === 'speaking' ? 140 : currentState === 'thinking' ? 75 : 55;
      const damping =
        currentState === 'speaking' ? 7.2 : currentState === 'thinking' ? 6.5 : 5.8;
      const neighborPull = currentState === 'speaking' ? 95 : 65;

      // Update coupled radial spring-mass ring for natural jelly physics
      for (let i = 0; i < POINT_COUNT; i++) {
        const theta = (i / POINT_COUNT) * Math.PI * 2;
        let target = 0;

        if (!reducedMotion) {
          if (currentState === 'speaking') {
            let freqVal = energy;
            if (bins && bins.length > 0) {
              // Mirror bins smoothly around circle so the blob stays organic and balanced
              const mirror = Math.abs(((i / POINT_COUNT) * 2 - 1));
              const binIdx = Math.min(
                bins.length - 1,
                Math.floor(mirror * Math.min(48, bins.length - 1))
              );
              freqVal = bins[binIdx] / 255;
            }
            const harmonic =
              Math.sin(theta * 3 + phase * 6.5) * 0.45 +
              Math.sin(theta * 5 - phase * 4.8) * 0.35 +
              Math.cos(theta * 2 + phase * 3.1) * 0.2;
            target = (freqVal * 34 + energy * 16) * (0.45 + Math.abs(harmonic));
            target += harmonic * (4 + energy * 18);
          } else if (currentState === 'thinking') {
            target =
              Math.sin(theta * 2 + phase * 3.4) * 10 +
              Math.cos(theta * 4 - phase * 2.1) * 6 +
              Math.sin(theta * 3 + phase * 4.5) * 4;
          } else if (currentState === 'listening') {
            target =
              Math.sin(theta * 4 + phase * 3.2) * (3 + energy * 16) +
              Math.cos(theta * 2 - phase * 2.0) * (3 + energy * 10);
          } else if (currentState === 'armed') {
            target =
              Math.sin(theta * 2 + phase * 1.4) * (2.5 + energy * 8) +
              Math.cos(theta * 3 - phase * 1.1) * 2;
          } else {
            // Soft calm idle breathing
            target =
              Math.sin(theta * 2 + phase * 0.9) * 2.6 +
              Math.cos(theta * 3 - phase * 0.65) * 1.8;
          }
        }

        const prev = offsets[(i - 1 + POINT_COUNT) % POINT_COUNT];
        const next = offsets[(i + 1) % POINT_COUNT];
        const accel =
          (target - offsets[i]) * springK +
          ((prev + next) * 0.5 - offsets[i]) * neighborPull -
          velocities[i] * damping;

        velocities[i] += accel * dt;
      }

      for (let i = 0; i < POINT_COUNT; i++) {
        offsets[i] += velocities[i] * dt;
        // Clamp extreme spikes so curve stays silky smooth
        if (offsets[i] > 58) offsets[i] = 58;
        if (offsets[i] < -42) offsets[i] = -42;
      }

      const cx = width * 0.5;
      const cy = height * 0.5;

      const points = new Array<{ x: number; y: number }>(POINT_COUNT);
      const innerPoints = new Array<{ x: number; y: number }>(POINT_COUNT);
      const haloPoints = new Array<{ x: number; y: number }>(POINT_COUNT);

      for (let i = 0; i < POINT_COUNT; i++) {
        const theta = (i / POINT_COUNT) * Math.PI * 2;
        const r = Math.max(24, baseRadius + offsets[i]);
        const rInner = Math.max(18, baseRadius * 0.84 + offsets[i] * 0.65);
        const rHalo = Math.max(30, baseRadius * 1.16 + offsets[i] * 1.15);

        points[i] = {
          x: cx + Math.cos(theta) * r,
          y: cy + Math.sin(theta) * r,
        };
        innerPoints[i] = {
          x: cx + Math.cos(theta + 0.12) * rInner,
          y: cy + Math.sin(theta + 0.12) * rInner,
        };
        haloPoints[i] = {
          x: cx + Math.cos(theta - 0.08) * rHalo,
          y: cy + Math.sin(theta - 0.08) * rHalo,
        };
      }

      ctx.clearRect(0, 0, width, height);

      // Pure white backdrop stays untouched; draw ultra-soft outer orange aura
      const auraGrad = ctx.createRadialGradient(
        cx,
        cy,
        baseRadius * 0.5,
        cx,
        cy,
        baseRadius * 1.55
      );
      auraGrad.addColorStop(
        0,
        currentState === 'speaking'
          ? 'rgba(255, 85, 0, 0.22)'
          : currentState === 'listening'
            ? 'rgba(255, 85, 0, 0.18)'
            : 'rgba(255, 85, 0, 0.11)'
      );
      auraGrad.addColorStop(1, 'rgba(255, 85, 0, 0)');
      drawSmoothClosedCurve(haloPoints);
      ctx.fillStyle = auraGrad;
      ctx.fill();

      // Primary fluid orange body
      const bodyGrad = ctx.createRadialGradient(
        cx - baseRadius * 0.28,
        cy - baseRadius * 0.3,
        baseRadius * 0.12,
        cx,
        cy,
        baseRadius * 1.25
      );
      bodyGrad.addColorStop(0, '#ff8e47');
      bodyGrad.addColorStop(0.55, '#ff5500');
      bodyGrad.addColorStop(1, '#e64200');

      drawSmoothClosedCurve(points);
      ctx.fillStyle = bodyGrad;
      ctx.fill();

      // Subtle inner translucent liquid layer for depth
      const innerGrad = ctx.createRadialGradient(
        cx + baseRadius * 0.22,
        cy + baseRadius * 0.24,
        baseRadius * 0.05,
        cx,
        cy,
        baseRadius
      );
      innerGrad.addColorStop(0, 'rgba(255, 214, 184, 0.42)');
      innerGrad.addColorStop(0.6, 'rgba(255, 118, 41, 0.15)');
      innerGrad.addColorStop(1, 'rgba(255, 85, 0, 0)');

      drawSmoothClosedCurve(innerPoints);
      ctx.fillStyle = innerGrad;
      ctx.fill();

      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [audioLevelRef, frequencyBinsRef, clapPulseRef]);

  const ariaLabel =
    state === 'listening'
      ? 'Stop listening'
      : state === 'speaking'
        ? 'Stop speaking'
        : 'Talk to auctoritas';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className="relative flex h-[min(56vw,400px)] w-[min(56vw,400px)] min-h-[260px] min-w-[260px] cursor-pointer items-center justify-center rounded-full bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40"
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </button>
  );
}
