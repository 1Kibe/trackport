import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import glass from "./glass.wgsl?raw";
import wgsl from "./silk.wgsl?raw";

// A capa na seda é a mesma conta nos dois desenhos (WebGPU e WebGL): os números que a definem
// precisam aparecer iguais nos dois, e o mockup aprovado é a referência deles.
describe("capa na seda: WGSL e GLSL com a mesma conta", () => {
  it.each([
    ["deformação da capa", "* 0.55 + (1.0 - 0.65 * f) * (0.95 * w + 0.35 * q) + "],
    ["capa quase pura a partir de 80%", "smoothstep(0.8, 1.0, q)"],
    ["luz da capa pura", "0.85 + 0.3 * shade"],
    ["brilho nas cristas some na capa pura", "* (1.0 - fa)"],
    ["deslocamento", "0.13, 0.27"],
    ["luz e sombra da seda", "0.22 + 1.25 * shade"],
    ["mistura da luz pela capa quase pura", "mix(0.22 + 1.25 * shade, 0.85 + 0.3 * shade, f)"],
    ["brilho nas cristas", "0.10 * k"],
    ["luminância da seda", "0.299, 0.587, 0.114"],
  ])("%s", (_name, text) => {
    expect(wgsl).toContain(text);
    expect(webgl).toContain(text);
  });

  it("a seda não escurece mais o fundo todo: a camada de leitura saiu de silk e vive no vidro", () => {
    expect(wgsl).not.toContain("params.cover.w");
    expect(webgl).not.toMatch(/CV\.w/);
    expect(glass).toContain("seen * (1.0 - select(params.veil, 0.0, inner))");
    expect(webgl).toContain("seen * (1.0 - (inner ? 0.0 : V))");
  });
});
