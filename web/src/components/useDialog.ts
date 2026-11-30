import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// janelas abertas, da mais antiga para a mais nova: só a de cima responde a Esc e a Tab
const stack: symbol[] = [];

const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);

/**
 * Comportamento de janela de verdade (WAI-ARIA dialog): o foco entra na janela, fica preso nela,
 * Esc fecha, o resto da página fica inerte para leitores de tela e o foco volta ao botão que
 * abriu a janela quando ela fecha. Redesenhos da página por trás (eventos do servidor) não mexem
 * no foco: o efeito só roda ao abrir e ao fechar.
 */
export function useDialog(ref: RefObject<HTMLElement | null>, onClose: () => void, opener: HTMLElement | null) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const me = Symbol("dialog");
    stack.push(me);

    // o resto da página fica inerte; guarda o que já era para devolver igual
    const shell = root.closest<HTMLElement>("body > *");
    const dimmed = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== shell && !el.hasAttribute("inert") && !["SCRIPT", "STYLE"].includes(el.tagName),
    );
    dimmed.forEach((el) => el.setAttribute("inert", ""));

    const start = root.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(root)[0] ?? root;
    start.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
      } else if (e.key === "Tab") {
        const list = focusables(root);
        if (!list.length) {
          e.preventDefault();
          return root.focus();
        }
        const first = list[0];
        const last = list[list.length - 1];
        const active = document.activeElement;
        if (!root.contains(active)) {
          e.preventDefault();
          first.focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (stack[stack.length - 1] === me && e.target instanceof Node && !root.contains(e.target)) (focusables(root)[0] ?? root).focus();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);

    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      const at = stack.indexOf(me);
      if (at >= 0) stack.splice(at, 1);
      dimmed.forEach((el) => el.removeAttribute("inert"));
      // o foco volta para quem abriu (se ainda existe)
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
    // abre e fecha uma vez: mudanças de `opener` ou da página não devem refazer o foco
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Há alguma janela de escolha de áudio aberta? (as outras janelas deixam o Esc para ela) */
export const hasAudioDialog = () => !!document.querySelector("[data-audio-dialog]");
