// Mipmaps (as versões reduzidas de uma imagem) feitos na GPU, para as capas da seda e do CD: sem eles,
// onde a imagem aparece espremida (as dobras da seda, o rótulo girando) a leitura pula pixels e sai em
// degraus. Cada nível sai do anterior num passe que lê o centro de cada bloco 2×2 com filtro linear
// (a média dos 4). A thread principal só grava os comandos.
const WGSL = `
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: V;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
@fragment fn fs(v: V) -> @location(0) vec4f {
  return textureSampleLevel(src, smp, v.uv, 0.0);
}`;

/** Quantos níveis uma imagem tem até 1×1. */
export function mipLevels(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(width, height))) + 1;
}

const kits = new WeakMap<GPUDevice, Map<GPUTextureFormat, { pipeline: GPURenderPipeline; sampler: GPUSampler }>>();

/** Preenche os níveis 1..n da textura a partir do nível 0 (precisa de usage render_attachment). */
export function generateMips(device: GPUDevice, tex: GPUTexture): void {
  if (tex.mipLevelCount < 2) return;
  let byFormat = kits.get(device);
  if (!byFormat) kits.set(device, (byFormat = new Map()));
  let kit = byFormat.get(tex.format);
  if (!kit) {
    const module = device.createShaderModule({ code: WGSL, label: "mipmaps" });
    kit = {
      pipeline: device.createRenderPipeline({
        layout: "auto",
        vertex: { module, entryPoint: "vs" },
        fragment: { module, entryPoint: "fs", targets: [{ format: tex.format }] },
        primitive: { topology: "triangle-list" },
        label: "mipmaps",
      }),
      sampler: device.createSampler({ minFilter: "linear", magFilter: "linear" }),
    };
    byFormat.set(tex.format, kit);
  }
  const enc = device.createCommandEncoder({ label: "mipmaps" });
  for (let level = 1; level < tex.mipLevelCount; level++) {
    const bind = device.createBindGroup({
      layout: kit.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView({ baseMipLevel: level - 1, mipLevelCount: 1 }) },
        { binding: 1, resource: kit.sampler },
      ],
    });
    const pass = enc.beginRenderPass({
      colorAttachments: [
        { view: tex.createView({ baseMipLevel: level, mipLevelCount: 1 }), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] },
      ],
    });
    pass.setPipeline(kit.pipeline);
    pass.setBindGroup(0, bind);
    pass.draw(3);
    pass.end();
  }
  device.queue.submit([enc.finish()]);
}
