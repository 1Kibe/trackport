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

/**
 * Altura (px) da zona em cada ponta da lista onde a rolagem sozinha liga, com uma música na mão: cerca de uma
 * linha e meia. Menor, é difícil de acertar com o dedo; maior, a lista anda quando a pessoa só quer soltar ali perto.
 */
export function edgeZone(viewport: number): number {
  return Math.min(Math.max(viewport * 0.14, 48), 88);
}

/** Velocidade (px/s) da rolagem sozinha encostado na ponta: umas 23 músicas por segundo. */
export const EDGE_SPEED = 1400;

/**
 * Velocidade conforme a distância da ponta (px; negativa = passou dela). Na entrada da zona é quase nada e sobe
 * com o quadrado do caminho andado: no meio dela, um quarto da máxima. `reach` é quanto da zona já vale: a
 * inteira, ou menos, se a música foi pega já ali dentro.
 */
export function edgeSpeed(distance: number, reach: number): number {
  const way = Math.min(Math.max((reach - distance) / Math.max(reach, 24), 0), 1);
  return EDGE_SPEED * way * way;
}

/**
 * Lugar da fila para o meio da música na mão (`y`, px do começo da lista). Só troca 4 px depois da divisa,
 * para não ficar indo e voltando com o ponteiro parado em cima dela.
 */
export function dropIndex(o: { y: number; pitch: number; count: number; current: number }): number {
  const fromMiddle = o.y / o.pitch - (o.current + 0.5);
  if (Math.abs(fromMiddle) <= 0.5 + 4 / o.pitch) return o.current;
  return Math.min(Math.max(Math.floor(o.y / o.pitch), 0), o.count - 1);
}

/** Quantas linhas a linha `i` anda para abrir espaço enquanto a `from` vai para o lugar `to`. */
export function rowShift(i: number, from: number, to: number): number {
  if (i === from) return to - from;
  if (i > from && i <= to) return -1;
  if (i < from && i >= to) return 1;
  return 0;
}

/** Entre `min` e `max` acompanha o ponteiro; fora, resiste e para em 6 px: mais que isso sairia pelo canto da folha. */
export function rubber(y: number, min: number, max: number): number {
  const over = y < min ? y - min : y > max ? y - max : 0;
  return Math.min(Math.max(y, min), max) + Math.sign(over) * 6 * (1 - Math.exp(-Math.abs(over) / 24));
}
