/** Aviso curto no topo da tela (celular): texto que some sozinho. Sem estado do React fora de `TopNotice`. */
export const NOTICE_MS = 1700;

type Listener = (text: string | null) => void;

const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | null = null;

function emit(text: string | null) {
  for (const fn of [...listeners]) fn(text);
}

/** Mostra o texto; um aviso novo reinicia a contagem. */
export function showTopNotice(text: string): void {
  if (timer !== null) clearTimeout(timer);
  emit(text);
  timer = setTimeout(() => {
    timer = null;
    emit(null);
  }, NOTICE_MS);
}

export function subscribeTopNotice(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
