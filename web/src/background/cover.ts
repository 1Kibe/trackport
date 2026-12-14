// A capa da música como fundo: a paleta tirada dela, o quanto ela é clara (para a camada de leitura)
// e o envio dela como imagem 512×512 para a seda. A conta da paleta é a do mockup aprovado.
import type { Rgb } from "./color";
import type { Four } from "./palette";
import { lightVeilFor, MAX_LIGHT_VEIL, MAX_VEIL, veilFor } from "./readability";
import type { ShaderPalette } from "./store";

/** Lado da imagem que vai para a placa de vídeo. */
export const COVER_SIZE = 512;
/** Lado da amostra de onde saem a paleta e o brilho. */
const SAMPLE = 64;

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * As 4 cores da seda tiradas de uma amostra RGBA (0 a 255), do mais escuro ao mais claro: as cores
 * vivas pesam mais, e cada uma tem de ser diferente das já escolhidas (a exigência cai até aceitar
 * qualquer uma). Depois cada posição ganha o papel da seda: Base bem escura, Onda, Transição e Brilho.
 */
export function extractPalette(rgba: ArrayLike<number>): Four<Rgb> {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number; w: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    const sat = mx ? (mx - mn) / mx : 0;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0, w: 0 };
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    e.w += 0.25 + sat;
    buckets.set(key, e);
  }
  const list = [...buckets.values()]
    .map((e) => ({ rgb: [e.r / e.n / 255, e.g / e.n / 255, e.b / e.n / 255] as Rgb, w: e.w }))
    .sort((a, b) => b.w - a.w);
  const picks: Rgb[] = [];
  for (const need of [0.35, 0.22, 0.12, 0]) {
    const found = list.find((e) => picks.every((p) => dist(p, e.rgb) > need));
    if (found) picks.push(found.rgb);
    if (picks.length >= 4) break;
  }
  while (picks.length < 4) picks.push(picks[picks.length - 1] ?? [0.5, 0.5, 0.5]);
  picks.sort((a, b) => luma(...a) - luma(...b));
  const mul = (c: Rgb, k: number): Rgb => [Math.min(1, c[0] * k), Math.min(1, c[1] * k), Math.min(1, c[2] * k)];
  const lift = (c: Rgb, k: number): Rgb => [c[0] + (1 - c[0]) * k, c[1] + (1 - c[1]) * k, c[2] + (1 - c[2]) * k];
  return [mul(picks[0], 0.1), mul(picks[1], 0.42), mul(picks[2], 0.85), lift(picks[3], 0.18)];
}

/** O quanto a capa é clara (percentil 70 da luminância, 0 a 1): os pontos claros é que atrapalham a leitura. */
export function coverBrightness(rgba: ArrayLike<number>): number {
  const values: number[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4) values.push(luma(rgba[i], rgba[i + 1], rgba[i + 2]) / 255);
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * 0.7))];
}

/** A paleta da capa nos dois temas (só o escuro aparece, mas os dois valem) e sem os tons extras da Original. */
export function toShaderPalette(colors: Four<Rgb>): ShaderPalette {
  const pack = () => {
    const out = new Float32Array(16);
    colors.forEach((rgb, i) => out.set(rgb, i * 4));
    return out;
  };
  return { dark: pack(), light: pack(), tint: new Float32Array(2) };
}

/** Mistura duas paletas (t de 0 a 1): a troca suave de uma música para a outra no modo Cores da capa. */
export function lerpPalette(a: ShaderPalette, b: ShaderPalette, t: number): ShaderPalette {
  const mix = (x: Float32Array, y: Float32Array) => x.map((v, i) => v + (y[i] - v) * t);
  return { dark: mix(a.dark, b.dark), light: mix(a.light, b.light), tint: mix(a.tint, b.tint) };
}

/** Suave de 0 a 1 entre `from` e `to` (a mesma curva do smoothstep do shader). */
function smooth(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * Quanto a luz da seda multiplica a capa nos pontos claros, na intensidade dada (silk.wgsl: até 80% é
 * 0,22 + 1,25 * sombra; de 80% a 100% passa, aos poucos, para 0,85 + 0,3 * sombra, quase a capa pura).
 * A luz típica, a que o texto enfrenta na maior parte da tela, vale 1,0 até 80% e chega a 1,04 em 100%.
 */
export const LIT_PEAK = 1.0;
export const LIT_PEAK_PURE = 0.85 + 0.3 * 0.62;
export const litPeak = (intensity: number) => LIT_PEAK + (LIT_PEAK_PURE - LIT_PEAK) * smooth(0.8, 1, intensity);
export const LIT_GLOW = 0.0;
const DEFAULT_SILK = 0.15;
/** O ponto mais escuro da seda padrão (a Base do escuro, #03041a, em luma). */
const DARK_SILK = 0.02;

/**
 * Quanto a camada de leitura escurece a seda para esta capa, nos painéis de vidro e atrás do texto
 * que fica direto sobre o fundo (`--music-veil`). Capa na seda: o ponto mais claro é a capa já
 * iluminada pela seda, e a intensidade mistura isso com a seda escura de sempre. Cores da capa: a
 * mais clara entre Transição e Brilho.
 */
export function coverVeil(c: { palette: Four<Rgb>; brightness: number }, mode: "palette" | "cover", intensity: number): number {
  let level: number;
  if (mode === "cover") {
    const q = Math.min(1, Math.max(0, intensity));
    const lit = Math.min(1, c.brightness * litPeak(q) + LIT_GLOW);
    level = DEFAULT_SILK + (lit - DEFAULT_SILK) * q;
  } else {
    level = Math.max(luma(...c.palette[2]), luma(...c.palette[3]));
  }
  const v = veilFor([level, level, level]);
  return Math.min(MAX_VEIL, Math.max(0, v));
}

/**
 * O leite da camada de leitura no tema claro (o vidro dos painéis clareia em vez de escurecer). O pior
 * ponto é o mais escuro da seda: a cor mais escura da capa, na sombra da seda (0,22, ver cover_light em
 * glass.wgsl), ou a seda escura de sempre quando a capa aparece pouco. Cores da capa: a mais escura.
 */
/** O leite no tema claro sobre a seda escura de sempre (fundo conforme a música ligado, sem capa). */
export const silkLightVeil = (): number => lightVeilFor([DARK_SILK, DARK_SILK, DARK_SILK]);

export function coverLightVeil(c: { palette: Four<Rgb> }, mode: "palette" | "cover"): number {
  const darkest = luma(...c.palette[0]);
  const level = mode === "cover" ? Math.min(DARK_SILK, darkest * 0.22) : darkest;
  const v = lightVeilFor([level, level, level]);
  return Math.min(MAX_LIGHT_VEIL, Math.max(0, v));
}

export interface Cover {
  /** imagem quadrada 512×512, recorte central da capa */
  canvas: HTMLCanvasElement;
  palette: Four<Rgb>;
  shader: ShaderPalette;
  brightness: number;
}

const cache = new Map<string, Cover>();
const CACHE_MAX = 3;

/**
 * A capa decodificada fora da thread principal: o arquivo vira ImageBitmap por um Blob (o navegador
 * decodifica numa thread própria). Desenhar um <img> recém-carregado num canvas decodificava o JPEG ali
 * mesmo: ~60 ms de página parada em cada troca de música no celular.
 */
export async function decodeCover(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error("capa não carregou");
  return createImageBitmap(await res.blob());
}

/** Esquece as capas prontas. Elas ficam na memória da GPU: se o celular a tira do app, apagam-se em silêncio. */
export const forgetCovers = () => cache.clear();

/** Baixa a capa (o navegador já a tem, do disco do player) e prepara a imagem e a paleta. */
export async function loadCover(url: string): Promise<Cover> {
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url);
    cache.set(url, hit);
    return hit;
  }
  const img = await decodeCover(url);
  try {
    const side = Math.min(img.width, img.height);
    if (!side) throw new Error("capa vazia");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = COVER_SIZE;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("sem canvas 2D");
    g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, COVER_SIZE, COVER_SIZE);
    const small = document.createElement("canvas");
    small.width = small.height = SAMPLE;
    const s = small.getContext("2d", { willReadFrequently: true });
    if (!s) throw new Error("sem canvas 2D");
    s.drawImage(canvas, 0, 0, SAMPLE, SAMPLE);
    const { data } = s.getImageData(0, 0, SAMPLE, SAMPLE);
    const palette = extractPalette(data);
    const cover: Cover = { canvas, palette, shader: toShaderPalette(palette), brightness: coverBrightness(data) };
    cache.set(url, cover);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return cover;
  } finally {
    img.close();
  }
}
