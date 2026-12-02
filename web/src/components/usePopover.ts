import { type RefObject, useEffect, useRef } from "react";

/**
 * Popover preso a um botão (o timer para dormir): fecha com clique fora e com Esc. O Esc fecha só
 * ele (não a tela por baixo, como a Tocando agora). O foco volta ao botão quando fecha pelo Esc, por
 * uma escolha dentro dele (devolve a função `close`) ou por um clique fora que não levou o foco para
 * outro lugar. `anchor` envolve o botão e o popover; `trigger` é o botão.
 */
export function usePopover(open: boolean, setOpen: (open: boolean) => void, anchor: RefObject<HTMLElement | null>, trigger: RefObject<HTMLElement | null>) {
  const set = useRef(setOpen);
  set.current = setOpen;

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (anchor.current?.contains(e.target as Node)) return;
      set.current(false);
      // o clique termina antes (o navegador move o foco no mousedown): se ele não foi para outro lugar, volta ao botão
      window.setTimeout(() => {
        const active = document.activeElement;
        if (!active || active === document.body || anchor.current?.contains(active)) trigger.current?.focus({ preventScroll: true });
      }, 0);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      set.current(false);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open, anchor, trigger]);

  /** fecha depois de uma escolha dentro do popover: o item clicado vai sumir, então o foco volta ao botão */
  return () => {
    set.current(false);
    trigger.current?.focus({ preventScroll: true });
  };
}
