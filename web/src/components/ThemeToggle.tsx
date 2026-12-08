import { AnimatePresence, motion } from "motion/react";
import { useRef } from "react";
import { DETAIL, enterWith, exitWith } from "../motion/presence";
import type { Theme } from "../theme";
import { Icon } from "./Icon";

/**
 * Botão redondo do tema: o sol leva ao claro, a lua ao escuro. A troca nasce do botão. Na troca, o
 * ícone que sai é tirado do fluxo (`popLayout`) e fica preso ao botão (`position: relative` no CSS),
 * então os dois giram no mesmo centro sem o novo saltar.
 */
export function ThemeToggle({
  theme,
  onToggle,
}: {
  theme: Theme;
  onToggle: (origin: HTMLElement | null) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const label = theme === "dark" ? "Mudar para o tema claro" : "Mudar para o tema escuro";
  return (
    <motion.button
      ref={ref}
      type="button"
      className="theme-toggle"
      aria-label={label}
      title={label}
      onClick={() => onToggle(ref.current)}
      whileTap={{ scale: 0.92 }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={theme}
          initial={{ opacity: 0, rotate: -60, scale: 0.6 }}
          animate={{ opacity: 1, rotate: 0, scale: 1, transition: enterWith(DETAIL) }}
          exit={{ opacity: 0, rotate: 60, scale: 0.6, transition: exitWith(DETAIL) }}
          className="theme-icon"
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}
