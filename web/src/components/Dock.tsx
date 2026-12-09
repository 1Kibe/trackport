import { createContext, useContext } from "react";

/** O espaço fixo no fim da coluna principal, onde o player (ou a barra do download) fica no fluxo da página. */
export const DockContext = createContext<HTMLElement | null>(null);
export const useDock = () => useContext(DockContext);

const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * Entrada e saída do card do player: ele cresce de altura zero, e os cards de cima ocupam o
 * espaço que sobra (ou devolvem) junto. O espaço entre cards entra na conta (o `gap` do CSS não
 * cobre um item que vai a zero; no celular a linha mora dentro da barra de baixo e não tem espaço em cima:
 * `gapOverride` 0). Com movimento reduzido, só o fade; a altura troca de uma vez.
 */
export function dockMotion(gapOverride?: number) {
  const wide = typeof matchMedia === "function" && !matchMedia("(max-width: 860px)").matches;
  const gap = gapOverride ?? (wide ? 16 : 12);
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) {
    return {
      initial: { opacity: 0, marginTop: gap },
      animate: { opacity: 1, marginTop: gap, transition: { duration: 0.15 } },
      exit: { opacity: 0, transition: { duration: 0.12 } },
    };
  }
  return {
    initial: { opacity: 0, height: 0, marginTop: 0, overflow: "hidden" },
    animate: {
      opacity: 1,
      height: "auto",
      marginTop: gap,
      transition: { duration: 0.3, ease: EASE },
      transitionEnd: { overflow: "visible" },
    },
    exit: { opacity: 0, height: 0, marginTop: 0, overflow: "hidden", transition: { duration: 0.2, ease: EASE } },
  };
}
