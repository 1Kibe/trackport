import { motion, useIsPresent } from "motion/react";
import { type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import { CARD, collapse, gapSides, type Timing } from "./presence";

/** Vizinho que ocupa lugar no fluxo (o `gap` só existe entre itens assim). */
function shown(el: Element | null, step: "previousElementSibling" | "nextElementSibling"): boolean {
  for (let n = el?.[step] ?? null; n; n = n[step]) {
    const style = getComputedStyle(n);
    if (style.display !== "none" && style.position !== "absolute" && style.position !== "fixed") return true;
  }
  return false;
}

/**
 * O `gap` do pai que este item precisa compensar. Só em pai flex em coluna: na grade, a margem
 * negativa não encolhe a linha abaixo de zero e o gap pularia do mesmo jeito (lá, ponha os itens que
 * abrem e fecham numa coluna flex).
 */
function gapAround(el: HTMLElement) {
  const parent = el.parentElement;
  if (!parent) return gapSides(0, false, false);
  const style = getComputedStyle(parent);
  if (!style.display.includes("flex") || !style.flexDirection.startsWith("column")) return gapSides(0, false, false);
  return gapSides(parseFloat(style.rowGap), shown(el, "previousElementSibling"), shown(el, "nextElementSibling"));
}

interface Props {
  /** `li` dentro de uma lista; `div` no resto */
  as?: "div" | "li";
  timing?: Timing;
  className?: string;
  children: ReactNode;
}

/**
 * Bloco que entra e sai pela altura, filho direto de um `AnimatePresence`. A margem negativa tira o
 * `gap` do pai e o padding de dentro devolve o mesmo espaço: o gap abre e fecha junto com a altura,
 * em vez de pular. O padding e a margem do conteúdo ficam dentro da parte animada (o miolo é um
 * `flow-root`, então nenhuma margem escapa do corte). A conta é refeita ao entrar e ao sair.
 */
export function Collapse({ as = "div", timing = CARD, className, children }: Props) {
  const node = useRef<HTMLElement | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    node.current = el;
  }, []);
  const present = useIsPresent();
  useLayoutEffect(() => {
    const el = node.current;
    if (!el) return;
    const { top, bottom } = gapAround(el);
    el.style.setProperty("--collapse-top", `${top}px`);
    el.style.setProperty("--collapse-bottom", `${bottom}px`);
  }, [present]);

  const props = {
    className,
    style: { marginTop: "calc(-1 * var(--collapse-top, 0px))", marginBottom: "calc(-1 * var(--collapse-bottom, 0px))" },
    ...collapse(timing),
    children: (
      <div style={{ display: "flow-root", paddingTop: "var(--collapse-top, 0px)", paddingBottom: "var(--collapse-bottom, 0px)" }}>{children}</div>
    ),
  };
  return as === "li" ? <motion.li ref={ref} {...props} /> : <motion.div ref={ref} {...props} />;
}
