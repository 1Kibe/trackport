import { describe, expect, it } from "vitest";
import { contrast, hexToRgb, type Rgb } from "./color";
import { coverBrightness, coverLightVeil, coverVeil, extractPalette, LIT_PEAK, LIT_PEAK_PURE, lerpPalette, litPeak, silkLightVeil, toShaderPalette } from "./cover";
import { GLASS_HIGHLIGHT, lightVeilFor, MAX_LIGHT_VEIL, MAX_VEIL, underShaderGlass, veilFor } from "./readability";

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

  it("até 80% a luz sobre a capa é a de sempre; de 80% a 100% cresce até a da capa quase pura", () => {
    expect(litPeak(0)).toBe(LIT_PEAK);
    expect(litPeak(0.8)).toBe(LIT_PEAK);
    expect(litPeak(0.9)).toBeGreaterThan(LIT_PEAK);
    expect(litPeak(0.9)).toBeLessThan(LIT_PEAK_PURE);
    expect(litPeak(1)).toBeCloseTo(LIT_PEAK_PURE, 10);
  });

  it("capa branca em 100%: o véu é o que o ponto mais claro (a capa quase pura) pede e o texto mais apagado lê a 4,5:1", () => {
    const white = { palette: [[0.9, 0.9, 0.9], [0.95, 0.95, 0.95], [0.98, 0.98, 0.98], [1, 1, 1]] as const, brightness: 0.97 };
    const lit = Math.min(1, white.brightness * LIT_PEAK_PURE);
    const v = coverVeil(white, "cover", 1);
    expect(v).toBeCloseTo(veilFor([lit, lit, lit]), 10);
    // um pouco menos de véu já não chega: ele é o mínimo
    expect(v).toBeGreaterThan(veilFor([lit * 0.9, lit * 0.9, lit * 0.9]));
    expect(v).toBeLessThanOrEqual(MAX_VEIL);
    // o --faint (#bdbacd) sobre o vidro do ponto mais claro, já com o véu, fica em 4,5:1 ou mais
    const g = underShaderGlass([lit * (1 - v), lit * (1 - v), lit * (1 - v)], "dark", GLASS_HIGHLIGHT.strongest);
    const veil: Rgb = [10 / 255, 12 / 255, 34 / 255];
    const seen: Rgb = [g[0] * 0.9 + veil[0] * 0.1, g[1] * 0.9 + veil[1] * 0.1, g[2] * 0.9 + veil[2] * 0.1];
    expect(contrast(hexToRgb("#bdbacd"), seen)).toBeGreaterThanOrEqual(4.5);
    // e de 80% a 100% o véu muda aos poucos, sem salto
    const steps = [0.8, 0.85, 0.9, 0.95, 1].map((i) => coverVeil(white, "cover", i));
    for (let i = 1; i < steps.length; i++) expect(Math.abs(steps[i] - steps[i - 1])).toBeLessThan(0.06);
  });

  it("sem capa (brilho 0) e na intensidade 0 o véu é o da seda padrão, não escurece capa nenhuma", () => {
    expect(coverVeil(dark, "cover", 0)).toBe(coverVeil(bright, "cover", 0));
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

describe("lightVeilFor (tema claro com o fundo conforme a música)", () => {
  /** O texto mais apagado do claro (#5e5870) sobre o vidro claro, com o leite `d` sobre a cor `c`. */
  const faintOn = (c: number, d: number) => {
    const g = underShaderGlass([c + (1 - c) * d, c + (1 - c) * d, c + (1 - c) * d], "light", 0);
    const seen: Rgb = [g[0] * 0.88 + 0.12, g[1] * 0.88 + 0.12, g[2] * 0.88 + 0.12];
    return contrast(hexToRgb("#5e5870"), seen);
  };

  it("branco não precisa de leite", () => {
    expect(lightVeilFor([1, 1, 1])).toBe(0);
  });

  it("preto recebe leite, dentro do limite, e o texto mais apagado lê a 4,5:1", () => {
    const d = lightVeilFor([0, 0, 0]);
    expect(d).toBeGreaterThan(0.5);
    expect(d).toBeLessThanOrEqual(MAX_LIGHT_VEIL);
    expect(faintOn(0, d)).toBeGreaterThanOrEqual(4.5);
    // um pouco menos já não chega: ele é o mínimo
    expect(faintOn(0, d - 0.02)).toBeLessThan(4.5);
  });

  it("cor mais escura nunca pede menos leite que uma mais clara", () => {
    let prev = MAX_LIGHT_VEIL;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const d = lightVeilFor([v, v, v]);
      expect(d).toBeLessThanOrEqual(prev + 1e-9);
      expect(d).toBeGreaterThanOrEqual(0);
      prev = d;
    }
  });
});

describe("coverLightVeil", () => {
  const dark = { palette: [[0, 0, 0], [0.05, 0.05, 0.05], [0.1, 0.1, 0.1], [0.2, 0.2, 0.2]] as const };
  const pale = { palette: [[0.7, 0.7, 0.7], [0.8, 0.8, 0.8], [0.9, 0.9, 0.9], [1, 1, 1]] as const };

  it("na capa o pior ponto é a sombra da seda: quase o mesmo leite para capa clara ou escura", () => {
    expect(coverLightVeil(pale, "cover")).toBeCloseTo(silkLightVeil(), 1);
    expect(coverLightVeil(dark, "cover")).toBeGreaterThanOrEqual(coverLightVeil(pale, "cover"));
  });

  it("nas cores da capa, uma combinação clara pede menos leite que uma escura", () => {
    expect(coverLightVeil(pale, "palette")).toBeLessThan(coverLightVeil(dark, "palette"));
  });

  it("fica sempre entre 0 e o máximo", () => {
    for (const c of [dark, pale])
      for (const mode of ["cover", "palette"] as const) {
        const v = coverLightVeil(c, mode);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(MAX_LIGHT_VEIL);
      }
  });
});
