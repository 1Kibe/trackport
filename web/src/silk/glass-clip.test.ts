import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import { FADE } from "./scene";
import { loadShader, type Value } from "./shader-eval";

// O card mantém o retângulo de verdade; o vidro só some perto da borda da área que rola, com a mesma
// distância e a mesma rampa linear da máscara do DOM (--scroll-fade). As contas rodam a partir do
// texto dos dois shaders.
const CLIP = [100, 200, 900, 700]; // esquerda, topo, direita, base
// Os dois últimos números: o topo e a base da área esmaecem (1) ou cortam seco (0).
const fades = {
  WGSL: (px: number[], fl = [1, 1], clip = CLIP) =>
    Number(loadShader(glass, { size: [1366, 860] })("clip_fade")(px, clip, fl) as Value),
  GLSL: (px: number[], fl = [1, 1], clip = CLIP) =>
    Number(loadShader(webgl, { S: [1366, 860] })("clipFade")(px, clip, fl) as Value),
};

describe.each(Object.entries(fades))("esmaecimento do vidro: %s", (_name, fade) => {
  it("vale 1 no meio da área e some de vez fora dela", () => {
    expect(fade([500, 450])).toBe(1);
    expect(fade([500, 199])).toBe(0);
    expect(fade([500, 701])).toBe(0);
    expect(fade([99, 450])).toBe(0);
    expect(fade([901, 450])).toBe(0);
  });
  it("fora do retângulo vale sempre 0, mesmo sem rampa naquele lado", () => {
    for (const fl of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      expect(fade([500, 150], fl)).toBe(0);
      expect(fade([500, 750], fl)).toBe(0);
      expect(fade([50, 450], fl)).toBe(0);
      expect(fade([950, 450], fl)).toBe(0);
      expect(fade([500, 450], fl)).toBe(1);
    }
  });
  it("lado sem rampa corta seco; lado com rampa cresce linearmente até FADE px", () => {
    expect(fade([500, 200 + 2], [0, 0])).toBe(1);
    expect(fade([500, 700 - 2], [0, 0])).toBe(1);
    expect(fade([500, 200 + FADE / 2], [1, 0])).toBeCloseTo(0.5, 6);
    expect(fade([500, 200 + FADE], [1, 0])).toBeCloseTo(1, 6);
    expect(fade([500, 700 - FADE / 4], [0, 1])).toBeCloseTo(0.25, 6);
    expect(fade([500, 700 - FADE / 4], [1, 0])).toBe(1);
  });
  it("só rampa vertical: nos cantos não há iso-linha diagonal", () => {
    // a mesma altura dá o mesmo valor em qualquer x dentro da área, inclusive junto às laterais
    for (const y of [200 + 7, 200 + 14, 700 - 7]) {
      const ref = fade([500, y]);
      for (const x of [101, 102, 150, 899]) expect(fade([x, y])).toBeCloseTo(ref, 6);
    }
    // e a mesma coluna dá o mesmo valor que o miolo: o canto não mistura x e y
    expect(fade([101, 200 + FADE / 2])).toBeCloseTo(0.5, 6);
    expect(fade([899, 700 - FADE / 2])).toBeCloseTo(0.5, 6);
  });
  it("sem área que rola (recorte enorme) não esconde nada", () => {
    expect(fade([5, 5], [0, 0], [-1e5, -1e5, 1e5, 1e5])).toBe(1);
    expect(fade([5, 5], [1, 1], [-1e5, -1e5, 1e5, 1e5])).toBe(1);
  });
});

describe("mesma distância no DOM e nos shaders", () => {
  it("FADE e os dois shaders combinam (--scroll-fade em scroll.css vale o mesmo)", () => {
    expect(glass).toContain(`const FADE: f32 = ${FADE}.0;`);
    expect(webgl).toContain(`const float FADE = ${FADE}.0;`);
  });
});
