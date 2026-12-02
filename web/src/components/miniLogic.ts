import { CSS_EASE_IN, CSS_EASE_OUT } from "../motion/tokens";

/** Entrada e saída do mini player, em ms: tempos de janela (a saída é mais curta). */
export const MINI_IN_MS = 200;
export const MINI_OUT_MS = 140;

export interface MiniFrames {
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

/**
 * Quadros da entrada ("in") e da saída ("out") do mini player, para `element.animate`. A animação
 * roda no próprio elemento, então vale também dentro da janela do Picture-in-Picture (que tem o
 * próprio relógio, e não depende dos quadros da janela principal). Com movimento reduzido, só o
 * fade. A saída não tem quadro inicial: parte de onde estiver (uma entrada pela metade, por exemplo)
 * e fica no fim até o mini player sair da tela.
 */
export function miniFrames(dir: "in" | "out", reduced: boolean): MiniFrames {
  if (dir === "in") {
    return {
      keyframes: reduced
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: "scale(0.96)" },
            { opacity: 1, transform: "none" },
          ],
      options: { duration: MINI_IN_MS, easing: CSS_EASE_OUT },
    };
  }
  return {
    keyframes: [reduced ? { opacity: 0 } : { opacity: 0, transform: "scale(0.97)" }],
    options: { duration: MINI_OUT_MS, easing: CSS_EASE_IN, fill: "forwards" },
  };
}

/** Quanto da barra de progresso fica cheio, de 0 a 1 (vai no `scaleX`). */
export function progressScale(time: number, duration: number): number {
  if (!(duration > 0) || !Number.isFinite(time)) return 0;
  return Math.min(1, Math.max(0, time / duration));
}
