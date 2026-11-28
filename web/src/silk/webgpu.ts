// Fundo com vgpu (WebGPU). Se o navegador não tiver WebGPU, ou o primeiro quadro falhar,
// a função levanta erro e o componente troca para WebGL num canvas novo.
import { effect, frame, init, surface } from "vgpu";
import silkShader from "./silk.wgsl";
import type { Renderer } from "./webgl";

export async function createWebGPURenderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  if (!("gpu" in navigator)) throw new Error("WebGPU indisponível");
  const gpu = await init();
  const target = surface(gpu, canvas, { dpr: 0.5, autoResize: true });
  const params = { time: 0, light: 0, aspect: 1, pad: 0 };
  const silk = effect(gpu, silkShader, { set: { params } });
  const draw = (time: number, light: number) => {
    params.time = time;
    params.light = light;
    params.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    silk.set({ params });
    frame(gpu, (f) => {
      f.pass(target, silk);
    });
  };
  try {
    draw(0, 0); // valida pipeline e surface antes de assumir o WebGPU
  } catch (err) {
    silk.dispose();
    gpu.dispose();
    throw err;
  }
  return {
    resize() {
      /* a surface acompanha o tamanho do canvas sozinha (autoResize) */
    },
    draw,
    dispose() {
      silk.dispose();
      gpu.dispose();
    },
  };
}
