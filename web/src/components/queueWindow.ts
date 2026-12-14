/**
 * Janela da fila: com milhares de músicas só as linhas perto da área visível existem no DOM (o resto
 * é um espaço da altura delas), porque o motion mede o layout de cada linha desenhada.
 */
export interface QueueWindow {
  /** primeira linha desenhada */
  start: number;
  /** uma depois da última linha desenhada */
  end: number;
  /** altura do espaço antes da primeira linha (0 se ela é a primeira), já sem o vão entre filhos */
  before: number;
  /** altura do espaço depois da última linha (0 se ela é a última), já sem o vão entre filhos */
  after: number;
}

export function queueWindow(o: { count: number; scrollTop: number; viewport: number; row: number; gap: number; overscan: number }): QueueWindow {
  const { count, row, gap, overscan } = o;
  if (count <= 0) return { start: 0, end: 0, before: 0, after: 0 };
  const pitch = row + gap;
  const first = Math.min(Math.max(0, Math.floor(o.scrollTop / pitch)), count - 1);
  const last = Math.min(Math.max(first + 1, Math.ceil((o.scrollTop + o.viewport) / pitch)), count);
  const start = Math.max(0, first - overscan);
  const end = Math.min(count, last + overscan);
  return {
    start,
    end,
    before: start > 0 ? start * pitch - gap : 0,
    after: end < count ? (count - end) * pitch - gap : 0,
  };
}

/** Ordem completa depois de a lista reordenar só as linhas desenhadas (`shown` entra no lugar de [start, end)). */
export function spliceWindow<T>(order: readonly T[], start: number, end: number, shown: readonly T[]): T[] {
  return [...order.slice(0, start), ...shown, ...order.slice(end)];
}

/**
 * Para onde a fila aberta rola quando a música muda de `from` para `to` (linhas; -1 = nenhuma): a nova
 * atual vai para o topo, como ao abrir. Se a pessoa rolou para longe da atual, a lista só sai do lugar
 * com `idle` (ela largou a fila faz um tempo). Perto, desliza; longe, vai direto.
 */
export function followScroll(o: { from: number; to: number; scrollTop: number; viewport: number; row: number; gap: number; idle: boolean }): { top: number; smooth: boolean } | null {
  if (o.to < 0) return null;
  const pitch = o.row + o.gap;
  const top = o.to * pitch;
  if (o.from < 0) return { top, smooth: false };
  const was = o.from * pitch;
  const seen = was + o.row > o.scrollTop && was < o.scrollTop + o.viewport;
  if (!seen && !o.idle) return null;
  return { top, smooth: Math.abs(top - o.scrollTop) <= o.viewport };
}

/** Se apertar ali pega a música: com o mouse, a linha toda; com o dedo ou a caneta, só a alça (o resto da linha rola a lista). */
export function grabsRow(pointerType: string, onGrip: boolean): boolean {
  return onGrip || pointerType === "mouse";
}
