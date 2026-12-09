import { createContext } from "react";

/** Quanto a tela rola até o título grande virar a barra fina. */
export const COLLAPSE_AT = 56;

/** O título grande já subiu o bastante para dar lugar à barra fina? (rolagem negativa é o elástico do iOS) */
export function titleCollapsed(scrollTop: number, threshold = COLLAPSE_AT): boolean {
  return scrollTop >= threshold;
}

/** A rolagem da tela, dada pelo `ViewFrame`: se o título já encolheu e como voltar ao topo. */
export const ScrollContext = createContext<{ collapsed: boolean; toTop: () => void }>({ collapsed: false, toTop: () => {} });

/** O encaixe fixo no topo da tela, onde a barra fina entra por portal (mesmo padrão do `DockContext`). */
export const TopSlotContext = createContext<HTMLElement | null>(null);
