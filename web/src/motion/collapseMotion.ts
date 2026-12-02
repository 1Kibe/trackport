import { EASE_IN, EASE_OUT, reducedMotion } from "./tokens";

export interface CollapseOptions {
  /** o `gap` do pai (px): a margem negativa anula esse espaço enquanto a altura está em zero */
  gap?: number;
  /** margem própria do elemento (px), do mesmo lado: vai a zero junto com a altura */
  margin?: number;
  /** de que lado ficam o `gap` do pai e a margem: em cima ou embaixo */
  edge?: "top" | "bottom";
  /** padding vertical do próprio elemento (px): vai a zero junto com a altura */
  padY?: number;
  /** duração da entrada e da saída (s) */
  enter?: number;
  exit?: number;
}

/**
 * Entrada e saída de um bloco no meio do conteúdo (campo, aviso, opção): a altura vai de zero ao
 * tamanho certo junto com o fade, com o padding, a margem e o `gap` do pai na mesma conta, e o
 * conteúdo fica cortado (overflow hidden) só enquanto anima. O `row-gap` de um flex que quebra linha
 * não some com margem negativa: lá o espaço tem de ser a margem do próprio item (`margin`). Sem
 * `padY`, o elemento não pode ter padding nem borda própria: use um invólucro. Com movimento
 * reduzido, só o fade (a altura troca de uma vez).
 */
export function collapseMotion({ gap = 0, margin = 0, edge = "top", padY = 0, enter = 0.2, exit = 0.14 }: CollapseOptions = {}) {
  if (reducedMotion()) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: Math.min(enter, 0.15), ease: EASE_OUT } },
      exit: { opacity: 0, transition: { duration: Math.min(exit, 0.1), ease: EASE_IN } },
    };
  }
  const side = edge === "top" ? "marginTop" : "marginBottom";
  const closed = { opacity: 0, height: 0, [side]: gap ? -gap : 0, ...(padY ? { paddingTop: 0, paddingBottom: 0 } : {}) };
  const opened = { opacity: 1, height: "auto", [side]: margin, ...(padY ? { paddingTop: padY, paddingBottom: padY } : {}) };
  return {
    // o overflow só fica escondido durante a animação: com initial={false} o bloco já entra aberto e sem corte
    initial: { ...closed, overflow: "hidden" },
    animate: { ...opened, transition: { duration: enter, ease: EASE_OUT }, transitionEnd: { overflow: "visible" } },
    exit: { ...closed, overflow: "hidden", transition: { duration: exit, ease: EASE_IN } },
  };
}

/**
 * Tempo da mudança de altura de uma janela quando a tela de dentro troca: crescer leva um pouco mais
 * que encolher. Diferença de 1 px ou menos (arredondamento), ou movimento reduzido, troca de uma vez.
 */
export function resizeTiming(from: number, to: number, reduced: boolean): { duration: number } | null {
  if (reduced || !Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= 0) return null;
  const delta = to - from;
  if (Math.abs(delta) <= 1) return null;
  return { duration: delta > 0 ? 0.22 : 0.18 };
}
