import { describe, expect, it } from "vitest";
import glsl from "./holoDisc.glsl?raw";
import wgsl from "./holoDisc.wgsl?raw";
import gl from "./holoDiscGL.ts?raw";
import gpu from "./holoDisc.ts?raw";
import { canvasSize, FRAGMENT, UNIFORMS, VERTEX } from "./holoDiscGL";

const code = (src: string) => src.replace(/\/\/.*$/gm, "");
// os números do texto, na ordem: decimais ("0.610"), com expoente ("1e-6") e inteiros sem sinal ("16u").
// 0.0 e 1.0 ficam de fora: o GLSL os escreve onde o WGSL aceita 0 e 1 (vec3f(0), vec2f(1)).
const numbers = (src: string) =>
  (code(src).match(/(?<![\w.])\d+\.\d+(?:e-?\d+)?|(?<![\w.])\d+e-?\d+|(?<![\w.])\d+u/g) ?? []).filter((n) => n !== "0.0" && n !== "1.0");
const idents = (src: string) => new Set(code(src).match(/[A-Za-z_]\w*/g));

describe("CD em WebGL2 (GLSL) igual ao WGSL", () => {
  it("tem as mesmas constantes", () => {
    for (const name of ["PI", "HOLE", "HUB", "STACK", "LABEL_IN", "PROGRAM_IN", "PROGRAM_OUT", "LABEL_OUT"]) {
      const w = wgsl.match(new RegExp(`const ${name} = ([0-9.]+);`));
      const g = glsl.match(new RegExp(`const float ${name} = ([0-9.]+);`));
      expect(w, name).not.toBeNull();
      expect(g?.[1], name).toBe(w?.[1]);
    }
  });

  it("os mesmos números, na mesma ordem, em todo o shader", () => {
    const w = numbers(wgsl.slice(wgsl.indexOf("fn band")));
    expect(w.length).toBeGreaterThan(150);
    expect(numbers(glsl.slice(glsl.indexOf("float band")))).toEqual(w);
  });

  it("os mesmos campos de params e os mesmos nomes de funções", () => {
    const fields = wgsl.slice(wgsl.indexOf("struct Params"), wgsl.indexOf("}")).match(/\b(\w+): f32|\b(\w+): vec2f/g)!.map((f) => f.split(":")[0].trim());
    expect(UNIFORMS).toEqual(fields);
    for (const f of UNIFORMS) expect(glsl).toContain(`  ${glsl.includes(`float ${f};`) ? "float" : "vec2"} ${f};`);
    for (const fn of ["band", "stroke", "wavelengthColor", "diffraction", "pearl", "grain", "hash1", "engraving", "scratches", "rotate"]) {
      expect(wgsl).toContain(`fn ${fn}(`);
      expect(glsl).toMatch(new RegExp(`(float|vec2|vec3) ${fn}[(]`));
    }
    // todo nome de variável do WGSL aparece no GLSL (a tradução não renomeou nada)
    const missing = [...idents(wgsl.slice(wgsl.indexOf("@fragment")))].filter((id) => /^[a-z]\w{3,}$/.test(id) && !idents(glsl).has(id));
    const lang = new Set(["fragment", "fs_main", "location", "let", "var", "vec2f", "vec3f", "vec4f", "textureSampleGrad", "select", "atan2", "dpdx", "dpdy", "linear", "return", "else", "back"]);
    expect(missing.filter((id) => !lang.has(id))).toEqual([]);
  });

  it("amostra a capa pela derivada, antes de qualquer return", () => {
    const main = code(glsl).slice(code(glsl).indexOf("void main"));
    const at = main.indexOf("vec2 cdx = dFdx(coverUv);");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(main.indexOf("return"));
    expect(glsl).toContain("textureGrad(cover, coverUv, cdx, cdy)");
    expect(glsl).toContain("textureGrad(coverPrev, coverUv, cdx, cdy)");
    expect(glsl).toContain("mix(\n      textureGrad(coverPrev");
    expect(glsl).toContain("params.fade");
  });

  it("a saída é pré-multiplicada: o disco por cima da sombra", () => {
    expect(glsl).toContain("float outA = alpha + shadow * (1.0 - alpha);");
    expect(glsl).toContain("fragColor = vec4(color, outA);");
    expect(gl).toContain("premultipliedAlpha: true");
    expect(gl).toContain("gl.clearColor(0, 0, 0, 0)");
  });

  it("o vertex stage tem o mesmo uv do vgpu", () => {
    expect(VERTEX.startsWith("#version 300 es")).toBe(true);
    expect(VERTEX).toContain("uv = vec2(p.x, 1.0 - p.y);");
    // posições (-1,-1) (3,-1) (-1,3) com uv (0,1) (2,1) (0,-1)
    const at = (i: number) => {
      const p = [(((i << 1) & 2) as number), i & 2];
      return { pos: [p[0] * 2 - 1, p[1] * 2 - 1], uv: [p[0], 1 - p[1]] };
    };
    expect([0, 1, 2].map(at)).toEqual([
      { pos: [-1, -1], uv: [0, 1] },
      { pos: [3, -1], uv: [2, 1] },
      { pos: [-1, 3], uv: [0, -1] },
    ]);
  });

  it("precisão alta (inteiros do granulado e a capa) e versão na primeira linha", () => {
    expect(FRAGMENT.startsWith("#version 300 es\n")).toBe(true);
    expect(FRAGMENT).toContain("precision highp int;");
    expect(FRAGMENT).toContain("precision highp sampler2D;");
  });

  it("capa com mipmaps, a 1,5× da densidade da tela, parando se o contexto se perde", () => {
    expect(gl).toContain("gl.LINEAR_MIPMAP_LINEAR");
    expect(gl).toContain("gl.generateMipmap(gl.TEXTURE_2D)");
    expect(gl).toContain("webglcontextlost");
    expect(gl).not.toContain(`from "vgpu"`);
    expect(gpu).toContain("dpr: [1, 1.5]");
    expect(canvasSize(300, 300, 3)).toEqual([450, 450]);
    expect(canvasSize(300, 200, 1.25)).toEqual([375, 250]);
    expect(canvasSize(300, 200, 0.5)).toEqual([300, 200]);
    expect(canvasSize(0, 0, 1)).toEqual([1, 1]);
  });
});
