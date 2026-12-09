/** Duração da descida da folha: o CSS lê o mesmo valor (`--sheet-out`), então não podem divergir. */
export const CLOSE_MS = 200;
/** Com `prefers-reduced-motion`: só a troca de opacidade, curta. */
export const CLOSE_MS_REDUCED = 120;

export const closeMs = (): number =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? CLOSE_MS_REDUCED : CLOSE_MS;

interface Hooks {
  onMount: () => void;
  onUnmount: () => void;
  onClaim: () => void;
  onRelease: () => void;
  /** duração da descida; lida a cada fechamento */
  closeMs?: () => number;
}

/**
 * O ciclo de vida da folha, sem React: abrir monta e pega a vaga (`claim`); fechar solta a vaga na hora
 * e só desmonta depois da descida; reabrir durante a descida cancela a desmontagem.
 */
export function createSheetLife(h: Hooks) {
  let open = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  return {
    setOpen(next: boolean) {
      if (next === open) return;
      open = next;
      stop();
      if (next) {
        h.onMount();
        h.onClaim();
      } else {
        h.onRelease();
        timer = setTimeout(h.onUnmount, (h.closeMs ?? closeMs)());
      }
    },
    /** o componente saiu da tela */
    dispose() {
      stop();
      if (open) h.onRelease();
      open = false;
    },
  };
}
