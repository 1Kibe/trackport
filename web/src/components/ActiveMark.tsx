import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { EASE_IN, EASE_OUT } from "../motion/tokens";

/** A mola do destaque do menu lateral (Sidebar.tsx): todos os destaques deslizam igual. */
const SLIDE = { type: "spring", stiffness: 500, damping: 40 } as const;

interface Props {
  /** este é o item escolhido */
  on: boolean;
  /** o mesmo nos itens de um grupo, e só nele */
  layoutId: string;
  className: string;
  /** raio do destaque: com ele no estilo, o motion corrige o canto enquanto o destaque estica */
  radius?: number;
}

/**
 * O fundo do item escolhido numa linha de abas, no padrão do menu lateral: um só destaque, que
 * desliza do item de antes ao novo (layoutId). Com movimento reduzido, nada desliza: o destaque
 * some de um e aparece no outro com fade.
 */
export function ActiveMark({ on, layoutId, className, radius }: Props) {
  const reduce = useReducedMotion();
  const style = radius === undefined ? undefined : { borderRadius: radius };
  if (reduce) {
    return (
      <AnimatePresence initial={false}>
        {on && (
          <motion.span
            key="mark"
            className={className}
            style={style}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.15, ease: EASE_OUT } }}
            exit={{ opacity: 0, transition: { duration: 0.1, ease: EASE_IN } }}
          />
        )}
      </AnimatePresence>
    );
  }
  return on ? <motion.span layoutId={layoutId} className={className} style={style} aria-hidden="true" transition={SLIDE} /> : null;
}
