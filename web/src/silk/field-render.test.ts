import { describe, expect, it } from "vitest";
import webgl from "./webgl.ts?raw";
import webgpu from "./webgpu.ts?raw";
import glass from "./glass.wgsl?raw";
import silk from "./silk.wgsl?raw";

// A seda vira um campo (b, k e a dobra D) em ponto flutuante; o vidro compõe a cor e a capa, com
// mipmaps e o nível calculado pela variação da coordenada da capa de um pixel para o outro.
describe("campo da seda e vidro que compõe a cor", () => {
  it("o campo guarda b, k e a dobra, em ponto flutuante", () => {
    expect(silk).toContain("return vec4f(b, k, 0.95 * w + 0.35 * q);");
    expect(webgpu).toContain('format: "rgba16float"');
    expect(webgpu).toContain("size: fieldSize(");
    expect(webgl).toContain("o = vec4(b, k, 0.95 * w + 0.35 * q);");
    expect(webgl).toContain("gl.RGBA16F");
    expect(webgl).toContain("gl.HALF_FLOAT");
  });

  it("capas com mipmaps", () => {
    expect(webgpu).toContain("mipLevelCount: mipLevels(COVER_SIZE, COVER_SIZE)");
    expect(webgpu).toContain("generateMips(gpu.gpu, covers[toSlot].gpu)");
    expect(webgpu).toContain('mipmapFilter: "linear"');
    expect(webgl).toContain("gl.generateMipmap(gl.TEXTURE_2D)");
    expect(webgl).toContain("gl.LINEAR_MIPMAP_LINEAR");
  });

  it("nível do mip pela variação da coordenada da capa", () => {
    expect(glass).toContain("log2(max(length(dpdx(ta)), length(dpdy(ta))) * 512.0)");
    expect(glass).toContain("textureSampleLevel(cover_a, cover_sampler, cover_uv(");
    expect(webgl).toContain("log2(max(length(dFdx(ta)), length(dFdy(ta))) * 512.0)");
    expect(webgl).toContain("textureLod(CA, coverUv(");
  });

  it("o campo só é refeito quando o portão deixa", () => {
    for (const src of [webgpu, webgl]) {
      expect(src).toContain("createFieldGate()");
      expect(src).toContain("gate.due(");
    }
  });

  it("GLSL lê o campo e as capas em alta precisão (o padrão do sampler2D no fragmento é lowp)", () => {
    expect(webgl).toContain("precision highp float;" + String.fromCharCode(10) + "precision highp sampler2D;");
  });
});
