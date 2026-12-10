/** O pedaço de `window.history` que a pilha usa (os testes passam um falso). */
export interface HistoryLike {
  pushState(data: unknown, unused: string): void;
  back(): void;
  readonly state: unknown;
}

/**
 * A pilha do "voltar" do celular: cada camada aberta (folha, Tocando agora) grava uma entrada no histórico
 * com a mesma URL, e o botão de voltar do aparelho fecha a de cima antes de voltar de aba.
 */
export function createBackStack(h: HistoryLike) {
  const layers: { id: string; close: () => void }[] = [];
  // `back()` chamado por nós gera um `popstate` que não é do usuário; cada um é ignorado
  let ignore = 0;
  // Entrada `{ layer }` que sobrou de antes de recarregar (ou de um WebView restaurado): não há camada para ela,
  // então o voltar não faria nada. Pula, uma por vez, cada uma por seu próprio `popstate`.
  const skipStale = (): void => {
    const st = h.state;
    if (ignore === 0 && layers.length === 0 && typeof st === "object" && st !== null && "layer" in st) {
      ignore++;
      h.back();
    }
  };
  skipStale();
  // Cuidado: uma camada que navegue (mude `location.hash`) e feche no mesmo instante teria a navegação desfeita
  // pelo `back()` de `closed`. Hoje nenhuma camada faz isso. A busca (CommandPalette, só no computador) fecha e
  // navega, e por isso não é uma camada do voltar.
  return {
    /** A camada abriu: grava a entrada. Reabrir um `id` que já está na pilha não duplica. */
    open(id: string, close: () => void): void {
      const have = layers.find((l) => l.id === id);
      if (have) {
        have.close = close;
        return;
      }
      layers.push({ id, close });
      h.pushState({ layer: id }, "");
    },
    /** A camada fechou pela interface: sai da pilha e consome a entrada dela. */
    closed(id: string): void {
      const i = layers.findIndex((l) => l.id === id);
      if (i < 0) return;
      layers.splice(i, 1);
      ignore++;
      h.back();
    },
    /** `popstate`: fecha a camada de cima. Sem camada, o voltar é o do histórico de abas, que já existe. */
    pop(): void {
      if (ignore > 0) {
        ignore--;
        skipStale();
        return;
      }
      const top = layers.pop();
      if (top) top.close();
      else skipStale();
    },
  };
}

let shared: ReturnType<typeof createBackStack> | null = null;

/** A pilha única do app, ligada a `window.history`; nasce no primeiro uso (testes e SSR não tocam em `window`). */
export function backStack(): ReturnType<typeof createBackStack> {
  if (!shared) {
    shared = createBackStack(window.history);
    window.addEventListener("popstate", () => shared?.pop());
  }
  return shared;
}
