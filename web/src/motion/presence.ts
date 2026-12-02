// Entrada e saída dos elementos que aparecem e somem (avisos, chips, marcas, blocos que abrem):
// a entrada com EASE_OUT, a saída com EASE_IN e mais curta. Funções puras, para testar sem DOM.
import { EASE_IN, EASE_OUT, reducedMotion } from "./tokens";

/** Tempos de entrada e de saída, em segundos. */
export interface Timing {
  enter: number;
  exit: number;
}

/** Detalhe: menu, chip, ícone, marca. */
export const DETAIL: Timing = { enter: 0.15, exit: 0.1 };
/** Popover e card de aviso. */
export const CARD: Timing = { enter: 0.2, exit: 0.14 };
/** Janela e fundo escuro. */
export const DIALOG: Timing = { enter: 0.22, exit: 0.15 };

export const enterWith = (t: Timing) => ({ duration: t.enter, ease: EASE_OUT });
export const exitWith = (t: Timing) => ({ duration: t.exit, ease: EASE_IN });

/**
 * Aparece e some no lugar, com um leve zoom (chip, marca de selecionado). Com movimento reduzido, o
 * `MotionConfig reducedMotion="user"` do App tira o zoom e fica só o fade.
 */
export function pop(t: Timing = DETAIL, scale = 0.9) {
  return {
    initial: { opacity: 0, scale },
    animate: { opacity: 1, scale: 1, transition: enterWith(t) },
    exit: { opacity: 0, scale, transition: exitWith(t) },
  };
}

/**
 * Abre a partir da altura zero e fecha de volta, com `overflow: hidden` só durante a animação (o
 * anel de foco e a sombra não ficam cortados com o bloco aberto). O MotionConfig não reduz altura:
 * com movimento reduzido, só o fade, e a altura troca de uma vez.
 */
export function collapse(t: Timing = CARD, reduced = reducedMotion()) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: enterWith(t) },
      exit: { opacity: 0, transition: exitWith(t) },
    };
  }
  return {
    initial: { opacity: 0, height: 0, overflow: "hidden" },
    animate: { opacity: 1, height: "auto", transition: enterWith(t), transitionEnd: { overflow: "visible" } },
    exit: { opacity: 0, height: 0, overflow: "hidden", transition: exitWith(t) },
  };
}

/**
 * Quanto do `gap` do pai um item que abre pela altura precisa compensar. O gap fica entre itens:
 * um item com altura zero ainda ocupa um gap ao lado de um vizinho visível, e o gap entraria e
 * sairia de uma vez. Compensa em cima se há um item visível antes; senão, embaixo se há um depois.
 */
export function gapSides(gap: number, before: boolean, after: boolean): { top: number; bottom: number } {
  if (!(gap > 0)) return { top: 0, bottom: 0 };
  if (before) return { top: gap, bottom: 0 };
  if (after) return { top: 0, bottom: gap };
  return { top: 0, bottom: 0 };
}

/**
 * Atraso de entrada de cada item de uma lista, só para os que ainda não apareceram: o primeiro novo
 * entra na hora e cada novo depois espera mais `step`, até `max` passos. `null`: o item já apareceu
 * antes e entra sem animação.
 */
export function staggerNew(ids: readonly string[], seen: ReadonlySet<string>, step = 0.05, max = 6): (number | null)[] {
  let rank = 0;
  return ids.map((id) => (seen.has(id) ? null : Math.min(rank++, max) * step));
}
