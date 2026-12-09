import { useCallback, useRef } from "react";

/** Linhas de 58 a 64 px (`--row-h`): a lista de músicas nunca fica com menos de 3 (mesmo valor de min-height em layout.css). */
export const MIN_LIST = 216;

/** Altura que sobra para a lista: o card menos tudo o que não é a lista (resumo, cabeçalho, folgas). */
export function listRoom(clientHeight: number, scrollHeight: number, blockHeight: number): { room: number; solo: boolean } {
  const other = scrollHeight - blockHeight;
  const room = clientHeight - other;
  return { room, solo: room < MIN_LIST };
}

/**
 * Nunca duas barras de rolagem aninhadas no card do download. Com altura para o resumo e 3 linhas, só a
 * lista rola. Sem ela, o card vira UMA área que rola (data-solo): o resumo e a lista sobem juntos e a
 * lista perde a rolagem própria (ver `.list-card.job[data-solo]` em layout.css). Devolve a ref do card.
 */
export function useSoloScroll(): (card: HTMLElement | null) => void {
  const off = useRef<(() => void) | null>(null);
  return useCallback((card: HTMLElement | null) => {
    off.current?.();
    off.current = null;
    if (!card) return;
    const block = card.querySelector<HTMLElement>(".track-block");
    const update = () => {
      const b = card.querySelector<HTMLElement>(".track-block") ?? block;
      if (!b) return;
      const { solo } = listRoom(card.clientHeight, card.scrollHeight, b.offsetHeight);
      if (card.hasAttribute("data-solo") !== solo) card.toggleAttribute("data-solo", solo);
    };
    const ro = new ResizeObserver(update);
    ro.observe(card);
    if (block) ro.observe(block);
    const mo = new MutationObserver(update);
    mo.observe(card, { childList: true, subtree: true });
    update();
    off.current = () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
}
