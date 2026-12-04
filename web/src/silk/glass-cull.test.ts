import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";

// Painéis longe do pixel ficam fora da conta do vidro. A margem precisa cobrir a sombra deles: o que
// sobra da sombra na margem tem que ficar abaixo de meio degrau de cor, senão aparece um corte reto.
const num = (src: string, re: RegExp) => {
  const m = src.match(re);
  if (!m) throw new Error(`trecho não encontrado: ${re}`);
  return Number(m[1]);
};
const wgsl = [num(glass, /const CULL_TOP: f32 = (\d+\.\d+);/), num(glass, /const CULL_KIDS: f32 = (\d+\.\d+);/)];
const glsl = [num(webgl, /const float CULL_TOP = (\d+\.\d+);/), num(webgl, /const float CULL_KIDS = (\d+\.\d+);/)];

describe("painéis longe do pixel", () => {
  it("as mesmas margens nos dois desenhos: 96 no primeiro nível e 64 nos filhos", () => {
    expect(wgsl).toEqual([96, 64]);
    expect(glsl).toEqual(wgsl);
  });

  it("a sombra que sobra na margem fica abaixo de meio degrau de cor", () => {
    const [top, kids] = wgsl;
    // sombra dos painéis de primeiro nível: 8 px para baixo, queda de 16 px; dos filhos: 5 px e 10 px
    expect(0.24 * Math.exp(-(top - 8) / 16)).toBeLessThan(0.5 / 255);
    expect(0.24 * Math.exp(-(kids - 5) / 10)).toBeLessThan(0.5 / 255);
  });

  it("os dois laços usam as margens", () => {
    expect(glass).toContain("if (any(px < r.xy - vec2f(CULL_TOP)) || any(px > r.xy + r.zw + vec2f(CULL_TOP)))");
    expect(glass).toContain("all(px > r.xy - vec2f(CULL_KIDS)) && all(px < r.xy + r.zw + vec2f(CULL_KIDS))");
    expect(webgl).toContain("if (any(lessThan(px, r.xy - CULL_TOP)) || any(greaterThan(px, r.xy + r.zw + CULL_TOP)))");
    expect(webgl).toContain("all(greaterThan(px, r.xy - CULL_KIDS)) && all(lessThan(px, r.xy + r.zw + CULL_KIDS))");
  });
});
