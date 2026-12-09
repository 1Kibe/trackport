import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { toastView } from "../updateFlow";
import { useAutoCheck, useUpdate } from "../useUpdate";
import { usePhone } from "./phone";
import { ToastCard } from "./ToastCard";

/** Quanto o aviso sobe: acima do player (que fica no fim da coluna) e, no celular, das abas. */
function useLift(phone: boolean): number {
  const [lift, setLift] = useState(0);
  useEffect(() => {
    if (phone) return; // no celular ninguém lê --update-lift (a altura vem de --dock-h)
    const dock = document.querySelector<HTMLElement>(".dock");
    const measure = () => {
      if (!dock) return setLift(0);
      const r = dock.getBoundingClientRect();
      setLift(r.height > 0 ? r.height : 0);
    };
    measure();
    if (!dock || typeof ResizeObserver !== "function") return;
    const obs = new ResizeObserver(measure);
    obs.observe(dock);
    return () => obs.disconnect();
  }, [phone]);
  return lift;
}

/**
 * Aviso de versão nova do app instalado. No desktop usa o vidro leve do CSS; no celular é um painel do shader, como a barra de baixo. Esconde com o Tocando agora e o mini player abertos (ver styles.css). `downloads`: quantos
 * downloads seguram a instalação, para a frase de espera.
 */
export function UpdateToast({ downloads = 0 }: { downloads?: number }) {
  useAutoCheck();
  const { snap, install, dismiss } = useUpdate();
  const phone = usePhone();
  const lift = useLift(phone);
  const view = toastView(snap, downloads);
  const closable = view !== null && view.mode !== "installing";

  return (
    <div className="update-toast-wrap" style={{ "--update-lift": `${lift}px` } as React.CSSProperties}>
      <AnimatePresence>
        {view && (
          <ToastCard key="toast" view={view} onUpdate={() => void install()} onLater={dismiss} onRetry={() => void install()} closable={closable} onClose={dismiss} />
        )}
      </AnimatePresence>
    </div>
  );
}
