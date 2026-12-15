import { describe, expect, it } from "vitest";
import { cdInk, centerColor, palette, tapeStyleFor, tapeTheme, vinylTheme } from "./palette";

// capas sintéticas (só números, nenhuma capa de verdade): escura, viva, clara e no meio
function synth(kind: "dark" | "vivid" | "light" | "mid", n: number) {
  const data: number[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      const ring = Math.hypot(u - 0.5, v - 0.5);
      let c: number[];
      if (kind === "dark") c = ring < 0.2 ? [40, 20, 60] : [10 + 30 * u, 10, 20 + 20 * v];
      else if (kind === "vivid") c = u < 0.5 ? [240, 30 + 60 * v, 40] : [20, 200, 90 + 100 * v];
      else if (kind === "light") c = [230 + 20 * u, 228 + 10 * v, 225];
      else c = ring < 0.25 ? [70, 120, 170] : [150 + 60 * u, 140, 110 + 40 * v];
      data.push(...c.map(Math.round), 255);
    }
  return { data, width: n };
}

// valores tirados do código dos mockups aprovados (cores.js) com as mesmas capas
const REFERENCE = {
  dark: { style: "smoke", center: [0.7225, 0.4095, 0.5615], ink: [0.6242, 0.391, 0.8635] },
  vivid: { style: "neon", center: [0.0221, 0.6089, 0.5471], ink: [0.9007, 0.266, 0.2324] },
  light: { style: "homemade", center: [0.0953, 0.0842, 0.072], ink: [0.1155, 0.0879, 0.0809] },
  mid: { style: "crystal", center: [0.8637, 0.3037, 0.359], ink: [0.0647, 0.5379, 0.906] },
} as const;

describe("cores dos players a partir da capa (a mesma conta dos mockups)", () => {
  for (const [kind, ref] of Object.entries(REFERENCE) as [keyof typeof REFERENCE, (typeof REFERENCE)[keyof typeof REFERENCE]][]) {
    it(`capa ${kind}: estilo ${ref.style} no Automático, centro e tinta iguais aos do mockup`, () => {
      const p = palette(synth(kind, 56));
      expect(tapeStyleFor(p)).toBe(ref.style);
      const c = centerColor(p, synth(kind, 64));
      c.color.forEach((v, i) => expect(v).toBeCloseTo(ref.center[i], 3));
      cdInk(p).forEach((v, i) => expect(v).toBeCloseTo(ref.ink[i], 3));
      vinylTheme(p).vinyl.forEach((v, i) => expect(v).toBeCloseTo(ref.ink[i], 3));
    });
  }

  it("Automático: a mesma capa dá sempre a mesma fita", () => {
    const a = tapeStyleFor(palette(synth("mid", 56)));
    for (let i = 0; i < 5; i++) expect(tapeStyleFor(palette(synth("mid", 56)))).toBe(a);
  });

  it("cada estilo de fita tem todas as cores, de 0 a 1", () => {
    const p = palette(synth("vivid", 56));
    for (const model of ["crystal", "smoke", "neon", "homemade"] as const) {
      const t = tapeTheme(model, p);
      for (const key of ["body", "tape", "tape2", "reel", "foil", "roller", "paper", "ink", "ink2", "print", "window", "felt", "metal", "f1", "f2", "f3", "light", "light2"] as const) {
        expect(t[key]).toHaveLength(3);
        for (const v of t[key]) expect(v >= 0 && v <= 1).toBe(true);
      }
    }
  });

  it("capa vazia ou cinza não quebra", () => {
    const grey = { data: new Array(56 * 56 * 4).fill(128), width: 56 };
    const p = palette(grey);
    expect(p.groups.length).toBeGreaterThan(0);
    expect(centerColor(p, { data: new Array(64 * 64 * 4).fill(128), width: 64 }).color).toHaveLength(3);
    expect(palette({ data: [], width: 0 }).groups.length).toBeGreaterThan(0);
  });
});
