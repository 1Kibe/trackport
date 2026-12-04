import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import webgpu from "./webgpu.ts?raw";
import glass from "./glass.wgsl?raw";

// A borda do painel só cai no lugar certo se o painel que "contém" o pixel (d + inset < edge), o corte
// do vidro em outer_glass (d + inset > edge) e a rampa de antialias usarem a mesma folga e o mesmo
// deslocamento, e se a rampa for linear: cobertura do pixel por área, que o navegador reconstrói com
// pouca variação ao esticar o canvas. Um corte seco em 0 faz a borda saltar de pixel em pixel, e
// smoothstep deixa a posição da borda oscilar até 0,3 px. Os dois valores dependem da resolução do
// vidro (edgeOf em field.ts): meia rampa = meio pixel do vidro.
const shaders = {
  "WGSL (WebGPU)": {
    src: glass,
    clip: /fn outer_glass[\s\S]*?if \(pane_sd\(px, rect, style\.x\) \+ params\.edge\.y > params\.edge\.x\)/,
    select: /if \(di \+ params\.edge\.y < params\.edge\.x &&/,
    ramp: /clamp\(0\.5 - \(d_in \+ params\.edge\.y\) \/ \(2\.0 \* params\.edge\.x\), 0\.0, 1\.0\)/,
    fixed: /const (EDGE|INSET)\b/,
  },
  "GLSL (WebGL)": {
    src: webgl,
    clip: /vec3 outerGlass[\s\S]*?if \(paneSd\(px, rect, style\.x\) \+ E\.y > E\.x\)/,
    select: /if \(di \+ E\.y < E\.x &&/,
    ramp: /clamp\(0\.5 - \(dIn \+ E\.y\) \/ \(2\.0 \* E\.x\), 0\.0, 1\.0\)/,
    fixed: /const float (EDGE|INSET)\b/,
  },
};

describe("borda do vidro", () => {
  it.each(Object.entries(shaders))("%s: corte, seleção e rampa usam a mesma borda", (_name, s) => {
    expect(s.src).toMatch(s.clip);
    expect(s.src).toMatch(s.select);
    expect(s.src).toMatch(s.ramp);
    expect(s.src).not.toMatch(s.fixed);
  });

  it("os dois desenhos mandam a borda da resolução do vidro", () => {
    expect(webgl).toContain("uniform vec2 E;");
    expect(webgpu).toContain("edge: edgeOf(scale)");
    expect(webgl).toContain("gl.uniform2fv(g.E, edgeOf(scale))");
  });
});
