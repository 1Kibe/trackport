import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import { FADE } from "./scene";
import { loadShader, type Value } from "./shader-eval";

// O card mantém o retângulo de verdade; o vidro só some perto da borda da área que rola, com a mesma
// distância e a mesma rampa linear da máscara do DOM (--scroll-fade). As contas rodam a partir do
// texto dos dois shaders.
const CLIP = [100, 200, 900, 700]; // esquerda, topo, direita, base
const fades = {
  WGSL: (px: number[]) => Number(loadShader(glass, { size: [1366, 860] })("clip_fade")(px, CLIP) as Value),
  GLSL: (px: number[]) => Number(loadShader(webgl, { S: [1366, 860] })("clipFade")(px, CLIP) as Value),
};

describe.each(Object.entries(fades))("esmaecimento do vidro: %s", (_name, fade) => {
  it("vale 1 no meio da área e some de vez fora dela", () => {
    expect(fade([500, 450])).toBe(1);
    expect(fade([500, 199])).toBe(0);
    expect(fade([500, 701])).toBe(0);
    expect(fade([99, 450])).toBe(0);
    expect(fade([901, 450])).toBe(0);
  });
  it("cresce linearmente do topo e da base até FADE px para dentro", () => {
    expect(fade([500, 200])).toBeCloseTo(0, 6);
    expect(fade([500, 200 + FADE / 2])).toBeCloseTo(0.5, 6);
    expect(fade([500, 200 + FADE])).toBeCloseTo(1, 6);
    expect(fade([500, 700 - FADE / 4])).toBeCloseTo(0.25, 6);
  });
  it("sem área que rola (recorte enorme) não esconde nada", () => {
    const f = _name === "WGSL" ? loadShader(glass, { size: [1, 1] })("clip_fade") : loadShader(webgl, { S: [1, 1] })("clipFade");
    expect(f([5, 5], [-1e5, -1e5, 1e5, 1e5])).toBe(1);
  });
});

describe("mesma distância no DOM e nos shaders", () => {
  it("FADE e os dois shaders combinam (--scroll-fade em scroll.css vale o mesmo)", () => {
    expect(glass).toContain(`const FADE: f32 = ${FADE}.0;`);
    expect(webgl).toContain(`const float FADE = ${FADE}.0;`);
  });
});
