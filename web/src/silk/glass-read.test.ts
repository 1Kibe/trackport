import { describe, expect, it } from "vitest";
import { edgeOf, glassScale } from "./field";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import { loadShader, type Value } from "./shader-eval";

// Onde cada pixel do vidro lê o fundo, em cada cor (vermelho, verde e azul, que se separam perto da borda),
// depois de tudo: lente, ampliação, ponteiro, corte do que sairia da tela e, no painel de dentro, o vidro
// do de fora. A leitura da textura é trocada por uma que devolve a coordenada lida, e a tinta e o brilho
// saem do caminho; o resto é o código dos dois shaders. Uma leitura que salta, volta para trás ou sai da
// tela marca uma linha no vidro.
type Point = [number, number];
interface Pane {
  rect: [number, number, number, number];
  r: number;
  parent?: number;
}
interface Screen {
  size: Point;
  panes: Pane[];
}

const SIDEBAR: Pane = { rect: [20, 20, 248, 820], r: 24 };
const SCREENS: Record<string, Screen> = {
  "Início em 800x600, card a 14 px da borda": {
    size: [800, 600],
    panes: [{ rect: [14, 22, 757, 523.8], r: 32 }, { rect: [35, 239.7, 715, 60], r: 18, parent: 0 }],
  },
  "Início em 1366x860, com a barra lateral": {
    size: [1366, 860],
    panes: [
      SIDEBAR,
      { rect: [35, 101, 218, 40.3], r: 12, parent: 0 },
      { rect: [35, 555.7, 218, 156.5], r: 16, parent: 0 },
      { rect: [427, 60, 780, 494.8], r: 32 },
      { rect: [468, 310.7, 557.7, 60], r: 18, parent: 3 },
    ],
  },
  "Biblioteca em 1366x860, lista maior que a tela": { size: [1366, 860], panes: [SIDEBAR, { rect: [288, 312.5, 1043, 5100.8], r: 24 }] },
  "Início em 375x812": { size: [375, 812], panes: [{ rect: [14, 22, 332, 660.6], r: 32 }, { rect: [35, 253.4, 290, 60], r: 18, parent: 0 }] },
  "encostados nas bordas e nos cantos da tela": {
    size: [1024, 768],
    panes: [
      { rect: [0, 0, 300, 220], r: 24 },
      { rect: [724, 548, 300, 220], r: 24 },
      { rect: [400, 0, 220, 60], r: 18 },
      { rect: [0, 330, 80, 120], r: 16 },
    ],
  },
  "a 24 e a 60 px das bordas": {
    size: [1024, 768],
    panes: [
      { rect: [24, 24, 400, 300], r: 32 },
      { rect: [564, 408, 400, 300], r: 24 },
    ],
  },
  "parcialmente fora da tela, como na rolagem": {
    size: [1024, 768],
    panes: [
      { rect: [100, -140, 600, 400], r: 24 },
      { rect: [100, 600, 600, 400], r: 24 },
      { rect: [-60, 300, 200, 120], r: 18 },
    ],
  },
  "pílula e painel de dentro encostado no de fora": {
    size: [1024, 768],
    panes: [{ rect: [10, 300, 300, 80], r: 40 }, { rect: [500, 40, 300, 400], r: 24 }, { rect: [501, 41, 298, 60], r: 12, parent: 1 }],
  },
};

const NAMES = { WGSL: ["outer_glass", "inner_glass"], GLSL: ["outerGlass", "innerGlass"] } as const;
type Shader = keyof typeof NAMES;
const nums = (v: Value) => v as number[];
const styleOf = (p: Pane) => [p.r, 1, p.parent ?? -1, (p.parent ?? -1) >= 0 ? 1 : 0];

/** x e y lidos em cada cor: [xR, xG, xB, yR, yG, yB]. */
function readerOf(shader: Shader, screen: Screen, index: number, pointer: number[]) {
  const [outer, inner] = NAMES[shader];
  const calls = [0, 1].map((axis) => {
    const back = (px: Value) => Array(3).fill(nums(px)[axis]);
    const finish = (c: Value) => c;
    // o nível de mip da capa (glass-lod.test.ts) não muda onde o pixel lê
    const lod = () => [0, 0];
    // a borda do vidro no celular (a mais larga em px de CSS; no desktop ela é mais estreita)
    const edge = edgeOf(glassScale(true));
    const globals: Record<string, Value> = shader === "WGSL" ? { size: screen.size, pointer, edge } : { S: screen.size, F: pointer, E: edge };
    return loadShader(shader === "WGSL" ? glass : webgl, globals, { back, finish, lens_lod: lod, lensLod: lod });
  });
  const pane = screen.panes[index];
  const parent = pane.parent === undefined ? undefined : screen.panes[pane.parent];
  return (p: Point) =>
    calls.flatMap((call) =>
      nums(parent ? call(inner)(p, pane.rect, styleOf(pane), parent.rect, styleOf(parent)) : call(outer)(p, pane.rect, styleOf(pane), true)),
    );
}

const bevelOf = (p: Pane) => ((p.parent ?? -1) >= 0 ? 0.137 : 0.22) * Math.min(p.rect[2], p.rect[3]);

/** Caminhos do contorno para dentro: dois por lado (perto do canto e no meio) e um por canto. */
function paths(pane: Pane): { from: Point; dir: Point; length: number; label: string }[] {
  const [x, y, w, h] = pane.rect;
  const depth = Math.min(bevelOf(pane) * 1.3 + 4, Math.min(w, h) / 2 - 0.5);
  const out = [];
  for (const [name, t] of [["perto do canto", Math.min(pane.r + 4, w / 2, h / 2)], ["no meio", 0.5]] as const) {
    const at = (size: number) => (t < 1 ? size * t : t);
    out.push(
      { from: [x + at(w), y + 0.6] as Point, dir: [0, 1] as Point, label: `lado de cima, ${name}` },
      { from: [x + w - at(w), y + h - 0.6] as Point, dir: [0, -1] as Point, label: `lado de baixo, ${name}` },
      { from: [x + 0.6, y + h - at(h)] as Point, dir: [1, 0] as Point, label: `lado esquerdo, ${name}` },
      { from: [x + w - 0.6, y + at(h)] as Point, dir: [-1, 0] as Point, label: `lado direito, ${name}` },
    );
  }
  const k = pane.r * (1 - Math.SQRT1_2) + 0.6;
  const d = Math.SQRT1_2;
  out.push(
    { from: [x + k, y + k] as Point, dir: [d, d] as Point, label: "canto de cima à esquerda" },
    { from: [x + w - k, y + k] as Point, dir: [-d, d] as Point, label: "canto de cima à direita" },
    { from: [x + k, y + h - k] as Point, dir: [d, -d] as Point, label: "canto de baixo à esquerda" },
    { from: [x + w - k, y + h - k] as Point, dir: [-d, -d] as Point, label: "canto de baixo à direita" },
  );
  return out.map((p) => ({ ...p, length: depth }));
}

const onScreen = (screen: Screen, [x, y]: Point) => x > 0.5 && y > 0.5 && x < screen.size[0] - 0.5 && y < screen.size[1] - 0.5;
const pointersFor = ({ rect: [x, y, w, h] }: Pane) => [
  [0, 0, 0, 0],
  [x + 30, y + 25, -14, -9],
  [x + w - 30, y + h - 25, 12, 15],
];

interface Found {
  out: number;
  back: number;
  fold: number;
}

/** Ao longo de um caminho: quanto sai da tela, quanto volta para trás (px) e a maior dobra que não some ao dividir o trecho. */
function walk(read: (p: Point) => number[], screen: Screen, from: Point, dir: Point, length: number): Found {
  const at = (d: number): Point => [from[0] + dir[0] * d, from[1] + dir[1] * d];
  const proj = (v: number[], c: number) => v[c] * dir[0] + v[c + 3] * dir[1];
  const gap = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
  const slope = (d: number) => {
    const [a, b] = [read(at(d - 1e-7)), read(at(d + 1e-7))];
    return a.map((v, i) => (b[i] - v) / 2e-7);
  };
  const res = { out: 0, back: 0, fold: 0 };
  // trechos seguidos dentro da tela, de 2 em 2 px (1 pixel do canvas)
  const step = 2;
  const runs: { d: number; v: number[] }[][] = [[]];
  for (let d = 0; d <= length; d += step) {
    if (!onScreen(screen, at(d))) {
      runs.push([]);
      continue;
    }
    const v = read(at(d));
    const run = runs[runs.length - 1];
    const prev = run.at(-1);
    for (let c = 0; c < 3; c++) {
      res.out = Math.max(res.out, -v[c], v[c] - screen.size[0], -v[c + 3], v[c + 3] - screen.size[1]);
      if (prev) res.back = Math.max(res.back, proj(prev.v, c) - proj(v, c));
    }
    run.push({ d, v });
  }
  for (const run of runs) {
    // segunda diferença em cada ponto; uma dobra entre dois pontos aparece como um pico em relação aos
    // vizinhos (numa curva lisa, ela muda devagar). Ali, divide o trecho ao meio até achar o ponto
    const dd = run.map((p, k) => (k && k < run.length - 1 ? gap(run[k + 1].v.map((x, i) => x - 2 * p.v[i] + run[k - 1].v[i]), p.v.map(() => 0)) : 0));
    for (let k = 1; k < run.length - 1; k++) {
      const around = Math.max(dd[k - 2] ?? 0, dd[k + 2] ?? 0);
      if (dd[k] < 0.05 * step || dd[k] < 2 * around) continue;
      let [lo, hi] = [run[k - 1].d, run[k + 1].d];
      let [sLo, sHi] = [slope(lo), slope(hi)];
      while (hi - lo > 1e-5 && gap(sLo, sHi) > 0.05) {
        const mid = (lo + hi) / 2;
        const sMid = slope(mid);
        if (gap(sLo, sMid) > gap(sMid, sHi)) [hi, sHi] = [mid, sMid];
        else [lo, sLo] = [mid, sMid];
      }
      if (hi - lo <= 1e-5) res.fold = Math.max(res.fold, gap(sLo, sHi));
    }
  }
  return res;
}

describe("leitura final do vidro", () => {
  describe.each(Object.entries(SCREENS))("%s", (_name, screen) => {
    it("nos quatro cantos e nos quatro lados, a leitura não sai da tela, não volta para trás nem dobra", () => {
      const worst = { out: [0, ""], back: [0, ""], fold: [0, ""] } as Record<keyof Found, [number, string]>;
      screen.panes.forEach((pane, i) => {
        for (const pointer of pointersFor(pane)) {
          const read = readerOf("WGSL", screen, i, pointer);
          for (const path of paths(pane).filter((p) => !pointer[2] || p.label.startsWith("canto"))) {
            const r = walk(read, screen, path.from, path.dir, path.length);
            for (const key of ["out", "back", "fold"] as const)
              if (r[key] > worst[key][0]) worst[key] = [r[key], `painel ${i}, ${path.label}${pointer[2] ? ", com o ponteiro" : ""}`];
          }
        }
      });
      const report = Object.entries(worst).map(([k, [v, where]]) => `${k} ${v.toFixed(3)} (${where || "-"})`).join("; ");
      // out: px fora da tela; back: px que a leitura volta a cada 2 px da tela; fold: px por px de dobra
      expect([worst.out[0] <= 0, worst.back[0] < 0.01, worst.fold[0] < 0.05], report).toEqual([true, true, true]);
    }, 30_000);

    it("WebGPU e WebGL leem o mesmo lugar", () => {
      screen.panes.forEach((pane, i) => {
        const [wgsl, glsl] = [readerOf("WGSL", screen, i, pointersFor(pane)[1]), readerOf("GLSL", screen, i, pointersFor(pane)[1])];
        const [x, y, w, h] = pane.rect;
        for (let k = 0; k < 30; k++) {
          const p: Point = [x + w * ((k * 0.618) % 1), y + h * ((k * 0.414) % 1) * (k % 3 ? 0.15 : 1)];
          if (!onScreen(screen, p)) continue;
          glsl(p).forEach((v, c) => expect(v).toBeCloseTo(wgsl(p)[c], 7));
        }
      });
    }, 30_000);
  });

  it("não gera NaN nem infinito em painéis mínimos, encostados ou fora da tela", () => {
    const tiny: Pane[] = [[0, 0, 2, 2, 0], [10, 10, 2, 2, 1], [0, 0, 10, 10, 5], [1014, 758, 10, 10, 5], [-5, -5, 40, 40, 12], [1000, 700, 80, 90, 20]].map(
      ([x, y, w, h, r]) => ({ rect: [x, y, w, h], r }),
    );
    const screen: Screen = { size: [1024, 768], panes: [{ rect: [0, 0, 1024, 768], r: 0 }] };
    for (const pane of tiny) {
      const panes = [pane, { ...pane, parent: 0 }];
      for (const [i, scr] of [[0, { size: screen.size, panes }], [1, { size: screen.size, panes }]] as const) {
        const [x, y, w, h] = pane.rect;
        for (const shader of ["WGSL", "GLSL"] as const) {
          const read = readerOf(shader, scr, i, [x + 1, y + 1, 20, -20]);
          for (const p of [[x + 0.5, y + 0.5], [x + w / 2, y + h / 2], [x + w - 0.5, y + h - 0.5], [0.5, 0.5], [1023.5, 767.5]] as Point[]) {
            expect(read(p).every(Number.isFinite), `${shader} ${pane.rect} r=${pane.r} em ${p}`).toBe(true);
          }
        }
      }
    }
  }, 30_000);
});
