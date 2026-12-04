import { describe, expect, it } from "vitest";
import { edgeOf, glassScale } from "./field";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import { loadShader, type Value } from "./shader-eval";

// Perto da borda, a lente espreme o fundo: o desvio para fora cresce em direção à borda, e um pixel do vidro
// chega a ler vários px de CSS. A capa precisa ser lida no nível de mip dessa leitura; com o nível da capa
// sem a lente, a faixa colorida da refração saía em degraus (aliasing da capa). O shader usa a derivada
// exata do desvio (squeeze, guardada pela lente); aqui ela é comparada com a diferença finita da leitura,
// que custava ler a lente mais duas vezes por pixel. As contas rodam a partir do texto dos dois shaders.
type Point = [number, number];
type Rect = [number, number, number, number];

const SIZE: Point = [390, 844]; // celular, em px de CSS
const EDGE = edgeOf(glassScale(true));
const H = 2 * EDGE[0]; // um pixel do vidro, em px de CSS
// a capa varia 2 texels por pixel do vidro, nas duas direções: sem a lente, nível 1
const GRAD = [2 / 512, 0, 0, 2 / 512];
const CARD: Rect = [14, 120, 362, 560]; // a 14 px das bordas da tela, dos lados
const ROW: Rect = [30, 300, 330, 60];

const NAMES = {
  WGSL: { slope: "reach_slope", lod: "lens_lod", mip: "cover_mip" },
  GLSL: { slope: "reachSlope", lod: "lensLod", mip: "coverMip" },
} as const;
type Shader = keyof typeof NAMES;
const nums = (v: Value) => v as number[];

function shaderOf(shader: Shader) {
  const call =
    shader === "WGSL"
      ? loadShader(glass, { size: SIZE, pointer: [0, 0, 0, 0], edge: EDGE, grad_a: GRAD, grad_b: GRAD })
      : loadShader(webgl, { S: SIZE, F: [0, 0, 0, 0], E: EDGE, gradA: GRAD, gradB: GRAD });
  const n = NAMES[shader];
  /** O que o vidro calcula no pixel p de um painel de primeiro nível (ou de dentro, com `inner`). */
  const parts = (p: Point, rect: Rect, r: number, inner = false) => {
    const o = nums(call("lens")(p, rect, r, inner));
    const squeeze = Number(call.global("squeeze"));
    const start = nums(call("still")(p, rect, inner));
    const space = nums(call("room")(rect, [0, 0, ...SIZE], inner));
    const s = [o[0] + o[2], o[1] + o[3]];
    return { o, squeeze, start, space, s, q: nums(call("reach")(start, s, space)) };
  };
  const mip = (g: number[], jx: Point, jy: Point) => Number(call(n.mip)(g, jx, jy));
  /** Nível de mip da capa A como o shader calcula, pela derivada do desvio (só onde ele passa de meio px). */
  const lod = (p: Point, rect = CARD, r = 32, inner = false) => {
    const { o, squeeze, start, space, s } = parts(p, rect, r, inner);
    const len = Math.hypot(o[2], o[3]);
    if (len <= 0.5) return mip(GRAD, [1, 0], [0, 1]);
    const g = nums(call(n.slope)(start, s, space)).map((x) => x * squeeze);
    return nums(call(n.lod)([o[2] / len, o[3] / len], g))[0];
  };
  /** O mesmo nível pela diferença finita central do desvio (leitura menos a ampliação), de um pixel do vidro. */
  const finite = (p: Point) => {
    const d = (x: Point) => {
      const { q, start } = parts(x, CARD, 32);
      return [q[0] - start[0], q[1] - start[1]];
    };
    const [l, r, u, b] = [d([p[0] - H / 2, p[1]]), d([p[0] + H / 2, p[1]]), d([p[0], p[1] - H / 2]), d([p[0], p[1] + H / 2])];
    return mip(GRAD, [1 + (r[0] - l[0]) / H, (r[1] - l[1]) / H], [(b[0] - u[0]) / H, 1 + (b[1] - u[1]) / H]);
  };
  return { lod, finite, mip };
}

// caminhos da borda do card para dentro
const SIDES: [string, Point, Point][] = [
  ["lado esquerdo, a 14 px da borda da tela", [CARD[0], CARD[1] + CARD[3] / 2], [1, 0]],
  ["lado de cima", [CARD[0] + CARD[2] / 2, CARD[1]], [0, 1]],
  ["lado direito, a 14 px da borda da tela", [CARD[0] + CARD[2], CARD[1] + CARD[3] / 2], [-1, 0]],
  ["lado de baixo", [CARD[0] + CARD[2] / 2, CARD[1] + CARD[3]], [0, -1]],
];
const along = (from: Point, dir: Point, d: number): Point => [from[0] + dir[0] * d, from[1] + dir[1] * d];

describe("nível de mip da capa dentro do vidro", () => {
  describe.each(["WGSL", "GLSL"] as const)("%s", (shader) => {
    const s = shaderOf(shader);

    it("sem desvio crescendo, o nível de antes (e nunca abaixo de 0)", () => {
      expect(s.mip(GRAD, [1, 0], [0, 1])).toBeCloseTo(1, 6);
      expect(s.mip([0.5 / 512, 0, 0, 0.5 / 512], [1, 0], [0, 1])).toBe(0);
    });

    it.each(SIDES)("%s: a derivada segue a diferença finita da leitura, de 4 a 60 px da borda", (_name, from, dir) => {
      for (let d = 4; d <= 60; d += 2) expect(Math.abs(s.lod(along(from, dir, d)) - s.finite(along(from, dir, d)))).toBeLessThan(0.15);
    });

    it.each(SIDES)("%s: junto da borda a capa é lida mais borrada e, longe dela, quase como antes", (_name, from, dir) => {
      const levels = Array.from({ length: 60 }, (_, k) => s.lod(along(from, dir, k + 1)));
      expect(Math.max(...levels.slice(0, 40))).toBeGreaterThan(2.2);
      expect(levels.at(-1)).toBeLessThan(1.2);
    });

    it("no painel de dentro, a lente dele também espreme", () => {
      const levels = Array.from({ length: 20 }, (_, k) => s.lod([ROW[0] + k + 1, ROW[1] + ROW[3] / 2], ROW, 18, true));
      expect(Math.max(...levels)).toBeGreaterThan(1.5);
    });
  });

  it("WGSL e GLSL dão os mesmos níveis", () => {
    const [w, g] = [shaderOf("WGSL"), shaderOf("GLSL")];
    for (const [, from, dir] of SIDES)
      for (const d of [2, 10, 25]) expect(g.lod(along(from, dir, d))).toBeCloseTo(w.lod(along(from, dir, d)), 5);
  });

  it("o vidro usa esse nível na faixa da borda e volta ao de antes para o que fica atrás da borda", () => {
    expect(glass.match(/let sq = squeeze;/g)).toHaveLength(2);
    expect(glass.match(/let lods = lens_lod\(normalize\(o\.zw\), sq \* reach_slope\(start, s, space\)\);/g)).toHaveLength(2);
    expect(webgl.match(/float sq = squeeze;/g)).toHaveLength(2);
    expect(webgl.match(/vec2 lods = lensLod\(normalize\(o\.zw\), sq \* reachSlope\(start, s, space\)\);/g)).toHaveLength(2);
    expect(glass).toContain("lod_a = lod_a0;");
    expect(webgl).toContain("lodA = lodA0;");
  });
});
