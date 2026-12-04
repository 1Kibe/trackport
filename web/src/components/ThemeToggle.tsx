import { AnimatePresence, motion } from "motion/react";
import { useRef } from "react";
import { DETAIL, enterWith, exitWith } from "../motion/presence";
import { THEME_LOCK_REASON, type Theme } from "../theme";
import { Icon } from "./Icon";

/**
 * Botão redondo do tema: o sol leva ao claro, a lua ao escuro. A troca nasce do botão. Na troca, o
 * ícone que sai é tirado do fluxo (`popLayout`) e fica preso ao botão (`position: relative` no CSS),
 * então os dois giram no mesmo centro sem o novo saltar.
 */
export function ThemeToggle({
  theme,
  onToggle,
  locked = false,
}: {
  theme: Theme;
  onToggle: (origin: HTMLElement | null) => void;
  /** o fundo acompanha a música: o tema não muda (aria-disabled, o foco fica no botão) */
  locked?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const label = locked ? THEME_LOCK_REASON : theme === "dark" ? "Mudar para o tema claro" : "Mudar para o tema escuro";
  return (
    <motion.button
      ref={ref}
      type="button"
      className="theme-toggle"
      aria-label={label}
      title={label}
      aria-disabled={locked || undefined}
      onClick={() => !locked && onToggle(ref.current)}
      whileTap={locked ? undefined : { scale: 0.92 }}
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
