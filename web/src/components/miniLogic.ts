import { releaseDecision, type Release } from "./gesture";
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

/** Troca de música arrastando para o lado: 70 px ou 0,5 px/ms, nos dois sentidos. */
export const MINI_SIDE = { axis: "x", distance: 70, velocity: 0.5, both: true } as const;
/** Abre o Tocando agora arrastando para cima: -36 px ou -0,4 px/ms. */
export const MINI_UP = { axis: "y", distance: -36, velocity: -0.4 } as const;
/** Quanto a linha sai (px) ao trocar, para que lado ela volta (de ∓) e quanto dura cada metade (ms). */
export const MINI_SLIDE_OUT = 280;
export const MINI_SLIDE_IN = 120;
export const MINI_SLIDE_MS = 170;

/** O que o arraste do mini player faz ao soltar: esquerda = próxima, direita = anterior, cima = abrir. */
export function miniSwipe(r: Release): "next" | "prev" | "open" | null {
  if (releaseDecision(r, MINI_SIDE) === "commit") {
    // passou da distância: vale o sentido do arraste; senão, o do arremesso
    const dir = Math.abs(r.dx) >= Math.abs(MINI_SIDE.distance) ? r.dx : r.vx;
    return dir < 0 ? "next" : "prev";
  }
  if (releaseDecision(r, MINI_UP) === "commit") return "open";
  return null;
}
