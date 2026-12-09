import { createContext } from "react";

/** Quanto a tela rola até o título grande virar a barra fina. */
export const COLLAPSE_AT = 56;

/** O título grande já subiu o bastante para dar lugar à barra fina? (rolagem negativa é o elástico do iOS) */
export function titleCollapsed(scrollTop: number, threshold = COLLAPSE_AT): boolean {
  return scrollTop >= threshold;
}

/** A barra fina só existe no celular em pé: deitado (altura até 500 px) o título grande fica e não há barra. */
export const TOP_BAR_QUERY = "(max-width: 860px) and (min-height: 501px)";

/** O título da tela está encolhido? Sem barra fina (celular deitado) nunca, para o título grande não sumir sem ter para onde ir. */
export function collapsedFor(scrollTop: number, topBar: boolean): boolean {
  return topBar && titleCollapsed(scrollTop);
}

/**
 * A rolagem da tela, dada pelo `ViewFrame`: se o título já encolheu, como voltar ao topo e se a tela está
 * presente (a que sai na troca de aba não põe a barra fina dela, para nunca haver duas empilhadas).
 */
export const ScrollContext = createContext<{ collapsed: boolean; toTop: () => void; present: boolean }>({
  collapsed: false,
  toTop: () => {},
  present: true,
});

/** O encaixe fixo no topo da tela, onde a barra fina entra por portal (mesmo padrão do `DockContext`). */
export const TopSlotContext = createContext<HTMLElement | null>(null);
