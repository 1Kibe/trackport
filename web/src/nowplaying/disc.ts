// A porta de entrada do CD holográfico: escolhe o desenho (renderBackend.ts, o mesmo da seda), carrega só
// o módulo dele (o WebGL2 não puxa o vgpu) e, se o primeiro falhar, tenta o outro. Sem nenhum, lança erro
// e a tela usa o CD em CSS.
import { readRenderEnv, renderOrder } from "../renderBackend";
import type { HoloDisc } from "./discLoop";

export type { HoloDisc } from "./discLoop";

/** Há algum desenho de GPU para tentar (e `?render=css` não o desligou). */
export function canDrawDisc(): boolean {
  return renderOrder(readRenderEnv()).some((m) => m !== "css");
}

export async function createDisc(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }): Promise<HoloDisc> {
  const modes = renderOrder(readRenderEnv()).filter((m) => m !== "css");
  let error: unknown = new Error("sem GPU");
  for (const mode of modes) {
    try {
      if (mode === "webgl") return await (await import("./holoDiscGL")).createHoloDiscGL(canvas, opts);
      return await (await import("./holoDisc")).createHoloDisc(canvas, opts);
    } catch (err) {
      error = err;
    }
  }
  throw error;
}
