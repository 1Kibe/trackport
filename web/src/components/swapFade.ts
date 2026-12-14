import { type RefObject, useLayoutEffect, useRef } from "react";
import { CSS_EASE_OUT, reducedMotion } from "../motion/tokens";

/**
 * O conteúdo que troca junto com uma aba (a seção de Ajustes, o download escolhido) entra com um fade curto,
 * subindo 6 px, como as listas da Biblioteca. Vale para os elementos com `data-swap` dentro de `root`. Ao
 * abrir a tela nada acontece aqui: ela já entra com o fade dela.
 */
export function useSwapFade(root: RefObject<HTMLElement | null>, key: string) {
  const shown = useRef(key);
  useLayoutEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    const frames: Keyframe[] = reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, translate: "0 6px" }, { opacity: 1, translate: "0 0" }];
    for (const el of root.current?.querySelectorAll<HTMLElement>("[data-swap]") ?? []) el.animate(frames, { duration: 200, easing: CSS_EASE_OUT });
  }, [root, key]);
}
