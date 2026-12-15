// O que o vinil desenha em canvas 2D (OffscreenCanvas, no worker de desenho ou na página): o ruído dos sulcos,
// o rótulo de uma cor com as letras e o número riscado à mão, e as escalas do braço. As medidas são as do
// mockup (disco.js e braco.js); os tamanhos de imagem seguem o tamanho que o toca-discos tem na tela do app.
import type { RGB } from "../palette";
import { cssColor } from "../palette";
import { LABEL_SPAN } from "./vinylShaders";

/**
 * O rótulo: 512 pixels para os 122 mm da imagem. No maior toca-discos do app (caixa de 470 px a 1,5x), o rótulo
 * ocupa uns 200 pixels de tela: a imagem tem mais de dois pixels por pixel (o mockup usava 1536 numa tela maior).
 */
export const LABEL_SIZE = 512;

/** O ruído dos sulcos: uma linha de 2048 pontos, com três escalas (r, g = passeio aleatório, b), repetida em 2 linhas. */
export const GROOVE_SIZE = 2048;

export function grooveData(): Uint8Array {
  const n = GROOVE_SIZE;
  const d = new Uint8Array(n * 4 * 2);
  let a = 0.5;
  let s = 7;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 4; k++) {
      if (k === 1) a += (0.5 - a) * 0.25 + (r() - 0.5) * 0.5;
      const v = k === 1 ? a : r();
      d[i * 4 + k] = d[(n + i) * 4 + k] = Math.max(0, Math.min(255, v * 255));
    }
  return d;
}

type Ctx = OffscreenCanvasRenderingContext2D;

let fiberCanvas: OffscreenCanvas | null = null;
/** A fibra do papel: ruído preto e branco quase transparente (a mesma semente do mockup). */
function fiber(): OffscreenCanvas {
  if (fiberCanvas) return fiberCanvas;
  const a = new OffscreenCanvas(256, 256);
  const b = a.getContext("2d")!;
  const im = b.createImageData(256, 256);
  let z = 3;
  for (let i = 0; i < im.data.length; i += 4) {
    z = (z * 16807) % 2147483647;
    const v = z / 2147483647;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v > 0.5 ? 255 : 0;
    im.data[i + 3] = Math.abs(v - 0.5) * 17;
  }
  b.putImageData(im, 0, 0);
  fiberCanvas = a;
  return a;
}

/** Número de prensa da música (o mesmo título dá sempre o mesmo). */
export function pressNumber(title: string): string {
  return `TP-${String([...title].reduce((a, x) => (a * 31 + (x.codePointAt(0) ?? 0)) % 9000, 7) + 1000)}-A1`;
}

/** O que se lê no rótulo. */
export interface VinylSong {
  title: string;
  artist: string;
}

/** O texto em volta do rótulo: título e artista em cima (até 72 letras). */
export function labelLine(song: VinylSong): string {
  const title = song.title.trim() || "Sem título";
  const artist = song.artist.trim() || "Artista desconhecido";
  return `${title.toUpperCase()}  ·  ${artist.toUpperCase()}`.slice(0, 72);
}

export const SIDE_LINE = "LADO A  ·  33⅓ RPM  ·  ESTÉREO  ·  TRACKPORT  ·  CÓDIGO ABERTO";

/** Texto em volta do furo, letra a letra; `below` lê por baixo. */
function ring(g: Ctx, k: number, text: string, radius: number, angle: number, font: string, below: boolean, gap = 0.3) {
  g.font = font;
  g.textAlign = "center";
  const chars = [...text];
  const widths = chars.map((x) => g.measureText(x).width + gap * k);
  const total = widths.reduce((a, b) => a + b, 0);
  let l = 0;
  for (const [i, x] of chars.entries()) {
    const a = (l + widths[i] / 2 - total / 2) / (radius * k);
    g.save();
    g.rotate(angle + (below ? -a : a));
    g.translate(0, (below ? 1 : -1) * radius * k);
    g.fillText(x, 0, 0);
    g.restore();
    l += widths[i];
  }
}

/**
 * O rótulo do meio: papel de uma cor (a do centro), com fibra, os anéis da prensa e a letra miúda em volta. Fora
 * dele, no alfa, o número riscado à mão no vinil (lido só pela transparência). `paper` e `ink` em sRGB.
 */
export function labelCanvas(song: VinylSong, paper: RGB, ink: RGB, n = LABEL_SIZE): OffscreenCanvas {
  const c = new OffscreenCanvas(n, n);
  const g = c.getContext("2d")!;
  const k = n / LABEL_SPAN;
  const mm = (x: number) => x * k;
  const font = (weight: number, size: number) => `${weight} ${size * k}px "Archivo Narrow", sans-serif`;
  g.translate(n / 2, n / 2);
  const disc = (radius: number, fill: string | CanvasGradient) => {
    g.beginPath();
    g.arc(0, 0, mm(radius), 0, 7);
    g.fillStyle = fill;
    g.fill();
  };
  disc(52, cssColor(paper));
  g.fillStyle = cssColor(ink);
  ring(g, k, labelLine(song), 46.4, 0, font(700, 2.35), false);
  ring(g, k, SIDE_LINE, 48.3, 0, font(700, 2.1), true);
  // papel tingido: fibra fina, tinta que não cobre por igual e o corte claro na borda. A fibra tem o tamanho do
  // mockup em milímetros (lá, um pixel de 1536 em 122 mm)
  const grain = k / (1536 / LABEL_SPAN);
  g.save();
  g.beginPath();
  g.arc(0, 0, mm(52), 0, 7);
  g.clip();
  for (const e of [1, 3.3, 17]) {
    g.save();
    g.rotate(e);
    g.scale(e * grain, e * 0.8 * grain);
    g.fillStyle = g.createPattern(fiber(), "repeat")!;
    g.fillRect(-n / grain, -n / grain, (2 * n) / grain, (2 * n) / grain);
    g.restore();
  }
  g.restore();
  g.strokeStyle = "rgba(255,255,255,.30)";
  g.lineWidth = mm(0.28);
  g.beginPath();
  g.arc(0, 0, mm(49.9), 0, 7);
  g.stroke();
  // anéis da prensa
  for (const [a, o] of [
    [17.2, 1],
    [36, 0.6],
  ])
    for (const [e, color] of [
      [0, `rgba(0,0,0,${0.24 * o})`],
      [0.42, `rgba(255,255,255,${0.2 * o})`],
    ] as const) {
      g.strokeStyle = color;
      g.lineWidth = mm(0.4);
      g.beginPath();
      g.arc(0, 0, mm(a + e), 0, 7);
      g.stroke();
    }
  // furo: papel gasto e amassado em volta
  const q = g.createRadialGradient(0, 0, mm(3.6), 0, 0, mm(6.2));
  q.addColorStop(0, "rgba(255,255,255,.34)");
  q.addColorStop(0.25, "rgba(255,255,255,.12)");
  q.addColorStop(1, "rgba(255,255,255,0)");
  disc(6.2, q);
  // riscado à mão perto do rótulo: letra trêmula
  g.fillStyle = "#fff";
  g.textAlign = "center";
  let s = 11;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647 - 0.5;
  const write = (text: string, angle: number, height: number) =>
    [...text].forEach((x, i) => {
      g.save();
      g.rotate(angle + i * 0.034 + r() * 0.005);
      g.translate(0, -mm(55.6) + r() * mm(0.35));
      g.rotate(r() * 0.14);
      g.font = font(500, height);
      g.fillText(x, 0, 0);
      g.restore();
    });
  write(pressNumber(song.title), 0.5, 2.5);
  write("33 EST", 3.5, 2.1);
  return c;
}

export interface ScaleSpec {
  /** risquinhos por volta (ou ao longo) */
  n: number;
  /** de quantos em quantos vem um risco maior, com número */
  major: number;
  numbers?: readonly string[];
  /** anel (risco do lado de fora para dentro) ou faixa (para envolver um cilindro) */
  ring: boolean;
  /** onde o anel acaba por dentro (0 a 1) */
  inner?: number;
}

/**
 * Escala branca sobre preto, como no braço do mockup (desenhada lá em 1024): aqui em `size` pixels de lado (a
 * faixa, `size` x `size` * 96/1024), com o mesmo desenho. 256 basta: o anel maior tem 58 mm, uns 95 pixels de
 * tela no maior toca-discos do app.
 */
export function scaleCanvas({ n, major, numbers, ring: isRing, inner = 0.6 }: ScaleSpec, size = 256): OffscreenCanvas {
  const c = new OffscreenCanvas(size, isRing ? size : Math.round((size * 96) / 1024));
  const g = c.getContext("2d")!;
  g.scale(size / 1024, size / 1024);
  g.fillStyle = "#111113";
  g.fillRect(0, 0, 1024, isRing ? 1024 : 96);
  g.fillStyle = g.strokeStyle = "#e9e6df";
  g.textAlign = "center";
  g.textBaseline = "middle";
  if (isRing) {
    g.translate(512, 512);
    for (let i = 0; i < n; i++) {
      const m = i % major === 0;
      g.save();
      g.rotate((i / n) * Math.PI * 2);
      g.fillRect(m ? -3.4 : -2, -508, m ? 6.8 : 4, 508 * (1 - inner) * (m ? 0.5 : 0.3));
      if (m && numbers) {
        g.font = `700 ${508 * (1 - inner) * 0.4}px "Archivo Narrow"`;
        g.fillText(numbers[(i / major) % numbers.length], 0, -508 * (inner + (1 - inner) * 0.26));
      }
      g.restore();
    }
  } else
    for (let i = 0; i < n; i++) {
      const m = i % major === 0;
      const x = ((i + 0.5) / n) * 1024;
      g.fillRect(x - (m ? 2.6 : 1.6), 0, m ? 5.2 : 3.2, m ? 40 : 24);
      if (m && numbers) {
        g.font = '700 44px "Archivo Narrow"';
        g.fillText(numbers[(i / major) % numbers.length], x, 70);
      }
    }
  return c;
}

/** O grão do metal escovado: cinza aleatório (a mesma semente do mockup). */
export function grainCanvas(): OffscreenCanvas {
  const c = new OffscreenCanvas(256, 256);
  const g = c.getContext("2d")!;
  const im = g.createImageData(256, 256);
  let q = 5;
  for (let i = 0; i < im.data.length; i += 4) {
    q = (q * 16807) % 2147483647;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = 96 + (q / 2147483647) * 120;
    im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c;
}
