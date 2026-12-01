import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import { loadShader, type Value } from "./shader-eval";

// Se o desvio da lente salta, ou muda de inclinação de uma vez, aparece uma linha no vidro: era o que
// acontecia na diagonal que sai de cada canto. As contas rodam a partir do texto dos dois shaders, sem
// uma cópia da fórmula aqui.
type Point = [number, number];
interface Pane {
  rect: [number, number, number, number];
  r: number;
  inner?: boolean;
}

const SIZE: Point = [1366, 860];
const STILL = [0, 0, 0, 0];
const PANES: Record<string, Pane> = {
  "card grande": { rect: [427, 130, 780, 523], r: 32 },
  "painel mais alto que a tela": { rect: [288, 190, 1058, 2600], r: 24 },
  "barra lateral": { rect: [20, 20, 248, 820], r: 24 },
  "campo baixo e largo": { rect: [288, 90, 880, 54], r: 18 },
  "cartão dentro de outro painel": { rect: [35, 690, 218, 128], r: 16, inner: true },
  "item do menu, com raio maior que a faixa da borda": { rect: [35, 116, 218, 41], r: 12, inner: true },
  "raio pequeno": { rect: [400, 200, 600, 400], r: 4 },
  "cantos retos": { rect: [400, 200, 300, 300], r: 0 },
  "pílula": { rect: [400, 200, 300, 80], r: 40 },
  "círculo": { rect: [400, 200, 120, 120], r: 60 },
};

const toValues = (v: Value) => v as number[];
const loaders = {
  WGSL: (pointer: number[]) => loadShader(glass, { size: SIZE, pointer }),
  GLSL: (pointer: number[]) => loadShader(webgl, { S: SIZE, F: pointer }),
};
/** Desvio da borda e onde o ponto lê o fundo, já com o corte da leitura que sairia da tela. */
const lensOf = (shader: keyof typeof loaders, pane: Pane, pointer = STILL) => {
  const call = loaders[shader](pointer);
  const [lens, refracted] = [call("lens"), call("refracted")];
  return (p: Point) => {
    const o = toValues(lens(p, pane.rect, pane.r, pane.inner ?? false));
    return [o[2], o[3], ...toValues(refracted(o))];
  };
};
const bevelOf = ({ rect, inner }: Pane) => (inner ? 0.137 : 0.22) * Math.min(rect[2], rect[3]);
const gap = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
const slope = (a: number[], b: number[], step: number) => a.map((v, i) => (b[i] - v) / step);
/** Ponteiro perto do canto de cima, empurrando o vidro para fora e para dentro. */
const pointers = ({ rect }: Pane) => [STILL, [rect[0] + 30, rect[1] + 25, 14, 9], [rect[0] + 30, rect[1] + 25, -12, -15]];

const EPS = 1e-6;
const STEP = 1e-4;

/** Salto (px) e mudança brusca de inclinação (px de desvio por px da tela) ao passar por `p` na direção `dir`. */
function crossing(lens: (p: Point) => number[], p: Point, dir: Point) {
  const at = (d: number) => lens([p[0] + dir[0] * d, p[1] + dir[1] * d]);
  const [far, near, next, beyond] = [at(-EPS - STEP), at(-EPS), at(EPS), at(EPS + STEP)];
  return { jump: gap(near, next), fold: gap(slope(far, near, STEP), slope(next, beyond, STEP)) };
}

describe("lente do vidro", () => {
  describe.each(Object.entries(PANES))("%s", (_name, pane) => {
    const [x, y, w] = pane.rect;
    const bevel = bevelOf(pane);
    const half = Math.min(pane.rect[2], pane.rect[3]) / 2;

    it("não salta nem dobra ao cruzar a diagonal dos cantos", () => {
      const lens = lensOf("WGSL", pane);
      let [jump, fold] = [0, 0];
      for (let d = pane.r * (1 - Math.SQRT1_2) + 0.01; d < Math.min(Math.max(bevel, pane.r), half); d += half / 80) {
        for (const [px, sx] of [[x + d, 1], [x + w - d, -1]]) {
          const found = crossing(lens, [px, y + d], [sx * Math.SQRT1_2, -Math.SQRT1_2]);
          jump = Math.max(jump, found.jump);
          fold = Math.max(fold, found.fold);
        }
      }
      expect(jump, "salto, em px").toBeLessThan(0.001);
      expect(fold, "dobra, em px por px").toBeLessThan(0.02);
    });

    it("não salta nem dobra em nenhum outro lugar", () => {
      // Linhas retas pelo painel: onde a inclinação muda muito entre dois pontos, divide o trecho ao
      // meio até achar o ponto da mudança. Numa curva suave, a mudança some; num salto ou dobra, fica.
      const reach = Math.min(half, bevel * 1.4 + pane.r);
      let worst = 0;
      for (const pointer of pointers(pane)) {
        const lens = lensOf("WGSL", pane, pointer);
        for (const t of [0.04, 0.12, 0.3, 0.8]) {
          const lines: [Point, Point, number][] = [
            [[x, y + t * reach], [1, 0], Math.min(w, reach * 2)],
            [[x + t * reach, y], [0, 1], Math.min(pane.rect[3], reach * 2)],
            [[x + w - reach, y + t * reach], [Math.SQRT1_2, Math.SQRT1_2], reach],
          ];
          for (const [from, dir, len] of lines) {
            const at = (d: number) => lens([from[0] + dir[0] * d, from[1] + dir[1] * d]);
            const slopeAt = (d: number) => slope(at(d - 1e-7), at(d + 1e-7), 2e-7);
            const step = len / 60;
            let start = slopeAt(0);
            for (let d = 0; d < len; d += step) {
              const end = slopeAt(d + step);
              let [lo, hi, sLo, sHi] = [d, d + step, start, end];
              while (hi - lo > 1e-6 && gap(sLo, sHi) > 0.02) {
                const mid = (lo + hi) / 2;
                const sMid = slopeAt(mid);
                if (gap(sLo, sMid) > gap(sMid, sHi)) [hi, sHi] = [mid, sMid];
                else [lo, sLo] = [mid, sMid];
              }
              worst = Math.max(worst, gap(sLo, sHi));
              start = end;
            }
          }
        }
      }
      expect(worst, "dobra, em px por px").toBeLessThan(0.05);
    });

    it("WebGPU e WebGL fazem a mesma conta", () => {
      for (const pointer of pointers(pane)) {
        const [wgsl, glsl] = [lensOf("WGSL", pane, pointer), lensOf("GLSL", pane, pointer)];
        for (let i = 0; i < 40; i++) {
          const p: Point = [x + w * ((i * 0.618) % 1), y + Math.min(pane.rect[3], SIZE[1]) * ((i * 0.414) % 1) * (i % 3 ? 0.3 : 1)];
          glsl(p).forEach((v, k) => expect(v).toBeCloseTo(wgsl(p)[k], 9));
        }
      }
    });
  });

  it.each(["card grande", "painel mais alto que a tela", "barra lateral"])("%s: nos lados retos, o desvio é perpendicular à borda", (name) => {
    const pane = PANES[name];
    const lens = lensOf("WGSL", pane);
    const [x, y, w, h] = pane.rect;
    for (const t of [0.02, 0.2, 0.5, 0.9]) {
      const d = t * bevelOf(pane);
      const [top, left] = [lens([x + w / 2 + 3, y + d]), lens([x + d, y + h / 2 + 3])];
      expect([top[0], Math.sign(top[1])]).toEqual([0, -1]);
      expect([Math.sign(left[0]), left[1]]).toEqual([-1, 0]);
    }
  });

  it("não gera NaN nem infinito em painéis mínimos, quadrados ou redondos, nem nos pontos especiais", () => {
    const tiny: Pane[] = [[2, 2, 0], [2, 2, 1], [2, 300, 1], [10, 10, 0], [10, 10, 5], [40, 40, 12]].map(([w, h, r]) => ({ rect: [300, 300, w, h], r }));
    for (const pane of [...Object.values(PANES), ...tiny].flatMap((p) => [p, { ...p, inner: !p.inner }])) {
      const [x, y, w, h] = pane.rect;
      const points: Point[] = [[x, y], [x + w / 2, y + h / 2], [x + w / 2, y], [x, y + h / 2], [x + pane.r, y + pane.r]];
      for (const d of [-20, -0.5, 0, 0.5, 5, 40]) points.push([x + d, y + d], [x + w - d, y + h - d]);
      for (const shader of ["WGSL", "GLSL"] as const) {
        for (const p of points) expect(lensOf(shader, pane)(p).every(Number.isFinite), `${shader} ${pane.rect} r=${pane.r} em ${p}`).toBe(true);
      }
    }
  });
});
