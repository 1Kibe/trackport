import { describe, expect, it } from "vitest";
import { hexToRgb } from "./color";
import { type Four, PRESETS, resolve, ROLES, type ThemeColors } from "./palette";
import { GLASS_HIGHLIGHT, readingRisk, underShaderGlass } from "./readability";

const bytes = (rgb: readonly number[]) => rgb.map((v) => v * 255);
const risk = (theme: "dark" | "light", pref: ThemeColors) => readingRisk(resolve(pref, theme), theme);
const custom = (...codes: Four<string>): ThemeColors => ({ choice: "custom", custom: codes });
const names = (r: NonNullable<ReturnType<typeof risk>>) => r.colors.map((i) => ROLES[i]);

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

// Os valores esperados abaixo vêm de um cálculo à parte, feito ao longo do degradê da seda e
// conferido com o contraste medido em Início, Downloads, Biblioteca e Configurações (no escuro,
// Oceano, Floresta e Pôr do sol deixam bem mais textos abaixo de 4,5:1 que a Original; no claro,
// nenhuma deixa).
describe("aviso de leitura", () => {
  it("a Original nunca avisa", () => {
    expect(risk("dark", { choice: "original", custom: null })).toBeNull();
    expect(risk("light", { choice: "original", custom: null })).toBeNull();
  });

  it("os mesmos números da Original, escritos em hexadecimal, também não avisam", () => {
    expect(risk("dark", custom("#02030f", "#0d0f4f", "#5c268a", "#ebb338"))).toBeNull();
    expect(risk("dark", custom("#02030f", "#0d0f4f", "#5e2890", "#ebb338"))).toBeNull();
  });

  it("nas combinações aprovadas, avisa no escuro e não avisa no claro", () => {
    const found = PRESETS.flatMap((p) =>
      (["dark", "light"] as const).flatMap((theme) => (risk(theme, { choice: p.id, custom: null }) ? [`${p.name}/${theme}`] : [])),
    );
    expect(found).toEqual(["Oceano/dark", "Floresta/dark", "Pôr do sol/dark"]);
  });

  it.each([
    ["ocean", 3.77, 5.43],
    ["forest", 4.44, 6.04],
    ["sunset", 4.36, 5.65],
  ] as const)("%s no escuro: o pior ponto fica entre Transição e Brilho", (choice, got, original) => {
    const r = risk("dark", { choice, custom: null });
    expect(r).not.toBeNull();
    expect(names(r!)).toEqual(["Transição", "Brilho"]);
    expect(r!.contrast).toBeCloseTo(got, 1);
    expect(r!.original).toBeCloseTo(original, 1);
  });

  it("no escuro, avisa quando uma cor clara fica atrás do texto claro", () => {
    const r = risk("dark", custom("#ffffff", "#0d0f4f", "#5c268a", "#ebb338"));
    expect(names(r!)).toEqual(["Base", "Onda"]);
    expect(r!.contrast).toBeCloseTo(1.11, 1);
    expect(r!.original).toBeCloseTo(10.32, 1);
  });

  it("cinza no meio do degradê avisa entre Onda e Transição", () => {
    expect(names(risk("dark", custom("#02030f", "#808080", "#808080", "#ffffff"))!)).toEqual(["Onda", "Transição"]);
  });

  it("no claro, avisa quando uma cor escura fica atrás do texto escuro", () => {
    const r = risk("light", custom("#000000", "#d9cffc", "#e8d6f5", "#ffe394"));
    expect(names(r!)).toEqual(["Base", "Onda"]);
    expect(r!.contrast).toBeCloseTo(1.05, 1);
    expect(risk("light", custom("#ffffff", "#ffffff", "#ffffff", "#ffffff"))).toBeNull();
  });
});
