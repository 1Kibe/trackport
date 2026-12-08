import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import wgsl from "./silk.wgsl?raw";

// A capa na seda é a mesma conta nos dois desenhos (WebGPU e WebGL): os números que a definem
// precisam aparecer iguais nos dois, e o mockup aprovado é a referência deles. A seda (silk.wgsl) só
// guarda o campo (b, k e a dobra D); a cor e a capa são compostas no vidro (glass.wgsl).
describe("capa na seda: WGSL e GLSL com a mesma conta", () => {
  it.each([
    ["deformação da capa", "mirror(base + (1.0 - 0.65 * f) * d)"],
    ["escala da capa", ") * 0.55 + "],
    ["capa quase pura a partir de 80%", "smoothstep(0.8, 1.0, q)"],
    ["luz da capa pura", "0.85 + 0.3 * shade"],
    ["brilho nas cristas some na capa pura", "* (1.0 - fa)"],
    ["deslocamento", "0.13, 0.27"],
    ["luz e sombra da seda", "0.22 + 1.25 * shade"],
    ["mistura da luz pela capa quase pura", "mix(0.22 + 1.25 * shade, 0.85 + 0.3 * shade, f)"],
    ["brilho nas cristas", "0.10 * k"],
    ["luminância da seda", "0.299, 0.587, 0.114"],
  ])("%s", (_name, text) => {
    expect(glass).toContain(text);
    expect(webgl).toContain(text);
  });

  it("a dobra que desloca a capa sai do campo da seda nos dois", () => {
    expect(wgsl).toContain("0.95 * w + 0.35 * q");
    expect(webgl).toContain("0.95 * w + 0.35 * q");
    expect(wgsl).not.toContain("cover");
  });

  it("a camada de leitura vive no vidro, não na seda", () => {
    // escurece no escuro e clareia no claro, só no vidro de primeiro nível
    expect(glass).toContain("let v = select(params.veil, 0.0, inner);");
    expect(glass).toContain("mix(seen * (1.0 - v), mix(seen, vec3f(1.0), v), l)");
    expect(webgl).toContain("float v = inner ? 0.0 : V;");
    expect(webgl).toContain("mix(seen * (1.0 - v), mix(seen, vec3(1.0), v), L)");
  });

  it("a seda tem o tema dela; o vidro, o da interface", () => {
    expect(glass).toContain("let l = params.silk_light;");
    expect(webgl).toContain("mix(DK[0].rgb, LT[0].rgb, SL)");
  });
});
