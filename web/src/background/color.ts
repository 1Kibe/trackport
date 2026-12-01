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

/** Luminância relativa do WCAG 2. */
export function luminance(rgb: Rgb): number {
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
}

/** Razão de contraste do WCAG 2, de 1 a 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
