// O filtro que a barra lateral pede à tela Biblioteca ("Recentes", "Mais tocadas"). A tela pode ainda não
// estar montada: o pedido fica guardado até ela pegar, e quem já está montado é avisado na hora.

export type LibraryTab = "todas" | "recentes" | "mais";

let pending: LibraryTab | null = null;
const listeners = new Set<() => void>();

export function requestLibraryTab(tab: LibraryTab): void {
  pending = tab;
  listeners.forEach((fn) => fn());
}

/** O pedido que espera, uma vez só (depois disso, null até o próximo). */
export function takeLibraryTab(): LibraryTab | null {
  const tab = pending;
  pending = null;
  return tab;
}

/** Chama `fn` a cada pedido novo. Devolve o cancelamento. */
export function subscribeLibraryTab(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

// O filtro de texto que a busca (Ctrl+K) pede para a lista da Biblioteca, do mesmo jeito.
let pendingQuery: string | null = null;

export function requestLibraryQuery(query: string): void {
  pendingQuery = query;
  listeners.forEach((fn) => fn());
}

/** O texto pedido, uma vez só (depois disso, null até o próximo). */
export function takeLibraryQuery(): string | null {
  const q = pendingQuery;
  pendingQuery = null;
  return q;
}
