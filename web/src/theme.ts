import { useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";

export type Theme = "dark" | "light";
const KEY = "trackport-theme";

export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* armazenamento bloqueado: segue o sistema */
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Cor do fundo do tema para a barra do navegador; vale para os dois metas, pois o tema do app pode diferir do sistema. */
function syncThemeColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  if (!bg) return;
  document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => (m.content = bg));
}

/**
 * Tema claro/escuro. A troca acontece num círculo que nasce do botão (View Transitions);
 * sem suporte ou com movimento reduzido, troca com uma transição curta de cor.
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    syncThemeColor();
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      /* sem armazenamento: vale só nesta sessão */
    }
  }, [theme]);

  const toggle = useCallback(
    (origin?: HTMLElement | null) => {
      const next: Theme = theme === "dark" ? "light" : "dark";
      const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
      if (!doc.startViewTransition || prefersReducedMotion()) {
        setTheme(next);
        return;
      }
      const rect = origin?.getBoundingClientRect();
      const x = rect ? rect.left + rect.width / 2 : window.innerWidth - 40;
      const y = rect ? rect.top + rect.height / 2 : 40;
      const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      const transition = doc.startViewTransition(() => {
        flushSync(() => setTheme(next));
        document.documentElement.dataset.theme = next;
      });
      transition.ready.then(() => {
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 750, easing: "cubic-bezier(.22,.8,.2,1)", pseudoElement: "::view-transition-new(root)" },
        );
      });
    },
    [theme],
  );

  return { theme, toggle };
}
