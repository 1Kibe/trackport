// A janela de linhas de uma lista longa: só as linhas perto da área visível existem no DOM, e o resto
// vira um espaço da altura delas. Contas puras aqui; quem mede e escuta a rolagem é useListWindow.

export interface ListWindow {
  /** primeira linha desenhada */
  start: number;
  /** uma depois da última desenhada */
  end: number;
}

/**
 * As linhas a desenhar. `offset`: onde a primeira linha da lista começa, na rolagem de quem rola
 * (px); `viewTop` e `viewHeight`: a parte à vista. A janela anda em degraus de `step` linhas, para a
 * lista não redesenhar a cada linha que passa, e sempre tem ao menos `step` linhas (a medida da altura
 * de uma linha sai delas).
 */
export function listWindow(o: { count: number; pitch: number; offset: number; viewTop: number; viewHeight: number; overscan: number; step: number }): ListWindow {
  const { count, pitch, step } = o;
  if (count <= 0 || pitch <= 0) return { start: 0, end: Math.min(count, step) };
  const first = Math.floor((o.viewTop - o.offset) / pitch);
  const last = Math.ceil((o.viewTop + o.viewHeight - o.offset) / pitch);
  const start = Math.min(Math.max(0, Math.floor((first - o.overscan) / step) * step), Math.max(0, count - step));
  const end = Math.min(count, Math.max(start + step, Math.ceil((last + o.overscan) / step) * step));
  return { start, end };
}

/** A linha que está em `y` (na rolagem de quem rola), dentro da lista; -1 fora dela. */
export function rowAt(y: number, o: { count: number; pitch: number; offset: number }): number {
  if (o.count <= 0 || o.pitch <= 0) return -1;
  const i = Math.floor((y - o.offset) / o.pitch);
  return Math.min(Math.max(i, 0), o.count - 1);
}

/** Quem rola a lista: o ancestral mais próximo com rolagem de verdade; null quando é a página. */
export function scrollParent(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === "auto" || y === "scroll") && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}
