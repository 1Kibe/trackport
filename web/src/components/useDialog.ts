import { type RefObject, useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// janelas abertas, da mais antiga para a mais nova: só a de cima responde a Esc e a Tab
const stack: symbol[] = [];
// quantas janelas deixaram cada elemento inerte: com a saída animada, a janela que sai desmonta depois
// de a nova abrir (Detalhes -> Trocar áudio), e o elemento só volta quando nenhuma precisa mais dele
const inertBy = new Map<HTMLElement, number>();

const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);

/**
 * Um gesto em andamento dentro da janela (uma música na mão, na fila) fica com o Esc para ele: a janela só
 * volta a responder depois de chamar a função devolvida.
 */
export function holdEscape(): () => void {
  const me = Symbol("gesto");
  stack.push(me);
  return () => {
    const at = stack.indexOf(me);
    if (at >= 0) stack.splice(at, 1);
  };
}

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

    // o resto da página fica inerte; o que já era inerte por outro motivo fica como está
    const shell = root.closest<HTMLElement>("body > *");
    const dimmed = [...document.body.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el !== shell && (inertBy.has(el) || !el.hasAttribute("inert")) && !["SCRIPT", "STYLE"].includes(el.tagName),
    );
    dimmed.forEach((el) => {
      inertBy.set(el, (inertBy.get(el) ?? 0) + 1);
      el.setAttribute("inert", "");
    });

    const start = root.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(root)[0] ?? root;
    start.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation(); // ouvido na captura: o que está por baixo não recebe este Esc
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
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);

    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
      const at = stack.indexOf(me);
      const top = at >= 0 && at === stack.length - 1;
      if (at >= 0) stack.splice(at, 1);
      dimmed.forEach((el) => {
        const n = (inertBy.get(el) ?? 1) - 1;
        if (n > 0) return void inertBy.set(el, n);
        inertBy.delete(el);
        el.removeAttribute("inert");
      });
      // o foco volta para quem abriu (se ainda existe), a não ser que outra janela já tenha aberto por cima
      if (top && opener?.isConnected) opener.focus({ preventScroll: true });
    };
    // abre e fecha uma vez: mudanças de `opener` ou da página não devem refazer o foco
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * Quando a tela dentro da janela muda (`screen`) e o botão em foco some, o foco vai para o elemento
 * principal da tela nova. Se o foco ainda está em algum lugar, fica como está.
 */
export function useRefocus(screen: string) {
  const shown = useRef(screen);
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    if (document.activeElement && document.activeElement !== document.body) return;
    document.querySelector<HTMLElement>("[data-audio-dialog] [data-autofocus]")?.focus({ preventScroll: true });
  }, [screen]);
}
