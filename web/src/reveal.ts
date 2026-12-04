// A interface começa escondida (atributo data-loading no <html>, ver index.html e styles.css) e
// aparece de uma vez quando o fundo com o vidro líquido desenhou o primeiro quadro, para não
// mostrar a tela montando. Se a GPU demorar demais, ela aparece mesmo assim com o vidro do CSS.

const MAX_WAIT_MS = 3000;
let revealed = false;
const waiting = new Set<() => void>();

export function reveal() {
  if (revealed) return;
  revealed = true;
  delete document.documentElement.dataset.loading;
  const calls = [...waiting];
  waiting.clear();
  for (const fn of calls) fn();
}

export function isRevealed() {
  return revealed;
}

/**
 * Chama `fn` quando a interface aparecer, ou na hora se ela já apareceu. É para animações de
 * entrada (o logo, por exemplo) contarem o atraso a partir daí, e não rodarem escondidas.
 * Devolve o cancelamento.
 */
export function onReveal(fn: () => void): () => void {
  if (revealed) {
    fn();
    return () => {};
  }
  waiting.add(fn);
  return () => void waiting.delete(fn);
}

/** Garante que a interface aparece mesmo se o fundo nunca ficar pronto. */
export function revealAfterTimeout() {
  window.setTimeout(reveal, MAX_WAIT_MS);
}
