// Os ajudantes de desenho dos players chapados (portados do mockup): cada peça é pintada uma vez, num canvas 2D
// em milímetros (`k` px por mm), e só a camada inteira se mexe depois. Tudo aqui é conta ou DOM simples.
import type { RGB } from "../palette";

export const TAU = Math.PI * 2;
export const BLACK: RGB = [0, 0, 0];
export const WHITE: RGB = [1, 1, 1];

export const rgba = (c: readonly number[], a = 1) => `rgba(${c.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255)).join(",")},${a})`;
export const mix = (a: RGB, b: RGB, t: number): RGB => a.map((x, i) => x + (b[i] - x) * t) as RGB;
/** Claridade percebida de uma cor (0 a 1). */
export const luminance = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

export const geist = (w: number, s: number) => `${w} ${s}px "Geist Variable", sans-serif`;
export const narrow = (w: number, s: number) => `${w} ${s}px "Archivo Narrow", sans-serif`;
export const mono = (w: number, s: number) => `${w} ${s}px "Space Mono", monospace`;

export const div = (className: string) => {
  const d = document.createElement("div");
  d.className = className;
  return d;
};

/** Uma camada: canvas do tamanho em px da tela, desenhado em mm. O chamador a põe no lugar com `place`. */
export function layer(w: number, h: number, k: number, dpr: number, draw: (g: CanvasRenderingContext2D) => void, className = ""): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.className = `flat-cam ${className}`.trim();
  c.width = Math.max(1, Math.ceil(w * k * dpr));
  c.height = Math.max(1, Math.ceil(h * k * dpr));
  c.style.width = `${w * k}px`;
  c.style.height = `${h * k}px`;
  const g = c.getContext("2d");
  if (!g) throw new Error("sem canvas 2D");
  g.scale(k * dpr, k * dpr);
  draw(g);
  return c;
}

/** Põe o elemento em (x, y) mm. */
export function place<T extends HTMLElement>(el: T, x: number, y: number, k: number): T {
  el.style.left = `${x * k}px`;
  el.style.top = `${y * k}px`;
  return el;
}

export function circle(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
}

/** Anel entre os raios `r0` e `r1`, centrado em (0, 0). */
export function ring(g: CanvasRenderingContext2D, r0: number, r1: number, color: string) {
  g.beginPath();
  g.arc(0, 0, r1, 0, TAU);
  g.arc(0, 0, r0, 0, TAU, true);
  g.fillStyle = color;
  g.fill();
}

export function roundBox(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/** Encolhe a fonte até o texto caber em `max`; devolve o tamanho que ficou e deixa a fonte pronta no contexto. */
export function fitText(g: CanvasRenderingContext2D, text: string, font: (size: number) => string, size: number, max: number, min = size * 0.55): number {
  let s = size;
  for (; s > min; s -= size * 0.04) {
    g.font = font(s);
    if (g.measureText(text).width <= max) break;
  }
  g.font = font(s);
  return s;
}

export interface ShadowOptions {
  blur?: number;
  dy?: number;
  alpha?: number;
  margin?: number;
}

/** Sombra macia de uma forma, numa camada parada embaixo do objeto. */
export function shadow(w: number, h: number, k: number, dpr: number, shape: (g: CanvasRenderingContext2D) => void, { blur = 4, dy = 4.5, alpha = 0.42, margin = 14 }: ShadowOptions = {}): HTMLCanvasElement {
  const c = layer(
    w + 2 * margin,
    h + 2 * margin,
    k,
    dpr,
    (g) => {
      g.filter = `blur(${(blur * k * dpr).toFixed(1)}px)`;
      g.translate(margin, margin);
      g.fillStyle = `rgba(0,0,0,${alpha})`;
      shape(g);
      g.fill();
    },
    "flat-shadow",
  );
  return place(c, -margin, -margin + dy, k);
}
