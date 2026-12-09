// Decisões puras dos gestos do celular: sem DOM, sem React.

export type Axis = "x" | "y";

/** Movimento mínimo (px) antes de decidir o eixo do gesto. */
export const SLOP = 8;
/** Faixa da borda esquerda (px) ignorada pelas linhas. */
export const EDGE = 24;
/** Tempo (ms) para valer como segurar. */
export const HOLD_MS = 480;

const VELOCITY_WINDOW_MS = 100;

/** Eixo dominante, ou null enquanto o movimento não passou do slop. */
export function axisOf(dx: number, dy: number, slop: number = SLOP): Axis | null {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < slop) return null;
  return ax >= ay ? "x" : "y";
}

export interface Release {
  axis: Axis | null;
  dx: number;
  dy: number;
  /** px/ms */
  vx: number;
  vy: number;
}

export interface Rule {
  axis: Axis;
  /** Sinal = sentido que conta. Com `both`, vale o módulo. */
  distance: number;
  velocity: number;
  both?: boolean;
}

export function releaseDecision(r: Release, rule: Rule): "commit" | "cancel" {
  if (r.axis !== rule.axis) return "cancel";
  const d = rule.axis === "x" ? r.dx : r.dy;
  const v = rule.axis === "x" ? r.vx : r.vy;
  if (rule.both) {
    return Math.abs(d) > Math.abs(rule.distance) || Math.abs(v) > Math.abs(rule.velocity)
      ? "commit"
      : "cancel";
  }
  if (rule.distance > 0) {
    return d > rule.distance || v > rule.velocity ? "commit" : "cancel";
  }
  return d < rule.distance || v < rule.velocity ? "commit" : "cancel";
}

/** Igual até o limite; o que passa conta só `factor`. Mantém o sinal. */
export function rubberBand(d: number, limit: number, factor = 0.25): number {
  const a = Math.abs(d);
  if (a <= limit) return d;
  return Math.sign(d) * (limit + (a - limit) * factor);
}

/** O toque começou nos primeiros `edge` px da esquerda. */
export function fromEdge(x: number, edge: number = EDGE): boolean {
  return x < edge;
}

export function createVelocity() {
  let samples: { x: number; y: number; t: number }[] = [];
  return {
    add(x: number, y: number, t: number): void {
      samples.push({ x, y, t });
      samples = samples.filter((s) => t - s.t <= VELOCITY_WINDOW_MS);
    },
    get(): { vx: number; vy: number } {
      if (samples.length < 2) return { vx: 0, vy: 0 };
      const a = samples[0];
      const b = samples[samples.length - 1];
      const dt = b.t - a.t;
      if (dt <= 0) return { vx: 0, vy: 0 };
      return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
    },
  };
}
