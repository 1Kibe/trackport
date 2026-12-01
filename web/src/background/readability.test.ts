import { describe, expect, it } from "vitest";
import { hexToRgb } from "./color";
import { type Four, PRESETS, resolve, ROLES, type ThemeColors } from "./palette";
import { GLASS_HIGHLIGHT, readingRisks, underShaderGlass } from "./readability";

const bytes = (rgb: readonly number[]) => rgb.map((v) => v * 255);
const risky = (theme: "dark" | "light", pref: ThemeColors) => readingRisks(resolve(pref, theme), theme).map((r) => ROLES[r.index]);
const custom = (...codes: Four<string>): ThemeColors => ({ choice: "custom", custom: codes });

// Pixels lidos do shader de vidro (WebGL, painel grande sobre uma cor chapada), em 28 instantes.
// Se glass.wgsl ou o GLSL de webgl.ts mudarem a tinta, estes números precisam ser medidos de novo.
describe("modelo do vidro, conferido com os pixels medidos", () => {
  it.each([
    ["#808080", "dark", 0, [93, 94, 100]],
    ["#ebb338", "dark", 0, [172, 131, 44]],
    ["#8fe3d0", "dark", 0, [104, 166, 162]],
    ["#404040", "dark", GLASS_HIGHLIGHT.typical, [56, 56, 59]],
    ["#c0c0c0", "dark", GLASS_HIGHLIGHT.strongest, [160, 161, 170]],
    ["#808080", "light", 0, [143, 143, 143]],
    ["#bdc4f7", "light", 0, [197, 203, 248]],
    ["#ebb338", "light", 0, [237, 188, 80]],
    ["#5c268a", "light", GLASS_HIGHLIGHT.strongest, [132, 84, 172]],
  ] as const)("%s no tema %s", (code, theme, highlight, measured) => {
    bytes(underShaderGlass(hexToRgb(code), theme, highlight)).forEach((v, i) => {
      expect(Math.abs(v - measured[i])).toBeLessThanOrEqual(1);
    });
  });
});

describe("aviso de leitura", () => {
  it("a Original nunca avisa", () => {
    expect(risky("dark", { choice: "original", custom: null })).toEqual([]);
    expect(risky("light", { choice: "original", custom: null })).toEqual([]);
  });

  it("nas combinações aprovadas, só o Brilho do Oceano no escuro avisa", () => {
    const found = PRESETS.flatMap((p) =>
      (["dark", "light"] as const).flatMap((theme) => risky(theme, { choice: p.id, custom: null }).map((role) => `${p.name}/${theme}/${role}`)),
    );
    expect(found).toEqual(["Oceano/dark/Brilho"]);
  });

  it("no escuro, avisa quando uma cor clara fica atrás do texto claro", () => {
    expect(risky("dark", custom("#ffffff", "#0d0f4f", "#5c268a", "#ebb338"))).toEqual(["Base"]);
    expect(risky("dark", custom("#02030f", "#808080", "#808080", "#ffffff"))).toEqual(["Onda", "Transição", "Brilho"]);
  });

  it("no claro, avisa quando uma cor escura fica atrás do texto escuro", () => {
    expect(risky("light", custom("#000000", "#d9cffc", "#e8d6f5", "#ffe394"))).toEqual(["Base"]);
    expect(risky("light", custom("#ffffff", "#ffffff", "#ffffff", "#ffffff"))).toEqual([]);
  });

  it("não avisa quando a cor é pior que a Original mas o texto continua em 4,5:1 ou mais", () => {
    // Transição bem mais clara que a da Original, ainda acima de 4,5:1 com o texto mais apagado
    expect(risky("dark", custom("#02030f", "#0d0f4f", "#0f6e7a", "#ebb338"))).toEqual([]);
  });

  it("diz o contraste da cor escolhida e o da Original no mesmo ponto", () => {
    const [risk] = readingRisks(resolve({ choice: "ocean", custom: null }, "dark"), "dark");
    expect(risk.index).toBe(3);
    expect(risk.contrast).toBeCloseTo(1.57, 1);
    expect(risk.original).toBeCloseTo(1.96, 1);
  });
});
