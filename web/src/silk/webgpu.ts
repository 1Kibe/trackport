// Fundo com vgpu (WebGPU), em duas passadas: a seda é desenhada numa textura fora da tela e o
// vidro dos painéis lê dela ao desenhar no canvas. Os dois pipelines são compilados antes do
// primeiro quadro, então o canvas só aparece quando já tem imagem. Se o navegador não tiver
// WebGPU, ou algo falhar, a função levanta erro e o componente troca para WebGL num canvas novo.
import { effect, frame, init, sampler, surface, target, texture } from "vgpu";
import glassShader from "./glass.wgsl";
import { COVER_SIZE } from "../background/cover";
import { createScene, type Renderer, type Scene } from "./scene";
import silkShader from "./silk.wgsl";

/** Fatias de 4 floats que o vgpu aceita como array<vec4f>, sem copiar a cada quadro. */
function vec4s(arr: Float32Array): Float32Array[] {
  return Array.from({ length: arr.length / 4 }, (_, i) => arr.subarray(i * 4, i * 4 + 4));
}

export async function createWebGPURenderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  if (!("gpu" in navigator)) throw new Error("WebGPU indisponível");
  const gpu = await init();
  try {
    const screen = surface(gpu, canvas, { dpr: 0.5, autoResize: true });
    const fit = (w: number, h: number): [number, number] => [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
    const backdrop = target(gpu, { size: fit(screen.size[0], screen.size[1]) });
    const stopResize = screen.onResize(({ width, height }) => backdrop.resize(fit(width, height)));

    let views = new WeakMap<Float32Array, Float32Array[]>();
    const viewsOf = (arr: Float32Array) => {
      let v = views.get(arr);
      if (!v) views.set(arr, (v = vec4s(arr)));
      return v;
    };
    // as duas capas (a que sai e a que entra): texturas fixas 512×512, o envio é uma cópia por música
    const coverTexture = () =>
      texture(gpu, {
        kind: "2d",
        size: [COVER_SIZE, COVER_SIZE],
        format: "rgba8unorm",
        usage: ["texture_binding", "copy_dst", "render_attachment"],
      });
    const covers = [coverTexture(), coverTexture()] as const;
    let toSlot = 0; // a textura da capa que entra; a outra é a que sai
    const silkParams = (s: Scene) => ({
      time: s.time,
      light: s.light,
      size: [s.width, s.height],
      dark_colors: viewsOf(s.palette.dark),
      light_colors: viewsOf(s.palette.light),
      tint: s.palette.tint,
      // quantidade da capa A, da B e peso da B (a textura A é a que entra se toSlot é 0); o w não é usado
      cover: [
        toSlot === 0 ? s.cover.to : s.cover.from,
        toSlot === 0 ? s.cover.from : s.cover.to,
        toSlot === 0 ? 1 - s.cover.t : s.cover.t,
        0,
      ],
    });
    const glassParams = (s: Scene) => ({
      time: s.time,
      light: s.light,
      count: s.count,
      veil: s.cover.veil,
      size: [s.width, s.height],
      pointer: s.pointer,
      panes: viewsOf(s.panes),
      style: viewsOf(s.style),
      clip: viewsOf(s.clip),
      fade: viewsOf(s.fade),
    });

    const first = createScene();
    first.width = Math.max(1, canvas.clientWidth);
    first.height = Math.max(1, canvas.clientHeight);
    const silk = effect(gpu, silkShader, {
      set: {
        params: silkParams(first),
        cover_a: covers[0],
        cover_b: covers[1],
        cover_sampler: sampler(gpu, { minFilter: "linear", magFilter: "linear" }),
      },
    });
    const glass = effect(gpu, glassShader, {
      set: {
        params: glassParams(first),
        bg: backdrop,
        bg_sampler: sampler(gpu, { minFilter: "linear", magFilter: "linear" }),
      },
    });
    await Promise.all([silk.compile(backdrop), glass.compile(screen)]);

    const draw = (s: Scene) => {
      silk.set({ params: silkParams(s) });
      glass.set({ params: glassParams(s) });
      frame(gpu, (f) => {
        f.pass(backdrop, silk);
        f.pass(screen, glass);
      });
    };
    draw(first); // valida as duas passadas antes de assumir o WebGPU

    return {
      setCover(canvas) {
        toSlot = 1 - toSlot;
        if (!canvas) return;
        gpu.gpu.queue.copyExternalImageToTexture({ source: canvas }, { texture: covers[toSlot].gpu }, [COVER_SIZE, COVER_SIZE]);
      },
      resize() {
        /* a surface acompanha o canvas sozinha (autoResize) e a textura acompanha a surface */
      },
      draw,
      dispose() {
        stopResize();
        views = new WeakMap();
        glass.dispose();
        silk.dispose();
        covers.forEach((c) => c.dispose());
        gpu.dispose();
      },
    };
  } catch (err) {
    gpu.dispose();
    throw err;
  }
}
