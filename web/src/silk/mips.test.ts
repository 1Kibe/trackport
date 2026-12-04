import { describe, expect, it } from "vitest";
import { generateMips, mipLevels } from "./mips";

// GPU de mentira: grava, de cada passe, o nível lido (bind group) e o nível gravado (colorAttachment).
function fakeGpu() {
  const passes: { read: number; write: number }[] = [];
  let submits = 0;
  type View = { base: number };
  const device = {
    createShaderModule: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createSampler: () => ({}),
    createBindGroup: (d: { entries: { resource: unknown }[] }) => ({ read: (d.entries[0].resource as View).base }),
    createCommandEncoder: () => ({
      beginRenderPass: (d: { colorAttachments: { view: View }[] }) => {
        let read = -1;
        return {
          setPipeline() {},
          setBindGroup(_i: number, g: { read: number }) {
            read = g.read;
          },
          draw() {},
          end() {
            passes.push({ read, write: d.colorAttachments[0].view.base });
          },
        };
      },
      finish: () => ({}),
    }),
    queue: {
      submit() {
        submits++;
      },
    },
  };
  const texture = (levels: number) =>
    ({ mipLevelCount: levels, format: "rgba8unorm", createView: (v: { baseMipLevel: number }) => ({ base: v.baseMipLevel }) }) as unknown as GPUTexture;
  return { device: device as unknown as GPUDevice, texture, passes, submits: () => submits };
}

describe("mipmaps feitos na GPU", () => {
  it("níveis até 1×1", () => {
    expect(mipLevels(512, 512)).toBe(10);
    expect(mipLevels(640, 480)).toBe(10);
    expect(mipLevels(1, 1)).toBe(1);
  });

  it("um passe por nível, lendo o anterior e gravando o seguinte, num envio só", () => {
    const g = fakeGpu();
    generateMips(g.device, g.texture(4));
    expect(g.passes).toEqual([
      { read: 0, write: 1 },
      { read: 1, write: 2 },
      { read: 2, write: 3 },
    ]);
    expect(g.submits()).toBe(1);
  });

  it("textura sem níveis extras: nada a fazer", () => {
    const g = fakeGpu();
    generateMips(g.device, g.texture(1));
    expect(g.passes).toEqual([]);
    expect(g.submits()).toBe(0);
  });
});
