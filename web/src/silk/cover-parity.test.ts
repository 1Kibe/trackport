import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import wgsl from "./silk.wgsl?raw";

// A capa na seda é a mesma conta nos dois desenhos (WebGPU e WebGL): os números que a definem
// precisam aparecer iguais nos dois, e o mockup aprovado é a referência deles.
describe("capa na seda: WGSL e GLSL com a mesma conta", () => {
  it.each([
    ["deformação da capa", "* 0.55 + 0.95 * w + 0.35 * q + "],
    ["deslocamento", "0.13, 0.27"],
    ["luz e sombra da seda", "0.22 + 1.25 * shade"],
    ["brilho nas cristas", "0.10 * k"],
    ["luminância da seda", "0.299, 0.587, 0.114"],
    ["camada de leitura", "(1.0 - "],
  ])("%s", (_name, text) => {
    expect(wgsl).toContain(text);
    expect(webgl).toContain(text);
  });
});
