// Fundo com vgpu (WebGPU). Se o navegador não tiver WebGPU, ou o primeiro quadro falhar,
// a função levanta erro e o componente troca para WebGL num canvas novo.
import { effect, frame, init, surface } from "vgpu";
import { createScene, MAX_PANES, type Renderer, type Scene } from "./scene";
import silkShader from "./silk.wgsl";

/** Fatias de 4 floats que o vgpu aceita como array<vec4f>, sem copiar a cada quadro. */
function vec4s(arr: Float32Array): Float32Array[] {
  return Array.from({ length: MAX_PANES }, (_, i) => arr.subarray(i * 4, i * 4 + 4));
}

export async function createWebGPURenderer(canvas: HTMLCanvasElement): Promise<Renderer> {
  if (!("gpu" in navigator)) throw new Error("WebGPU indisponível");
  const gpu = await init();
  const target = surface(gpu, canvas, { dpr: 0.5, autoResize: true });
  let views = new WeakMap<Float32Array, Float32Array[]>();
  const viewsOf = (arr: Float32Array) => {
    let v = views.get(arr);
    if (!v) views.set(arr, (v = vec4s(arr)));
    return v;
  };
  const paramsOf = (s: Scene) => ({
    time: s.time,
    light: s.light,
    count: s.count,
    size: [s.width, s.height],
    pointer: s.pointer,
    panes: viewsOf(s.panes),
    style: viewsOf(s.style),
  });
  const first = createScene();
  first.width = Math.max(1, canvas.clientWidth);
  first.height = Math.max(1, canvas.clientHeight);
  const silk = effect(gpu, silkShader, { set: { params: paramsOf(first) } });
  const draw = (s: Scene) => {
    silk.set({ params: paramsOf(s) });
    frame(gpu, (f) => {
      f.pass(target, silk);
    });
  };
  try {
    draw(first); // valida pipeline e surface antes de assumir o WebGPU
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
      views = new WeakMap();
      silk.dispose();
      gpu.dispose();
    },
  };
}
