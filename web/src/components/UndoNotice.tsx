import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CARD, enterWith, exitWith } from "../motion/presence";
import { reducedMotion } from "../motion/tokens";
import { Icon } from "./Icon";
import { usePhone } from "./phone";
import { hideUndo, subscribeUndo, type UndoView } from "./undo";

/** O cartão do aviso, sem o portal (os testes renderizam só ele). */
export function UndoCard({ view, from }: { view: UndoView; from: number }) {
  const bad = view.tone === "danger";
  return (
    <motion.div
      className="undo-notice"
      role="status"
      aria-live="polite"
      initial={{ opacity: 0, x: "-50%", y: from }}
      animate={{ opacity: 1, x: "-50%", y: 0, transition: enterWith(CARD) }}
      exit={{ opacity: 0, x: "-50%", y: from, transition: exitWith(CARD) }}
    >
      <Icon name={bad ? "alert" : "check"} size={16} className={bad ? "tone-danger" : "tone-ok"} />
      <span className="undo-text">{view.text}</span>
      {view.undo && (
        <button
          type="button"
          className="undo-btn"
          onClick={() => {
            hideUndo();
            view.undo?.();
          }}
        >
          Desfazer
        </button>
      )}
    </motion.div>
  );
}

/**
 * Fica direto no `body` e só existe enquanto há aviso: uma janela aberta deixa inerte o que já estava na
 * página, e o Desfazer precisa responder também por cima do Tocando agora. No celular desce do topo, longe
 * da barra de baixo; no computador sobe da base.
 */
export function UndoNotice() {
  const phone = usePhone();
  const [shown, setShown] = useState<{ n: number; view: UndoView } | null>(null);
  const [count, setCount] = useState(0);
  useEffect(
    () =>
      subscribeUndo((view) => {
        setCount((n) => n + 1);
        setShown(view && { n: 0, view });
      }),
    [],
  );
  const from = reducedMotion() ? 0 : phone ? -16 : 16;
  return createPortal(
    <AnimatePresence>{shown && <UndoCard key={count} view={shown.view} from={from} />}</AnimatePresence>,
    document.body,
  );
}
