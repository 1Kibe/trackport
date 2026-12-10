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
 * Liga ou desliga o atributo só se ele mudou: regravar o mesmo valor (a cada evento de rolagem, a cada
 * aviso do ResizeObserver) já invalidava o estilo da área, e quem lesse o layout em seguida (outro
 * ResizeObserver, a seda) pagava um recálculo da página inteira.
 */
export function markEdge(el: Pick<Element, "hasAttribute" | "setAttribute" | "removeAttribute">, name: string, on: boolean) {
  if (el.hasAttribute(name) === on) return;
  if (on) el.setAttribute(name, "");
  else el.removeAttribute(name);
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
      // escondida (display: none, como a página atrás do Tocando agora): fica como estava. Desmarcar aqui
      // e marcar de novo ao voltar recalculava a área inteira no quadro em que ela reaparece
      if (!el.clientWidth && !el.clientHeight) return;
      const { start, end } =
        axis === "y"
          ? fadeEdges(el.scrollTop, el.clientHeight, el.scrollHeight)
          : fadeEdges(el.scrollLeft, el.clientWidth, el.scrollWidth);
      markEdge(el, "data-fade-start", start);
      markEdge(el, "data-fade-end", end);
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
