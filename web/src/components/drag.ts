// Núcleo do arraste: uma máquina de estados sem DOM. O hook useDrag liga ela aos eventos.

import { axisOf, createVelocity, fromEdge, HOLD_MS, type Axis, type Release } from "./gesture";

export interface Point {
  x: number;
  y: number;
  /** ms */
  t: number;
  primary: boolean;
  target?: unknown;
}

export interface DragOptions {
  /** Eixos que podem começar um arraste; o outro fica para a rolagem. */
  axes: "x" | "y" | "xy";
  /** Ignora o começo nos 24 px da esquerda. */
  edge?: boolean;
  /** Ignora o começo nos `top` px de cima (a borda que mostra a barra de status escondida). */
  top?: number;
  /** Depois de 480 ms parado, com a posição do `down`. */
  hold?: (x: number, y: number) => void;
  /** Decidido uma vez, quando o eixo trava. `target` é o do `down`. */
  canStart?: (dx: number, dy: number, target: unknown) => boolean;
  onStart?(axis: Axis): void;
  onMove(dx: number, dy: number, axis: Axis): void;
  onEnd(r: Release): void;
  onTap?(): void;
}

export interface Timers {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

const defaultTimers: Timers = {
  set: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
  clear: (id) => globalThis.clearTimeout(id),
};

type Phase = "idle" | "pending" | "dragging" | "held" | "inert";

export function createDrag(o: DragOptions, timers: Timers = defaultTimers) {
  let phase: Phase = "idle";
  let start = { x: 0, y: 0 };
  let target: unknown;
  let axis: Axis | null = null;
  let last = { dx: 0, dy: 0 };
  let holdTimer: number | null = null;
  let suppress = false;
  let velocity = createVelocity();

  function clearHold() {
    if (holdTimer !== null) {
      timers.clear(holdTimer);
      holdTimer = null;
    }
  }

  function reset() {
    clearHold();
    phase = "idle";
    axis = null;
  }

  return {
    down(p: Point): void {
      if (!p.primary) return;
      reset();
      suppress = false;
      start = { x: p.x, y: p.y };
      target = p.target;
      last = { dx: 0, dy: 0 };
      velocity = createVelocity();
      velocity.add(p.x, p.y, p.t);
      if (o.edge && fromEdge(p.x)) {
        phase = "inert";
        return;
      }
      if (o.top && p.y < o.top) {
        phase = "inert";
        return;
      }
      phase = "pending";
      if (o.hold) {
        const hold = o.hold;
        holdTimer = timers.set(() => {
          holdTimer = null;
          if (phase !== "pending") return;
          phase = "held";
          suppress = true;
          hold(start.x, start.y);
        }, HOLD_MS);
      }
    },

    move(p: Point): void {
      if (!p.primary) return;
      if (phase !== "pending" && phase !== "dragging") return;
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      velocity.add(p.x, p.y, p.t);
      if (phase === "pending") {
        const a = axisOf(dx, dy);
        if (a === null) return;
        clearHold();
        if ((o.axes !== "xy" && a !== o.axes) || (o.canStart && !o.canStart(dx, dy, target))) {
          phase = "inert";
          return;
        }
        phase = "dragging";
        axis = a;
        o.onStart?.(a);
      }
      last = { dx, dy };
      o.onMove(dx, dy, axis as Axis);
    },

    up(p: Point): void {
      if (!p.primary) return;
      const was = phase;
      if (was === "dragging") {
        velocity.add(p.x, p.y, p.t);
        const { vx, vy } = velocity.get();
        suppress = true;
        const a = axis;
        reset();
        o.onEnd({ axis: a, dx: last.dx, dy: last.dy, vx, vy });
        return;
      }
      reset();
      if (was === "pending") o.onTap?.();
    },

    cancel(): void {
      const was = phase;
      suppress = false;
      reset();
      if (was === "dragging") o.onEnd({ axis: null, dx: last.dx, dy: last.dy, vx: 0, vy: 0 });
    },

    /** Há supressão armada? Não consome. */
    get pending(): boolean {
      return suppress;
    },

    /** true uma vez depois de um arraste ou de um segurar. */
    suppressClick(): boolean {
      const s = suppress;
      suppress = false;
      return s;
    },
  };
}

/** Nenhum ancestral de `target` até `root` (inclusive) rolou. */
export function startsAtTop(target: Element, root: Element): boolean {
  let el: Element | null = target;
  while (el) {
    if (el.scrollTop > 0) return false;
    if (el === root) return true;
    el = el.parentElement;
  }
  return true;
}
