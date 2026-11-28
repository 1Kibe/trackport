// A interface começa escondida (atributo data-loading no <html>, ver index.html e styles.css) e
// aparece de uma vez quando o fundo com o vidro líquido desenhou o primeiro quadro, para não
// mostrar a tela montando. Se a GPU demorar demais, ela aparece mesmo assim com o vidro do CSS.

const MAX_WAIT_MS = 3000;
let revealed = false;

export function reveal() {
  if (revealed) return;
  revealed = true;
  delete document.documentElement.dataset.loading;
}

export function isRevealed() {
  return revealed;
}

/** Garante que a interface aparece mesmo se o fundo nunca ficar pronto. */
export function revealAfterTimeout() {
  window.setTimeout(reveal, MAX_WAIT_MS);
}
