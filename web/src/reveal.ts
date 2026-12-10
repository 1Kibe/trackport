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

/**
 * Chama `fn` depois da primeira pintura com conteúdo da página (first-contentful-paint), ou em `limitMs`
 * se o navegador não avisar. É para o trabalho de GPU que pode esperar (o worker de desenho) não
 * disputar a GPU com essa pintura. Devolve o cancelamento.
 */
export function afterFirstPaint(fn: () => void, limitMs = 3000): () => void {
  let done = false;
  let observer: PerformanceObserver | null = null;
  const stop = () => {
    done = true;
    observer?.disconnect();
    clearTimeout(timer);
  };
  const run = () => {
    if (done) return;
    stop();
    fn();
  };
  const timer = setTimeout(run, limitMs);
  try {
    observer = new PerformanceObserver((list) => {
      if (list.getEntriesByName("first-contentful-paint").length) run();
    });
    observer.observe({ type: "paint", buffered: true });
  } catch {
    // sem PerformanceObserver ou sem o tipo "paint": vale o tempo limite
  }
  return stop;
}

/** Garante que a interface aparece mesmo se o fundo nunca ficar pronto. */
export function revealAfterTimeout() {
  window.setTimeout(reveal, MAX_WAIT_MS);
}
