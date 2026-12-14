type Page = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/**
 * Chama `fn` quando a página está à vista: já, ou assim que ela voltar. É para refazer o que a GPU perdeu
 * com o app no fundo: refeito ali, seria perdido de novo. Devolve o cancelamento.
 */
export function whenVisible(fn: () => void, page: Page = document): () => void {
  if (!page.hidden) {
    fn();
    return () => {};
  }
  const onChange = () => {
    if (page.hidden) return;
    stop();
    fn();
  };
  const stop = () => page.removeEventListener("visibilitychange", onChange);
  page.addEventListener("visibilitychange", onChange);
  return stop;
}
