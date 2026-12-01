import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";

// O vidro é desenhado numa grade de 2 px de CSS por pixel. A borda do painel só cai no lugar certo se
// o painel que "contém" o pixel (d < EDGE), o corte do vidro em outer_glass (d > EDGE) e a rampa de
// antialias usarem a mesma folga, e se a rampa for linear: cobertura do pixel por área, que o
// navegador reconstrói com pouca variação ao esticar o canvas. Um corte seco em 0 faz a borda saltar de pixel em
// pixel (a curva fica serrilhada), e smoothstep deixa a posição da
// borda oscilar até 0,3 px conforme a fração de pixel em que o card cai.
const edge = (src: string, re: RegExp) => {
  const m = src.match(re);
  if (!m) throw new Error(`trecho não encontrado: ${re}`);
  return Number(m[1]);
};

const shaders = {
  "WGSL (WebGPU)": {
    src: glass,
    value: edge(glass, /const EDGE: f32 = (\d+\.\d+);/),
    clip: /fn outer_glass[\s\S]*?if \(pane_sd\(px, rect, style\.x\) > EDGE\)/,
    select: /if \(di < EDGE &&/,
    ramp: /clamp\(0\.5 - d_in \/ \(2\.0 \* EDGE\), 0\.0, 1\.0\)/,
  },
  "GLSL (WebGL)": {
    src: webgl,
    value: edge(webgl, /const float EDGE = (\d+\.\d+);/),
    clip: /vec3 outerGlass[\s\S]*?if \(paneSd\(px, rect, style\.x\) > EDGE\)/,
    select: /if \(di < EDGE &&/,
    ramp: /clamp\(0\.5 - dIn \/ \(2\.0 \* EDGE\), 0\.0, 1\.0\)/,
  },
};

describe("borda do vidro", () => {
  it.each(Object.entries(shaders))("%s: corte, seleção e rampa usam a mesma folga EDGE", (_name, s) => {
    expect(s.src).toMatch(s.clip);
    expect(s.src).toMatch(s.select);
    expect(s.src).toMatch(s.ramp);
  });

  it("WebGPU e WebGL usam o mesmo valor de EDGE", () => {
    expect(shaders["GLSL (WebGL)"].value).toBe(shaders["WGSL (WebGPU)"].value);
  });
});
