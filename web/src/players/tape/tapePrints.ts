// O que é impresso na fita, como no mockup aprovado: a etiqueta de papel, a serigrafia no plástico e o relevo
// moldado. Desenhado em canvas 2D (OffscreenCanvas: vale no worker de desenho e na página), em milímetros.
// Os dois lados são a mesma música; no lado B as cores se invertem.
import { Path, type Shape } from "three";
import { cssColor as css, type RGB, type TapeModel, type TapeTheme } from "../palette";
import { rect, roundPolygon } from "../three/geometry";
import { TAPE } from "./tapeGeometry";

export type Side = "A" | "B";

/** A música como sai na etiqueta. */
export interface TapeSong {
  title: string;
  artist: string;
  /** número na fila (a série TP-008) */
  track: number;
  /** segundos */
  duration: number;
  /** "MP3 · 249 kbps" */
  format: string;
}

/** Pixels por milímetro de cada impresso: etiqueta, serigrafia e relevo (os do mockup). */
export const PRINT_K = { label: 26, homemade: 24, print: 27, relief: 22 } as const;

type Ctx = OffscreenCanvasRenderingContext2D;

function canvas(w: number, h: number, k: number): [OffscreenCanvas, Ctx] {
  const c = new OffscreenCanvas(Math.round(w * k), Math.round(h * k));
  // desenhado na CPU do worker: na GPU, estas imagens disputavam a GPU com a tela inteira na abertura (o relevo
  // chegou a parar tudo por 1,5 s); aqui só o worker trabalha, e a imagem é a mesma
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.scale(k, k);
  g.textBaseline = "alphabetic";
  return [c, g];
}

/** Ruído repetível: a mesma música tem sempre a mesma fita. */
export function seeded(seed: string): () => number {
  let a = 2166136261;
  for (const ch of seed) a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mix = (a: RGB, b: RGB, t: number): RGB => a.map((x, i) => x + (b[i] - x) * t) as RGB;
const sans = (w: number, s: number) => `${w} ${s}px "Geist Variable", sans-serif`;
const narrow = (w: number, s: number) => `${w} ${s}px "Archivo Narrow", sans-serif`;
const mono = (w: number, s: number) => `${w} ${s}px "Space Mono", monospace`;
const spacing = (g: Ctx, v: number) => {
  g.letterSpacing = `${v}px`;
};
// letra japonesa, chinesa e coreana ocupa mais altura
const cjk = (t: string) => /[぀-ヿ㐀-鿿가-힯＀-￯]/.test(t);

/** O maior tamanho (até `size`) em que o texto cabe em `max` mm. */
function fit(g: Ctx, txt: string, font: (s: number) => string, size: number, max: number, min = size * 0.5): number {
  if (cjk(txt)) {
    size *= 0.72;
    min *= 0.72;
  }
  let s = size;
  for (; s > min; s -= size * 0.03) {
    g.font = font(s);
    if (g.measureText(txt).width <= max) break;
  }
  return s;
}

function line(g: Ctx, x0: number, y0: number, x1: number, y1: number, w = 0.12) {
  g.lineWidth = w;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

/** Papel envelhecido: fibras, manchas leves e as bordas mais escuras. */
function oldPaper(g: Ctx, w: number, h: number, color: RGB, r: () => number, strength = 1) {
  g.fillStyle = css(color);
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < w * h * 1.6; i++) {
    g.fillStyle = `rgba(${r() > 0.5 ? "255,250,235" : "70,50,25"},${0.035 * r() * strength})`;
    const a = r() * Math.PI;
    const x = r() * w;
    const y = r() * h;
    const l = 0.3 + r() * 1.5;
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.fillRect(0, 0, l, 0.05);
    g.restore();
  }
  for (let i = 0; i < 7; i++) {
    const x = r() * w;
    const y = r() * h;
    const q = 4 + r() * 14;
    const m = g.createRadialGradient(x, y, 0, x, y, q);
    m.addColorStop(0, `rgba(110,78,35,${0.05 * strength * r()})`);
    m.addColorStop(1, "rgba(110,78,35,0)");
    g.fillStyle = m;
    g.fillRect(0, 0, w, h);
  }
  const b = g.createLinearGradient(0, 0, 0, h);
  b.addColorStop(0, "rgba(60,40,10,.06)");
  b.addColorStop(0.08, "rgba(60,40,10,0)");
  b.addColorStop(0.93, "rgba(60,40,10,0)");
  b.addColorStop(1, "rgba(60,40,10,.08)");
  g.fillStyle = b;
  g.fillRect(0, 0, w, h);
}

/** Código de barras de mentira. */
function bars(g: Ctx, x: number, y: number, w: number, h: number, r: () => number) {
  let p = x;
  while (p < x + w) {
    const a = 0.12 + r() * 0.34;
    g.fillRect(p, y, Math.min(a, x + w - p), h);
    p += a + 0.12 + r() * 0.3;
  }
}

const serial = (m: TapeSong) => `TP-${String(Math.max(0, Math.round(m.track)) % 1000).padStart(3, "0")}`;
const minutes = (m: TapeSong) => {
  const s = Math.max(0, Math.round(m.duration));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** A etiqueta de papel: a imagem, o contorno do papel, a caixa dele (mm) e o quanto ele é fosco. */
export interface Label {
  canvas: OffscreenCanvas;
  shape: Shape;
  box: [number, number, number, number];
  rough: number;
}

/** A etiqueta de papel do lado `side` (a fumê não tem: tudo nela é serigrafia). */
export function label(model: TapeModel, m: TapeSong, theme: TapeTheme, side: Side = "A", scale = 1): Label | null {
  const r = seeded(m.title + MOCK_NAME[model] + side);
  let t = theme;
  if (model === "crystal") {
    const w = 88.4;
    const h = 14.6;
    const y0 = TAPE.yb(60.6) - h;
    const [c, g] = canvas(w, h, PRINT_K.label * scale);
    if (side === "B") t = { ...t, paper: t.ink, ink: t.paper };
    oldPaper(g, w, h, t.paper, r);
    g.fillStyle = css(t.ink);
    g.strokeStyle = css(t.ink);
    // título em letra de mão impressa
    const s = fit(g, m.title, (q) => `400 ${q}px "Yellowtail"`, 9.6, 42);
    g.save();
    g.translate(3.6, 9.7);
    g.rotate(-0.045);
    g.fillStyle = css(mix(t.ink, t.paper, 0.72));
    g.font = `400 ${s}px "Yellowtail"`;
    g.fillText(m.title, 0.35, 0.35);
    g.fillStyle = css(t.ink);
    g.fillText(m.title, 0, 0);
    g.restore();
    // linhas e dados
    line(g, 48.5, 2.6, 48.5, 12.1, 0.14);
    g.font = narrow(700, 1.75);
    spacing(g, 0.28);
    g.fillText(m.artist.toUpperCase(), 50.2, 4.2);
    spacing(g, 0.05);
    g.font = mono(700, 1.22);
    g.fillText(`${serial(m)}   ${minutes(m)}   ${m.format}`, 50.2, 6.35);
    for (const y of [8.2, 10.0, 11.8]) {
      g.strokeStyle = css(mix(t.ink, t.paper, 0.35));
      line(g, 50.2, y, 78.2, y, 0.09);
    }
    g.fillStyle = css(t.ink);
    g.font = mono(700, 0.82);
    spacing(g, 0.02);
    g.fillText("NR ▢ SIM ▢ NÃO    DATA", 50.2, 13.3);
    // lado
    g.fillStyle = css(t.ink2);
    g.beginPath();
    g.arc(83.2, 5.3, 2.75, 0, 7);
    g.fill();
    g.fillStyle = css(t.paper);
    g.font = sans(800, 4);
    spacing(g, 0);
    g.textAlign = "center";
    g.fillText(side, 83.2, 6.75);
    g.fillStyle = css(t.ink);
    g.font = narrow(700, 1.15);
    spacing(g, 0.14);
    g.fillText("LADO", 83.2, 10.1);
    g.textAlign = "left";
    g.fillStyle = css(t.ink);
    bars(g, 80.4, 11.2, 5.6, 1.7, r);
    // fios de cima e de baixo
    g.fillStyle = css(t.ink);
    g.fillRect(0, 0.75, w, 0.34);
    g.fillStyle = css(t.ink2);
    g.fillRect(0, 1.32, w, 0.14);
    return { canvas: c, shape: rect(w, h, 1.1, 0, y0 + h / 2), box: [-w / 2, y0, w, h], rough: 0.62 };
  }
  if (model === "neon") {
    const w = 90.4;
    const h = 15.4;
    const y0 = TAPE.yb(61.3) - h;
    const [c, g] = canvas(w, h, PRINT_K.label * scale);
    if (side === "B") t = { ...t, paper: t.ink2, ink: t.paper, ink2: mix(t.ink, t.ink2, 0.35) };
    g.fillStyle = css(t.paper);
    g.fillRect(0, 0, w, h);
    const b = g.createLinearGradient(0, 0, w, 0);
    b.addColorStop(0, "rgba(255,255,255,.07)");
    b.addColorStop(1, "rgba(0,0,0,.05)");
    g.fillStyle = b;
    g.fillRect(0, 0, w, h);
    g.fillStyle = css(t.ink);
    // o título como um logotipo esticado
    const T = m.title.toUpperCase();
    g.save();
    g.translate(21.5, 9.95);
    g.scale(1, 1.5);
    fit(g, T, (q) => sans(900, q), 6.4, 44);
    spacing(g, -0.18);
    g.lineJoin = "round";
    g.strokeStyle = css(t.ink2);
    g.lineWidth = 0.5;
    g.strokeText(T, 0.28, 0.2);
    g.fillStyle = css(t.ink2);
    g.fillText(T, 0.28, 0.2);
    g.fillStyle = css(t.ink);
    g.fillText(T, 0, 0);
    g.restore();
    g.font = narrow(700, 1.7);
    spacing(g, 0.42);
    g.fillText(m.artist.toUpperCase(), 21.6, 13.1);
    // bloco da esquerda
    g.fillRect(2.2, 2.2, 8.8, 5.6);
    g.fillStyle = css(t.paper);
    g.font = sans(900, 5);
    spacing(g, -0.25);
    g.fillText("TP", 3.2, 6.8);
    g.fillStyle = css(t.ink);
    g.font = mono(700, 1.15);
    spacing(g, 0);
    g.fillText("HI-TECH", 2.2, 9.6);
    bars(g, 2.2, 10.5, 8.8, 2.7, r);
    g.save();
    g.translate(13.4, 13.2);
    g.rotate(-Math.PI / 2);
    g.font = mono(700, 1.05);
    g.fillText(`${serial(m)} · 2026`, 0, 0);
    g.fillText("ALTA POSIÇÃO", 0, 1.7);
    g.restore();
    g.strokeStyle = css(t.ink);
    line(g, 17.3, 2.2, 17.3, 13.2, 0.16);
    // direita: lado, tempo e setas
    g.font = sans(900, 8.4);
    spacing(g, 0);
    g.textAlign = "center";
    g.fillText(side, 72.7, 8.6);
    g.textAlign = "left";
    g.font = mono(700, 1.5);
    g.fillText(minutes(m), 78, 4.1);
    g.font = mono(700, 1.1);
    g.fillText(m.format, 78, 6.2);
    g.fillText("70 µs EQ", 78, 8.0);
    for (let i = 0; i < 5; i++) {
      g.globalAlpha = 1 - i * 0.17;
      g.beginPath();
      g.moveTo(78 + i * 1.9, 10.2);
      g.lineTo(79.5 + i * 1.9, 11.65);
      g.lineTo(78 + i * 1.9, 13.1);
      g.closePath();
      g.fill();
    }
    g.globalAlpha = 1;
    g.fillStyle = css(t.ink2);
    g.fillRect(67.2, 10.4, 9.6, 2.7);
    g.fillStyle = css(t.paper);
    g.font = narrow(700, 1.75);
    spacing(g, 0.2);
    g.textAlign = "center";
    g.fillText("ESTÉREO", 72.1, 12.4);
    g.textAlign = "left";
    spacing(g, 0);
    const y1 = y0 + h;
    const shape = roundPolygon(
      [
        [-w / 2, y0 + 2.6],
        [-w / 2 + 2.6, y0],
        [-16, y0],
        [-14.6, y0 + 1.3],
        [14.6, y0 + 1.3],
        [16, y0],
        [w / 2 - 2.6, y0],
        [w / 2, y0 + 2.6],
        [w / 2, y1],
        [-w / 2, y1],
      ],
      0.8,
    );
    return { canvas: c, shape, box: [-w / 2, y0, w, h], rough: 0.34 };
  }
  if (model === "homemade") {
    const w = 91.1;
    const y0 = TAPE.yb(16.9);
    const h = TAPE.yb(59.6) - y0; // a área máxima da figura 6
    const [c, g] = canvas(w, h, PRINT_K.homemade * scale);
    if (side === "B") t = { ...t, paper: mix(t.paper, t.f3, 0.42), f1: t.f3, f3: t.f1 };
    oldPaper(g, w, h, t.paper, r, 1.7);
    const stripeY = h - 11.6;
    [t.f1, t.f2, t.f3].forEach((f, i) => {
      g.fillStyle = css(f);
      g.fillRect(0, stripeY + i * 2.15, w, 1.95);
    });
    g.fillStyle = css(t.f1);
    g.fillRect(0, 12.15, w, 0.5);
    g.fillStyle = css(t.f2);
    g.fillRect(0, 12.95, w, 0.22);
    // pauta
    g.strokeStyle = "rgba(60,70,100,.38)";
    for (const y of [5.6, 10.4]) line(g, 12.5, y, w - 3, y, 0.1);
    g.fillStyle = css(t.ink);
    g.font = sans(850, 8.2);
    g.fillText(side, 3.2, 9.6);
    g.font = narrow(700, 1.05);
    spacing(g, 0.16);
    g.fillText("LADO", 3.3, 11.4);
    spacing(g, 0);
    // letra de mão, com a caneta falhando um pouco
    const hand = (txt: string, x: number, y: number, size: number, max: number, ang: number, family = "Caveat", weight = 700) => {
      const s = fit(g, txt, (q) => `${weight} ${q}px "${family}"`, size, max);
      g.save();
      g.translate(x, y);
      g.rotate(ang);
      let p = 0;
      g.font = `${weight} ${s}px "${family}"`;
      for (const ch of txt) {
        g.save();
        g.translate(p, (r() - 0.5) * size * 0.05);
        g.rotate((r() - 0.5) * 0.06);
        g.globalAlpha = 0.82 + r() * 0.18;
        g.fillText(ch, 0, 0);
        g.restore();
        p += g.measureText(ch).width;
      }
      g.restore();
    };
    g.fillStyle = css(t.ink);
    hand(m.title, 13.4, 5.15, 6, 50, -0.012);
    hand(m.artist, 13.6, 9.9, 4.9, 44, 0.004, "Caveat", 600);
    g.fillStyle = css(t.f1);
    hand(minutes(m), 75.5, 5.2, 5.2, 14, -0.05);
    g.fillStyle = css(t.ink);
    hand("gravada em 12/26", 63.5, 9.9, 3.9, 25, 0.02, "Caveat", 500);
    // rodapé
    g.fillStyle = css(t.ink);
    g.font = sans(800, 2.5);
    spacing(g, -0.04);
    g.fillText("TRACKPORT", 3.2, h - 2.0);
    spacing(g, 0.06);
    g.font = mono(400, 1.05);
    g.fillText("TIPO II · ALTA POSIÇÃO · 70 µs EQ", 20.2, h - 2.25);
    g.textAlign = "right";
    g.font = sans(800, 2.5);
    g.fillText(serial(m), w - 3.2, h - 2.0);
    g.textAlign = "left";
    const shape = rect(w, h, 1.6, 0, y0 + h / 2);
    shape.holes.push(rect(66, 19.2, 9.4, 0, TAPE.HUB_Y, Path));
    return { canvas: c, shape, box: [-w / 2, y0, w, h], rough: 0.68 };
  }
  return null;
}

/** Os nomes dos estilos no mockup: entram na semente do ruído, para o papel sair igual ao das fotos aprovadas. */
const MOCK_NAME: Record<TapeModel, string> = { crystal: "cristal", smoke: "fume", neon: "neon", homemade: "memoria" };

/** A serigrafia direto no plástico (a face inteira da fita, com transparência). */
export function screenPrint(model: TapeModel, m: TapeSong, t: TapeTheme, side: Side = "A", scale = 1): OffscreenCanvas {
  const [c, g] = canvas(TAPE.W, TAPE.H, PRINT_K.print * scale);
  const X = (x: number) => x + TAPE.W / 2;
  const Y = (y: number) => TAPE.H / 2 - y;
  const ink = css(t.print);
  const r = seeded(m.title + "s");
  g.fillStyle = ink;
  g.strokeStyle = ink;
  const ringArc = (s: number, r0: number, a0: number, a1: number, w: number) => {
    g.lineWidth = w;
    g.beginPath();
    g.arc(X(s * TAPE.HUB_X), Y(TAPE.HUB_Y), r0, (a0 * Math.PI) / 180, (a1 * Math.PI) / 180);
    g.stroke();
  };
  // escala de fita na janela
  g.font = mono(700, 1.05);
  g.textAlign = "center";
  for (let i = 0; i <= 20; i++) {
    const x = -7.8 + i * 0.78;
    const l = i % 5 === 0 ? 2.1 : 1.1;
    g.globalAlpha = i % 5 === 0 ? 1 : 0.75;
    line(g, X(x), Y(TAPE.HUB_Y - 5.1), X(x), Y(TAPE.HUB_Y - 5.1 + l), 0.13);
  }
  g.globalAlpha = 1;
  ["90", "45", "0", "45", "90"].forEach((n, i) => g.fillText(n, X(-7.0 + i * 3.5), Y(TAPE.HUB_Y - 2.0)));
  g.textAlign = "left";
  // trapézio
  const b = -20.6;
  g.font = narrow(700, 1.5);
  spacing(g, 0.34);
  g.textAlign = "center";
  g.fillText("TRACKPORT", X(-17.2), Y(b - 0.2));
  spacing(g, 0);
  g.font = mono(400, 0.95);
  g.fillText("CÓDIGO ABERTO · MIT", X(17.6), Y(b));
  g.textAlign = "left";
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(X(s * 6.2), Y(b + 1.1));
    g.lineTo(X(s * 8.4), Y(b + 0.35));
    g.lineTo(X(s * 6.2), Y(b - 0.4));
    g.closePath();
    g.fill();
  }
  if (model === "crystal") {
    g.font = mono(400, 1.1);
    g.save();
    g.translate(X(-48.1), Y(-9));
    g.rotate(-Math.PI / 2);
    g.globalAlpha = 0.85;
    g.fillText("POSIÇÃO IEC TIPO II", 0, 0);
    g.restore();
    g.save();
    g.translate(X(48.1), Y(8));
    g.rotate(Math.PI / 2);
    g.fillText(`${serial(m)} · FEITA NO BRASIL`, 0, 0);
    g.restore();
    for (const s of [-1, 1]) ringArc(s, 9.0, s < 0 ? 120 : -60, s < 0 ? 240 : 60, 0.14);
  }
  if (model === "smoke") {
    // tudo em tinta metálica, como nas fitas pretas dos anos 90
    const B = side === "B";
    if (B) {
      g.fillRect(X(-44.4), Y(29.3), 88.8, 12.6);
      g.strokeStyle = g.fillStyle = css(mix(t.print, [0.05, 0.05, 0.06], 0.9));
    }
    const T = m.title.toUpperCase();
    const s = fit(g, T, (q) => sans(850, q), 6.1, 56);
    g.font = sans(850, s);
    spacing(g, -0.1);
    g.fillText(T, X(-42.6), Y(22.7));
    spacing(g, 0);
    g.font = narrow(700, 2.05);
    spacing(g, 0.5);
    g.fillText(m.artist.toUpperCase(), X(-42.4), Y(18.9));
    spacing(g, 0);
    if (!B) {
      line(g, X(-42.6), Y(29.3), X(42.6), Y(29.3), 0.16);
      line(g, X(-42.6), Y(16.9), X(-22), Y(16.9), 0.16);
      line(g, X(22), Y(16.9), X(42.6), Y(16.9), 0.16);
    }
    g.textAlign = "right";
    g.font = sans(900, 8.4);
    g.fillText(side, X(42.6), Y(21.4));
    g.font = mono(700, 1.5);
    g.fillText(minutes(m), X(34), Y(26.3));
    g.font = mono(400, 1.15);
    g.fillText(m.format, X(34), Y(24.1));
    g.fillText(serial(m), X(34), Y(22.1));
    g.textAlign = "left";
    g.strokeStyle = g.fillStyle = ink;
    for (const q of [-1, 1]) {
      ringArc(q, 8.6, 0, 360, 0.2);
      const to = B ? 32 : 60;
      ringArc(q, 25.2, q < 0 ? 110 : -to, q < 0 ? 180 + to : 70, 0.12);
      for (let i = 0; i < 24; i++) {
        const a = (i * 15 * Math.PI) / 180;
        const l = i % 6 ? 0.55 : 1.15;
        line(g, X(q * TAPE.HUB_X) + Math.cos(a) * 9.1, Y(TAPE.HUB_Y) + Math.sin(a) * 9.1, X(q * TAPE.HUB_X) + Math.cos(a) * (9.1 + l), Y(TAPE.HUB_Y) + Math.sin(a) * (9.1 + l), 0.15);
      }
    }
    g.save();
    g.translate(X(-47.4), Y(-12));
    g.rotate(-Math.PI / 2);
    g.font = narrow(700, 1.9);
    spacing(g, 0.6);
    g.fillText("ALTA POSIÇÃO", 0, 0);
    spacing(g, 0);
    g.restore();
    g.save();
    g.translate(X(46.9), Y(13));
    g.rotate(Math.PI / 2);
    bars(g, 0, 0, 11, 2.0, r);
    g.restore();
    g.lineWidth = 0.15;
    g.strokeRect(X(-42.6), Y(-12.2), 8.4, 2.7);
    g.font = narrow(700, 1.7);
    g.fillText("TIPO II", X(-41.2), Y(-14.1));
    g.textAlign = "right";
    g.font = mono(400, 1.05);
    g.fillText("GRAVAÇÃO ESTÉREO", X(42.6), Y(-13.0));
    g.fillText("135 m / 443 pés", X(42.6), Y(-14.6));
    g.textAlign = "left";
  }
  if (model === "neon") {
    g.globalAlpha = 0.9;
    g.font = mono(400, 1.15);
    g.textAlign = "center";
    g.fillText("POSIÇÃO ULTRA ALTA · 70 µs EQ", X(0), Y(-12.6));
    g.textAlign = "left";
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) line(g, X(s * (46.4 + i * 0.7)), Y(-6), X(s * (46.4 + i * 0.7)), Y(-12 + i * 1.2), 0.2);
  }
  return c;
}

/** O relevo moldado no plástico (cinza 50% = liso): riscos de uso, a letra do lado, setas e frisos de pega. */
export function relief(side: Side = "A", scale = 1): OffscreenCanvas {
  const k = PRINT_K.relief * scale;
  const [c, g] = canvas(TAPE.W, TAPE.H, k);
  const r = seeded("molde" + side);
  g.fillStyle = "#808080";
  g.fillRect(0, 0, TAPE.W, TAPE.H);
  g.lineCap = "round";
  for (let i = 0; i < 130; i++) {
    const v = r() > 0.5 ? 255 : 0;
    g.strokeStyle = `rgba(${v},${v},${v},${0.04 + r() * 0.11})`;
    const x = r() * TAPE.W;
    const y = r() * TAPE.H;
    const a = r() * 6.3;
    const l = 1.5 + r() * 11;
    g.lineWidth = 0.05;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + r(), y + Math.sin(a) * l * 0.5 + r(), x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // as marcas vão numa camada desfocada de uma vez: o desfoque por peça refazia a imagem inteira a cada uma
  // (~50 vezes, 7,9 s por lado no celular); o resultado é o mesmo (só onde a seta encosta na ponta muda até 2 níveis)
  const [layer, h] = canvas(TAPE.W, TAPE.H, k);
  reliefMarks(h, side);
  // o desfoque do filtro é em pixels da imagem, não segue a escala: sem escala, a camada cai pixel a pixel
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.filter = `blur(${1.2 * scale}px)`;
  g.drawImage(layer, 0, 0);
  g.restore();
  return c;
}

/** A letra do lado, as setas do sentido e os frisos de pega, em branco. */
function reliefMarks(g: Ctx, side: Side): void {
  const X = (x: number) => x + TAPE.W / 2;
  const Y = (y: number) => TAPE.H / 2 - y;
  g.fillStyle = g.strokeStyle = "#fff";
  g.font = sans(800, 4.4);
  g.fillText(side, X(-47.9), Y(17.6));
  g.fillText(side, X(44.9), Y(17.6));
  // setas do sentido
  for (const s of [-1, 1]) {
    g.lineWidth = 0.35;
    g.beginPath();
    g.moveTo(X(s * 47.2), Y(-2));
    g.lineTo(X(s * 47.2), Y(-10));
    g.stroke();
    g.beginPath();
    g.moveTo(X(s * 47.2 - 0.9), Y(s < 0 ? -9 : -3));
    g.lineTo(X(s * 47.2), Y(s < 0 ? -10.6 : -1.4));
    g.lineTo(X(s * 47.2 + 0.9), Y(s < 0 ? -9 : -3));
    g.fill();
  }
  // frisos de pega
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) g.fillRect(X(s * 48.7) - 0.5, Y(13 - i * 1.15), 1.0, 0.5);
  for (let i = 0; i < 15; i++) {
    g.fillRect(X(-29 + i * 1.05), Y(-30.4), 0.5, 1.0);
    g.fillRect(X(14.3 + i * 1.05), Y(-30.4), 0.5, 1.0);
  }
}

/** Quantos texels tem a linha de ruído das voltas do bolo de fita. */
export const TURNS_SIZE = 2048;

/** Ruído fino radial do bolo de fita (uma linha que se repete): voltas finas, médias e grossas. */
export function turnsData(): Uint8Array {
  const n = TURNS_SIZE;
  const d = new Uint8Array(n * 4);
  const r = seeded("voltas");
  let a = 0;
  for (let i = 0; i < n; i++) {
    a = a * 0.72 + (r() - 0.5) * 0.9;
    const jump = r() > 0.985 ? (r() - 0.5) * 2.2 : 0;
    d[i * 4] = Math.max(0, Math.min(255, 128 + a * 90 + jump * 60));
    d[i * 4 + 1] = 128 + (r() - 0.5) * 190;
    d[i * 4 + 2] = r() > 0.94 ? 255 : 90 + r() * 70;
    d[i * 4 + 3] = 255;
  }
  return d;
}

/** O título como vai na etiqueta: sem "(feat. …)". */
export function shortTitle(title: string): string {
  return title.replace(/\s*[([](?:feat|ft|com|part)\.?\s[^)\]]*[)\]]/gi, "").trim() || title;
}

