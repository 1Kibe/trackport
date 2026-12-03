import { describe, expect, it } from "vitest";
import { contrast, type Rgb } from "./color";
import { coverBrightness, coverVeil, extractPalette, lerpPalette, toShaderPalette } from "./cover";
import { GLASS_HIGHLIGHT, MAX_VEIL, underShaderGlass, veilFor } from "./readability";

/** Pixels RGBA de uma imagem 8×8 em que cada pixel vem de `at(i)`. */
function image(at: (i: number) => Rgb, n = 64): Uint8ClampedArray {
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const [r, g, b] = at(i);
    out.set([r * 255, g * 255, b * 255, 255], i * 4);
  }
  return out;
}
const solid = (rgb: Rgb) => image(() => rgb);
const finite = (c: readonly Rgb[]) => c.every((rgb) => rgb.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
const lum = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

describe("veilFor", () => {
  it("preto não precisa de camada", () => {
    expect(veilFor([0, 0, 0])).toBe(0);
  });

  it("branco recebe camada, dentro do limite, e o texto mais apagado passa a ler", () => {
    const d = veilFor([1, 1, 1]);
    expect(d).toBeGreaterThan(0.3);
    expect(d).toBeLessThanOrEqual(MAX_VEIL);
    const under = underShaderGlass([1 - d, 1 - d, 1 - d], "dark", GLASS_HIGHLIGHT.strongest);
    const veil: Rgb = [10 / 255, 12 / 255, 34 / 255];
    const at = (k: number) => under[k] * 0.9 + veil[k] * 0.1;
    expect(contrast([0xbd / 255, 0xba / 255, 0xcd / 255], [at(0), at(1), at(2)])).toBeGreaterThanOrEqual(4.45);
  });

  it("cor mais clara nunca pede menos camada que uma mais escura", () => {
    let prev = 0;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const d = veilFor([v, v, v]);
      expect(d).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(d).toBeLessThanOrEqual(MAX_VEIL);
      prev = d;
    }
  });
});

describe("extractPalette", () => {
  it.each([
    ["toda preta", [0, 0, 0] as Rgb],
    ["toda branca", [1, 1, 1] as Rgb],
    ["de uma cor só", [0.8, 0.2, 0.3] as Rgb],
  ])("imagem %s dá 4 cores válidas", (_name, rgb) => {
    const p = extractPalette(solid(rgb));
    expect(p).toHaveLength(4);
    expect(finite(p)).toBe(true);
  });

  it("vem do mais escuro ao mais claro", () => {
    const p = extractPalette(image((i): Rgb => (i % 4 === 0 ? [0.9, 0.1, 0.1] : i % 4 === 1 ? [0.1, 0.8, 0.2] : i % 4 === 2 ? [0.2, 0.2, 0.9] : [0.95, 0.9, 0.3])));
    const l = p.map(lum);
    expect(l).toEqual([...l].sort((a, b) => a - b));
  });

  it("as cores de uma imagem de duas cores aparecem na paleta", () => {
    const p = extractPalette(image((i) => (i % 2 ? [0.9, 0.1, 0.1] : [0.1, 0.2, 0.9])));
    const redish = p.some((c) => c[0] > c[2] + 0.05);
    const bluish = p.some((c) => c[2] > c[0] + 0.02);
    expect(redish && bluish).toBe(true);
  });

  it("não quebra com poucos pixels nem vazia", () => {
    expect(finite(extractPalette(new Uint8ClampedArray(0)))).toBe(true);
    expect(finite(extractPalette(solid([0.5, 0.5, 0.5]).slice(0, 4)))).toBe(true);
  });
});

describe("coverBrightness", () => {
  it("preto é 0 e branco é 1", () => {
    expect(coverBrightness(solid([0, 0, 0]))).toBe(0);
    expect(coverBrightness(solid([1, 1, 1]))).toBeCloseTo(1, 2);
  });
  it("sem pixels: 0", () => {
    expect(coverBrightness(new Uint8ClampedArray(0))).toBe(0);
  });
});

describe("paletas", () => {
  const a = toShaderPalette([[0, 0, 0], [0.1, 0.1, 0.1], [0.2, 0.2, 0.2], [0.3, 0.3, 0.3]]);
  const b = toShaderPalette([[1, 1, 1], [0.9, 0.9, 0.9], [0.8, 0.8, 0.8], [0.7, 0.7, 0.7]]);

  it("a da capa vale nos dois temas e sem tons extras", () => {
    expect(Array.from(a.dark)).toEqual(Array.from(a.light));
    expect(Array.from(a.tint)).toEqual([0, 0]);
    expect(a.dark).toHaveLength(16);
  });

  it("lerpPalette: t=0 é a, t=1 é b, meio é a média", () => {
    expect(Array.from(lerpPalette(a, b, 0).dark)).toEqual(Array.from(a.dark));
    expect(Array.from(lerpPalette(a, b, 1).dark)).toEqual(Array.from(b.dark));
    expect(lerpPalette(a, b, 0.5).dark[0]).toBeCloseTo(0.5, 5);
  });
});

describe("coverVeil", () => {
  const dark = { palette: [[0, 0, 0], [0.05, 0.05, 0.05], [0.1, 0.1, 0.1], [0.2, 0.2, 0.2]] as const, brightness: 0.1 };
  const bright = { palette: [[0.1, 0.1, 0.1], [0.5, 0.5, 0.5], [0.9, 0.9, 0.9], [1, 1, 1]] as const, brightness: 0.95 };

  it("capa clara pede mais camada que escura, nos dois modos", () => {
    expect(coverVeil(bright, "cover", 0.8)).toBeGreaterThan(coverVeil(dark, "cover", 0.8));
    expect(coverVeil(bright, "palette", 0.8)).toBeGreaterThan(coverVeil(dark, "palette", 0.8));
  });

  it("intensidade menor pede menos camada na capa", () => {
    expect(coverVeil(bright, "cover", 0.2)).toBeLessThan(coverVeil(bright, "cover", 1));
  });

  it("fica sempre entre 0 e o máximo", () => {
    for (const c of [dark, bright])
      for (const mode of ["cover", "palette"] as const)
        for (const i of [0, 0.5, 1]) {
          const v = coverVeil(c, mode, i);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(MAX_VEIL);
        }
  });
});
