/**
 * Aviso curto do que acabou de mudar, com Desfazer (computador e celular). Sem estado do React fora de
 * `UndoNotice`. O `topNotice` continua sendo o do celular para o que não se desfaz.
 */
export const UNDO_MS = 6000;

export interface UndoView {
  text: string;
  /** sem ele, o aviso só informa */
  undo?: () => void;
  tone?: "ok" | "danger";
}

type Listener = (view: UndoView | null) => void;

const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | null = null;

function emit(view: UndoView | null) {
  for (const fn of [...listeners]) fn(view);
}

/** Mostra o aviso no lugar do anterior e reinicia a contagem. */
export function showUndo(view: UndoView): void {
  if (timer !== null) clearTimeout(timer);
  emit(view);
  timer = setTimeout(hideUndo, UNDO_MS);
}

export function hideUndo(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  emit(null);
}

export function subscribeUndo(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
