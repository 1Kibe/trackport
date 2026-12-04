/**
 * Curvas das animações da interface: a entrada chega devagar no fim (ease-out) e a saída vai embora
 * rápido (ease-in), com tempos menores na saída. EASE_OUT é o mesmo `--ease-out` do CSS.
 */
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN = [0.4, 0, 1, 1] as const;
export const CSS_EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
export const CSS_EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";

/** A pessoa pediu menos movimento no sistema: alturas e deslocamentos viram só fade. */
export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
