/**
 * Chave estável de cada posição da fila, para a lista animar quem sai e quem muda de lugar. A chave
 * vem do próprio objeto da música: tirar ou mover uma música não troca o objeto das outras, e "Tocar a
 * seguir" e "Adicionar à fila" põem uma cópia, então a mesma música duas vezes tem duas chaves. Se o
 * mesmo objeto aparecer de novo na fila, a repetição ganha um sufixo, e as chaves nunca se repetem.
 */
export function createQueueKeys(): (queue: readonly object[]) => string[] {
  const known = new WeakMap<object, string>();
  let next = 0;
  return (queue) => {
    const seen = new Map<string, number>();
    return queue.map((song) => {
      let key = known.get(song);
      if (!key) {
        key = `q${++next}`;
        known.set(song, key);
      }
      const times = seen.get(key) ?? 0;
      seen.set(key, times + 1);
      return times ? `${key}~${times}` : key;
    });
  };
}

/**
 * Quem a lista moveu, de onde e para onde na fila: `keys` é a ordem da fila, `order` a ordem na tela
 * depois do arraste (ou das setas). Nada mudou, ou a chave não está na fila: null.
 */
export function movedTo(keys: readonly string[], order: readonly string[], key: string): { from: number; to: number } | null {
  const from = keys.indexOf(key);
  const to = order.indexOf(key);
  if (from < 0 || to < 0 || from === to) return null;
  return { from, to };
}
