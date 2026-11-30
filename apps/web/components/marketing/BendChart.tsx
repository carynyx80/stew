"use client";
import { useEffect, useRef, useState } from "react";
import { priceFmt } from "./data";

/**
 * Live price line drawn as a single SVG path. Points near the pointer are spring-displaced
 * toward it ("the line bends to you") and relax back when the pointer leaves.
 * All per-frame work writes attributes directly; React only re-renders on data/size change.
 */
export function BendChart({
  closes,
  live,
  reduced,
  className = "",
}: {
  closes: number[];
  live: number | null;
  reduced: boolean;
  className?: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const areaRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGGElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const pointer = useRef({ x: 0, y: 0, active: false });
  const sim = useRef({ dx: new Float32Array(0), dy: new Float32Array(0), vx: new Float32Array(0), vy: new Float32Array(0) });
  const drawn = useRef(false);

  // measure
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // main loop
  useEffect(() => {
    const { w, h } = size;
    const n = closes.length;
    if (!w || !h || n < 2) return;
    const values = closes.slice();
    if (live && Number.isFinite(live)) values[n - 1] = live;

    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const span = hi - lo || hi * 0.01 || 1;
    lo -= span * 0.18;
    hi += span * 0.12;
    const padL = 0;
    const padR = w < 640 ? 18 : 28;
    const top = 8;
    const bottom = h - 8;
    const bx = new Float32Array(n);
    const by = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      bx[i] = padL + (i / (n - 1)) * (w - padL - padR);
      by[i] = bottom - ((values[i] - lo) / (hi - lo)) * (bottom - top);
    }

    const s = sim.current;
    if (s.dx.length !== n) {
      s.dx = new Float32Array(n);
      s.dy = new Float32Array(n);
      s.vx = new Float32Array(n);
      s.vy = new Float32Array(n);
    }

    const px = new Float32Array(n);
    const py = new Float32Array(n);
    const build = () => {
      for (let i = 0; i < n; i++) {
        px[i] = bx[i] + s.dx[i];
        py[i] = by[i] + s.dy[i];
      }
      // Catmull-Rom -> cubic Bézier
      let d = `M${px[0].toFixed(1)},${py[0].toFixed(1)}`;
      for (let i = 0; i < n - 1; i++) {
        const p0x = px[i - 1] ?? px[i];
        const p0y = py[i - 1] ?? py[i];
        const p3x = px[i + 2] ?? px[i + 1];
        const p3y = py[i + 2] ?? py[i + 1];
        const c1x = px[i] + (px[i + 1] - p0x) / 6;
        const c1y = py[i] + (py[i + 1] - p0y) / 6;
        const c2x = px[i + 1] - (p3x - px[i]) / 6;
        const c2y = py[i + 1] - (p3y - py[i]) / 6;
        d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${px[i + 1].toFixed(1)},${py[i + 1].toFixed(1)}`;
      }
      lineRef.current?.setAttribute("d", d);
      areaRef.current?.setAttribute("d", `${d}L${px[n - 1].toFixed(1)},${h}L${px[0].toFixed(1)},${h}Z`);
      const lx = px[n - 1];
      const ly = py[n - 1];
      dotRef.current?.setAttribute("transform", `translate(${lx.toFixed(1)},${ly.toFixed(1)})`);
      if (labelRef.current) {
        labelRef.current.style.transform = `translate(${Math.min(lx, w - 8).toFixed(1)}px, ${ly.toFixed(1)}px) translate(-100%, -150%)`;
      }
    };

    build();

    // first-draw stroke animation
    const line = lineRef.current;
    if (line && !drawn.current && !reduced) {
      drawn.current = true;
      const L = line.getTotalLength();
      line.style.strokeDasharray = `${L}`;
      const a = line.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: 1800, easing: "cubic-bezier(0.16,1,0.3,1)" });
      a.onfinish = () => {
        line.style.strokeDasharray = "";
      };
      areaRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1400, delay: 500, fill: "backwards" });
    }
    drawn.current = true;

    if (reduced) return;

    const R = Math.max(70, Math.min(140, w * 0.12));
    const K = 170; // spring stiffness (1/s^2)
    const C = 13; // damping (1/s)
    let raf = 0;
    let last = performance.now();
    let resting = true;
    const step = (now: number) => {
      const dt = Math.min(1 / 30, (now - last) / 1000);
      last = now;
      const p = pointer.current;
      let energy = 0;
      for (let i = 0; i < n; i++) {
        let tx = 0;
        let ty = 0;
        if (p.active) {
          const ddx = p.x - bx[i];
          const ddy = p.y - by[i];
          const f = Math.exp(-(ddx * ddx) / (2 * R * R)) * Math.exp(-(ddy * ddy) / (2 * (R * 1.6) ** 2));
          ty = ddy * f * 0.6;
          tx = ddx * f * 0.12;
        }
        s.vx[i] += (K * (tx - s.dx[i]) - C * s.vx[i]) * dt;
        s.vy[i] += (K * (ty - s.dy[i]) - C * s.vy[i]) * dt;
        s.dx[i] += s.vx[i] * dt;
        s.dy[i] += s.vy[i] * dt;
        energy += Math.abs(s.vy[i]) + Math.abs(s.dy[i]) + Math.abs(s.vx[i]) + Math.abs(s.dx[i]);
      }
      build();
      if (!p.active && energy < 0.05 * n) {
        s.dx.fill(0);
        s.dy.fill(0);
        s.vx.fill(0);
        s.vy.fill(0);
        build();
        resting = true;
        return;
      }
      raf = requestAnimationFrame(step);
    };
    const kick = () => {
      if (!resting) return;
      resting = false;
      last = performance.now();
      raf = requestAnimationFrame(step);
    };

    const el = wrap.current!;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top, active: true };
      kick();
    };
    const leave = () => {
      pointer.current.active = false;
      kick();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerdown", move);
    el.addEventListener("pointerleave", leave);
    const up = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") leave();
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", leave);
    // settle any residual motion from the previous data set
    kick();
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerdown", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", leave);
    };
  }, [closes, live, size, reduced]);

  const ready = closes.length > 1 && size.w > 0;
  const lastPx = live ?? closes[closes.length - 1] ?? null;

  return (
    <div ref={wrap} className={`touch-pan-y select-none ${className || "relative"}`}>
      <svg width="100%" height="100%" viewBox={`0 0 ${size.w || 1} ${size.h || 1}`} preserveAspectRatio="none" className="absolute inset-0 overflow-visible" aria-hidden>
        <defs>
          <linearGradient id="bend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#D4FF3A" stopOpacity="0.75" />
            <stop offset="70%" stopColor="#E8FF8A" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#E8FF8A" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={size.w} y1={size.h * f} y2={size.h * f} stroke="#0A0A0A" strokeOpacity="0.06" strokeDasharray="2 6" />
        ))}
        {ready && (
          <>
            <path ref={areaRef} fill="url(#bend-fill)" />
            <path ref={lineRef} fill="none" stroke="#0A0A0A" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
            <g ref={dotRef}>
              {!reduced && (
                <circle r="6" fill="#D4FF3A" opacity="0.8">
                  <animate attributeName="r" values="6;22" dur="1.6s" repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.8;0" dur="1.6s" repeatCount="indefinite" />
                </circle>
              )}
              <circle r="6.5" fill="#D4FF3A" stroke="#0A0A0A" strokeWidth="2.5" />
            </g>
          </>
        )}
      </svg>
      {ready && (
        <div ref={labelRef} className="pointer-events-none absolute left-0 top-0 will-change-transform">
          <span className="num whitespace-nowrap rounded-full bg-ink px-2.5 py-1 text-xs font-semibold text-lemon shadow-lg">{priceFmt(lastPx)}</span>
        </div>
      )}
    </div>
  );
}
