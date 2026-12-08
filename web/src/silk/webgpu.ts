// Fundo com vgpu (WebGPU), em duas passadas: a seda (o campo b, k e D, em baixa resolução) vai para uma
// textura fora da tela, só quando o tempo dela anda, e o vidro dos painéis lê dela, compõe a cor e a capa
// e desenha no canvas, na resolução do vidro. Os dois pipelines são compilados antes do
// primeiro quadro, então o canvas só aparece quando já tem imagem. Se o navegador não tiver
// WebGPU, ou algo falhar, a função levanta erro e o componente troca para WebGL num canvas novo.
import { effect, frame, init, sampler, surface, target, texture } from "vgpu";
import glassShader from "./glass.wgsl";
import { COVER_SIZE } from "../background/cover";
import { createScene, type Renderer, type Scene } from "./scene";
import silkShader from "./silk.wgsl";
import { createFieldGate, edgeOf, fieldSize } from "./field";
import { generateMips, mipLevels } from "./mips";

/** Fatias de 4 floats que o vgpu aceita como array<vec4f>, sem copiar a cada quadro. */
function vec4s(arr: Float32Array): Float32Array[] {
  return Array.from({ length: arr.length / 4 }, (_, i) => arr.subarray(i * 4, i * 4 + 4));
}

/** `scale`: resolução do vidro, em pixels por px de CSS (glassScale em field.ts). */
export async function createWebGPURenderer(canvas: HTMLCanvasElement, scale: number): Promise<Renderer> {
  if (!("gpu" in navigator)) throw new Error("WebGPU indisponível");
  const gpu = await init();
  try {
    // o vidro (que compõe a cor da seda e a capa) na resolução dele; o campo da seda em baixa resolução,
    // em ponto flutuante (a dobra D precisa de precisão para não tremer a capa)
    const screen = surface(gpu, canvas, { dpr: scale, autoResize: true });
    const backdrop = target(gpu, { size: fieldSize(canvas.clientWidth, canvas.clientHeight), format: "rgba16float" });
    const gate = createFieldGate();
    const stopResize = screen.onResize(() => {
      backdrop.resize(fieldSize(canvas.clientWidth, canvas.clientHeight));
      gate.reset();
    });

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
        mipLevelCount: mipLevels(COVER_SIZE, COVER_SIZE),
        usage: ["texture_binding", "copy_dst", "render_attachment"],
      });
    const covers = [coverTexture(), coverTexture()] as const;
    let toSlot = 0; // a textura da capa que entra; a outra é a que sai
    const silkParams = (s: Scene) => ({ time: s.time, size: [s.width, s.height] });
    const paletteParams = (s: Scene) => ({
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
      silk_light: s.silkLight,
      count: s.count,
      veil: s.cover.veil,
      size: [s.width, s.height],
      pointer: s.pointer,
      panes: viewsOf(s.panes),
      style: viewsOf(s.style),
      clip: viewsOf(s.clip),
      fade: viewsOf(s.fade),
      edge: edgeOf(scale),
      ...paletteParams(s),
    });

    const first = createScene();
    first.width = Math.max(1, canvas.clientWidth);
    first.height = Math.max(1, canvas.clientHeight);
    const silk = effect(gpu, silkShader, {
      set: { params: silkParams(first) },
    });
    const glass = effect(gpu, glassShader, {
      set: {
        params: glassParams(first),
        bg: backdrop,
        bg_sampler: sampler(gpu, { minFilter: "linear", magFilter: "linear" }),
        cover_a: covers[0],
        cover_b: covers[1],
        cover_sampler: sampler(gpu, { minFilter: "linear", magFilter: "linear", mipmapFilter: "linear" }),
      },
    });
    await Promise.all([silk.compile(backdrop), glass.compile(screen)]);

    const draw = (s: Scene) => {
      // a seda (o campo) só é refeita quando o tempo dela anda ou a tela muda; o vidro, sempre
      const runField = gate.due(s.time, s.width, s.height);
      if (runField) silk.set({ params: silkParams(s) });
      glass.set({ params: glassParams(s) });
      frame(gpu, (f) => {
        if (runField) f.pass(backdrop, silk);
        f.pass(screen, glass);
      });
    };
    draw(first); // valida as duas passadas antes de assumir o WebGPU

    return {
      setCover(canvas) {
        toSlot = 1 - toSlot;
        if (!canvas) return;
        // a capa e as versões reduzidas dela (mipmaps, feitos na GPU): onde a dobra espreme a imagem, a leitura usa a menor
        gpu.gpu.queue.copyExternalImageToTexture({ source: canvas }, { texture: covers[toSlot].gpu }, [COVER_SIZE, COVER_SIZE]);
        generateMips(gpu.gpu, covers[toSlot].gpu);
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
