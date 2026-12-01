import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";

// O vidro é desenhado numa grade de 2 px de CSS por pixel. A borda do painel só cai no lugar certo se
// o painel que "contém" o pixel (d + INSET < EDGE), o corte do vidro em outer_glass
// (d + INSET > EDGE) e a rampa de antialias usarem a mesma folga e o mesmo deslocamento, e se a
// rampa for linear: cobertura do pixel por área, que o navegador reconstrói com pouca variação ao
// esticar o canvas. Um corte seco em 0 faz a borda saltar de pixel em pixel (a curva fica
// serrilhada), e smoothstep deixa a posição da borda oscilar até 0,3 px.
// INSET puxa a rampa para dentro do card: centrada na borda, ela deixa mais vidro fora da linha que o
// corte seco (0,38 px em média contra 0,29, em 80 painéis medidos).
const num = (src: string, re: RegExp) => {
  const m = src.match(re);
  if (!m) throw new Error(`trecho não encontrado: ${re}`);
  return Number(m[1]);
};

const shaders = {
  "WGSL (WebGPU)": {
    src: glass,
    edge: num(glass, /const EDGE: f32 = (\d+\.\d+);/),
    inset: num(glass, /const INSET: f32 = (\d+\.\d+);/),
    clip: /fn outer_glass[\s\S]*?if \(pane_sd\(px, rect, style\.x\) \+ INSET > EDGE\)/,
    select: /if \(di \+ INSET < EDGE &&/,
    ramp: /clamp\(0\.5 - \(d_in \+ INSET\) \/ \(2\.0 \* EDGE\), 0\.0, 1\.0\)/,
  },
  "GLSL (WebGL)": {
    src: webgl,
    edge: num(webgl, /const float EDGE = (\d+\.\d+);/),
    inset: num(webgl, /const float INSET = (\d+\.\d+);/),
    clip: /vec3 outerGlass[\s\S]*?if \(paneSd\(px, rect, style\.x\) \+ INSET > EDGE\)/,
    select: /if \(di \+ INSET < EDGE &&/,
    ramp: /clamp\(0\.5 - \(dIn \+ INSET\) \/ \(2\.0 \* EDGE\), 0\.0, 1\.0\)/,
  },
};

describe("borda do vidro", () => {
  it.each(Object.entries(shaders))("%s: corte, seleção e rampa usam EDGE e INSET", (_name, s) => {
    expect(s.src).toMatch(s.clip);
    expect(s.src).toMatch(s.select);
    expect(s.src).toMatch(s.ramp);
  });

  it("WebGPU e WebGL usam os mesmos valores", () => {
    const [wgsl, glsl] = [shaders["WGSL (WebGPU)"], shaders["GLSL (WebGL)"]];
    expect([glsl.edge, glsl.inset]).toEqual([wgsl.edge, wgsl.inset]);
  });

  it("o deslocamento fica entre 0 e EDGE", () => {
    const { edge, inset } = shaders["WGSL (WebGPU)"];
    expect(inset).toBeGreaterThan(0);
    expect(inset).toBeLessThan(edge);
  });
});
