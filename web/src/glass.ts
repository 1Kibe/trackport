import { useEffect } from "react";
import { prefersReducedMotion } from "./theme";

type Lens = { destroy?: () => void };

/**
 * Desligado por enquanto: o liquidGL põe `pointer-events: none` no alvo, embrulha o elemento e
 * desenha o vidro num canvas com z-index -1 (fica atrás da interface). Também não captura o
 * canvas WebGPU do fundo. Falta adaptar a estrutura (alvo > conteúdo) e o empilhamento.
 */
export const LIQUID_GLASS_ENABLED = false;

/**
 * Vidro com refração real (liquidGL) num elemento fixo. A biblioteca é carregada só quando
 * algum elemento precisa dela. Sem WebGL, ou com movimento reduzido, o elemento continua
 * com o vidro em CSS (backdrop-filter) do styles.css.
 */
export function useLiquidGlass(selector: string, active: boolean, tint: string) {
  useEffect(() => {
    if (!LIQUID_GLASS_ENABLED || !active || prefersReducedMotion()) return;
    let cancelled = false;
    let lenses: Lens[] = [];
    (async () => {
      try {
        const { default: liquidGL } = await import("liquid-gl");
        if (cancelled || !document.querySelector(selector)) return;
        const result = liquidGL({
          target: selector,
          snapshot: "body",
          resolution: 1.5,
          refraction: 0.012,
          bevelDepth: 0.07,
          bevelWidth: 0.16,
          frost: 2,
          shadow: true,
          specular: true,
          reveal: "fade",
          tint,
        }) as Lens | Lens[] | undefined;
        lenses = Array.isArray(result) ? result : result ? [result] : [];
      } catch {
        lenses = []; // fica o vidro em CSS
      }
    })();
    return () => {
      cancelled = true;
      for (const lens of lenses) {
        try {
          lens.destroy?.();
        } catch {
          /* já removido */
        }
      }
    };
  }, [selector, active, tint]);
}
