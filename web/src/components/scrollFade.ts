import { useEffect, type RefObject } from "react";

/** Celular deitado (e janela baixa): a mesma faixa de `@media (max-height: 500px)` em layout.css. */
export const SHORT_SCREEN = "(max-height: 500px)";

/**
 * Em que lados da área que rola ainda há conteúdo escondido. `pos` é o quanto já rolou, `client` o
 * tamanho visível e `total` o tamanho do conteúdo. Folga de 1 px por causa de arredondamento da rolagem;
 * se tudo cabe, nenhum lado esmaece.
 */
export function fadeEdges(pos: number, client: number, total: number): { start: boolean; end: boolean } {
  if (total <= client + 1) return { start: false, end: false };
  return { start: pos > 1, end: pos + client < total - 1 };
}

/**
 * Marca `data-fade-start` e `data-fade-end` na área que rola, para o CSS esmaecer só o lado que ainda
 * tem conteúdo (ver `[data-fade-*]` em scroll.css). Mexe direto no elemento: rolar não renderiza nada.
 * Com `on` falso nada é marcado (uma área que só rola em algumas telas, como o celular deitado).
 */
export function useScrollFade(ref: RefObject<HTMLElement | null>, axis: "x" | "y" = "y", key?: unknown, on = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    const update = () => {
      const { start, end } =
        axis === "y"
          ? fadeEdges(el.scrollTop, el.clientHeight, el.scrollHeight)
          : fadeEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
      if (start) el.setAttribute("data-fade-start", "");
      else el.removeAttribute("data-fade-start");
      if (end) el.setAttribute("data-fade-end", "");
      else el.removeAttribute("data-fade-end");
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    const watch = () => {
      observer?.observe(el);
      for (const child of Array.from(el.children)) observer?.observe(child);
    };
    watch();
    // item novo na lista (um download que começou, um aviso abaixo do campo): mede de novo
    const added =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            watch();
            update();
          });
    added?.observe(el, { childList: true });
    return () => {
      el.removeEventListener("scroll", update);
      observer?.disconnect();
      added?.disconnect();
      el.removeAttribute("data-fade-start");
      el.removeAttribute("data-fade-end");
    };
    // `key` muda quando o elemento é trocado (o conteúdo de outra aba, por exemplo): liga de novo nele
  }, [ref, axis, key, on]);
}
