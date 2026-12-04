import { describe, expect, it } from "vitest";
import ts from "./holoDisc.ts?raw";
import wgsl from "./holoDisc.wgsl?raw";

// O rótulo do CD girando lia a capa sem versões reduzidas: as nuvens e linhas finas da capa saíam em
// degraus e cintilavam. E a 2× da densidade da tela o CD custava mais do que se via.
describe("CD do Tocando agora", () => {
  it("CD até 1,5× a densidade da tela", () => {
    expect(ts).toContain("dpr: [1, 1.5]");
  });

  it("capa com mipmaps feitos na GPU", () => {
    expect(ts).toContain("mipLevelCount: mipLevels(bitmap.width, bitmap.height)");
    expect(ts).toContain("generateMips(gpu.gpu, t.gpu)");
    expect(ts).toContain('mipmapFilter: "linear"');
  });

  it("derivadas da capa tiradas antes de qualquer return do fs_main", () => {
    const code = wgsl.replace(/\/\/.*$/gm, ""); // sem comentários: só o código conta
    const main = code.slice(code.indexOf("fn fs_main"));
    const at = main.indexOf("let cdx = dpdx(coverUv);");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(main.indexOf("return"));
    expect(wgsl).toContain("textureSampleGrad(cover, linear, coverUv, cdx, cdy)");
    expect(wgsl).toContain("textureSampleGrad(coverPrev, linear, coverUv, cdx, cdy)");
  });
});
