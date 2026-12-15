// CD holográfico com vgpu (WebGPU). Fundo transparente: o disco fica por cima do cartão de vidro.
// Inclina seguindo o ponteiro, vira com um clique (lado do rótulo / lado de dados), gira tocando e
// desacelera ao pausar. Aqui só o desenho; o laço e o estado ficam em discLoop.ts (o mesmo do WebGL2,
// holoDiscGL.ts). Sem WebGPU, createHoloDisc levanta erro e a tela usa outro desenho ou o CD em CSS.
// Roda também num worker, com o OffscreenCanvas: aí o tamanho vem da página (`opts.size`).
import { effect, frame, init, sampler, surface, texture, type Gpu } from "vgpu";
import { generateMips, mipLevels } from "../silk/mips";
import { coverBitmap, createDiscLoop, type DiscBackend, type DiscLoop, type DiscTexture, FIRST_COVER } from "./discLoop";
import type { Cadence } from "./discPace";
import type { Quality } from "./discQuality";
import type { SizeSource } from "./discSize";
import shader from "./holoDisc.wgsl";

export type { HoloDisc } from "./discLoop";

export async function createHoloDisc(canvas: HTMLCanvasElement | OffscreenCanvas, opts: { reducedMotion: boolean; size?: SizeSource; cadence?: Cadence; quality?: Quality }): Promise<DiscLoop> {
  if (!("gpu" in navigator)) throw new Error("WebGPU indisponível");
  const gpu: Gpu = await init();
  try {
    const { size } = opts;
    // na página, o surface segue o layout; no worker, o tamanho que a página manda
    const output = size
      ? surface(gpu, canvas, { dpr: [1, 1.5], alphaMode: "premultiplied", clearColor: [0, 0, 0, 0], size: size.current })
      : surface(gpu, canvas, { dpr: [1, 1.5], alphaMode: "premultiplied", clearColor: [0, 0, 0, 0], autoResize: true });
    const stopSize = size?.onChange((s) => output.resize(s));
    const makeTexture = (bitmap: ImageBitmap) => {
      const t = texture(gpu, {
        kind: "2d",
        size: [bitmap.width, bitmap.height],
        format: "rgba8unorm",
        mipLevelCount: mipLevels(bitmap.width, bitmap.height),
        usage: ["texture_binding", "copy_dst", "render_attachment"],
        label: "capa",
      });
      // a capa e as versões reduzidas dela (mipmaps): o rótulo girando não serrilha nem cintila
      gpu.gpu.queue.copyExternalImageToTexture({ source: bitmap }, { texture: t.gpu }, [bitmap.width, bitmap.height]);
      generateMips(gpu.gpu, t.gpu);
      bitmap.close();
      return t;
    };
    type Tex = ReturnType<typeof makeTexture> & DiscTexture;
    const firstTex = makeTexture(await coverBitmap(null, FIRST_COVER));
    const disc = effect(gpu, shader, {
      label: "cd-holografico",
      set: {
        params: { resolution: output.size, tilt: [0, 0], pointer: [0, 0], hover: 0, spin: 0, flip: 0, time: 0, progress: 0, playing: 0, fade: 1 },
        cover: firstTex,
        coverPrev: firstTex,
        linear: sampler(gpu, { minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" }),
      },
    });
    await disc.compile({ colors: [output.format] });

    const backend: DiscBackend<Tex> = {
      makeTexture,
      setCovers(cover, prev) {
        disc.set({ cover, coverPrev: prev });
      },
      draw(params) {
        disc.set({ params });
        frame(gpu, (f) => f.pass(output, disc));
      },
      onResize(cb) {
        return output.onResize(() => {
          disc.set({ params: { resolution: output.size } });
          cb();
        });
      },
      lost: gpu.lost,
      dispose(live) {
        stopSize?.();
        disc.dispose();
        for (const t of live) t.dispose();
        gpu.dispose();
      },
    };
    return createDiscLoop(opts, backend, firstTex);
  } catch (err) {
    gpu.dispose();
    throw err;
  }
}
