// Contas de cor usadas pelo fundo: validação do código, conversão e contraste.

/** Vermelho, verde e azul de 0 a 1 (sRGB, como os shaders usam). */
export type Rgb = readonly [number, number, number];

const HEX = /^#[0-9a-f]{6}$/;
/** O que ainda pode virar um código enquanto a pessoa digita. */
const HEX_PREFIX = /^(#[0-9a-f]{0,6})?$/;
export const HEX_ERROR = "Use o formato #rrggbb, por exemplo #1a2b3c.";

/** Só `#rrggbb` vale; devolve em minúsculas, ou null. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toLowerCase();
  return HEX.test(code) ? code : null;
}

/** Aviso do campo de código. `finished`: a pessoa saiu do campo ou apertou Enter. */
export function hexDraftError(draft: string, finished: boolean): string | null {
  if (normalizeHex(draft)) return null;
  if (!finished && HEX_PREFIX.test(draft.trim().toLowerCase())) return null;
  return HEX_ERROR;
}

export function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function rgbToHex(rgb: Rgb): string {
  const byte = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Luminância relativa do WCAG 2. */
export function luminance(rgb: Rgb): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

/** Escurece, sem mudar o matiz (em luz linear), até a luminância ser no máximo `max`. */
export function scaleLuminance(rgb: Rgb, max: number): Rgb {
  const own = luminance(rgb);
  if (own <= max) return rgb;
  const k = max / own;
  return [toGamma(toLinear(rgb[0]) * k), toGamma(toLinear(rgb[1]) * k), toGamma(toLinear(rgb[2]) * k)];
}

/** Clareia, misturando com branco em luz linear, até a luminância ser no mínimo `min` (0 a 1). */
export function raiseLuminance(rgb: Rgb, min: number): Rgb {
  const own = luminance(rgb);
  if (own >= min) return rgb;
  const t = (min - own) / (1 - own); // a luminância da mistura cresce em linha reta até o branco (1)
  const lift = (v: number) => toGamma(toLinear(v) * (1 - t) + t);
  return [lift(rgb[0]), lift(rgb[1]), lift(rgb[2])];
}

/** Razão de contraste do WCAG 2, de 1 a 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
