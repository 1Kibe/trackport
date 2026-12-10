import { AnimatePresence } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
    // a altura vem do próprio aviso: ler o layout aqui forçava um recálculo quando outro ResizeObserver
    // tinha acabado de mexer na página (fechar o Tocando agora)
    const obs = new ResizeObserver((entries) => {
      const box = entries[0]?.borderBoxSize?.[0];
      if (box) setLift(box.blockSize > 0 ? box.blockSize : 0);
      else measure();
    });
    obs.observe(dock);
    return () => obs.disconnect();
  }, [phone]);
  return lift;
}

/**
 * A altura do aviso vai para `--update-h` no `<html>` (como a barra de baixo faz com `--dock-h`): os avisos
 * de troca sobem essa altura para não ficar por baixo dele. Sem aviso, ou escondido, a propriedade some.
 */
function useUpdateHeight(shown: boolean): [React.RefObject<HTMLDivElement | null>, () => void] {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const root = document.documentElement;
    if (!el || !shown) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) root.style.setProperty("--update-h", `${h}px`);
      else root.style.removeProperty("--update-h");
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [shown]);
  // a propriedade só sai quando o aviso termina de sair da tela (onExitComplete), não ao sumir da vista
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty("--update-h");
    },
    [],
  );
  return [ref, () => document.documentElement.style.removeProperty("--update-h")];
}

/**
 * Aviso de versão nova do app instalado (pelo terminal, com a linha que atualiza). No desktop usa o vidro leve do CSS; no celular é um painel do shader, como a barra de baixo. Esconde com o Tocando agora e o mini player abertos (ver styles.css). `downloads`: quantos
 * downloads seguram a instalação, para a frase de espera. `local`: interface aberta neste computador (pelo
 * terminal, só assim procura versão nova).
 */
export function UpdateToast({ downloads = 0, local = false }: { downloads?: number; local?: boolean }) {
  useAutoCheck(local);
  const { snap, install, dismiss } = useUpdate();
  const phone = usePhone();
  const lift = useLift(phone);
  const view = toastView(snap, downloads);
  const [wrap, releaseHeight] = useUpdateHeight(view !== null);
  const closable = view !== null && view.mode !== "installing";

  return (
    <div ref={wrap} className="update-toast-wrap" style={{ "--update-lift": `${lift}px` } as React.CSSProperties}>
      <AnimatePresence onExitComplete={releaseHeight}>
        {view && (
          <ToastCard key="toast" view={view} onUpdate={() => void install()} onLater={dismiss} onRetry={() => void install()} closable={closable} onClose={dismiss} />
        )}
      </AnimatePresence>
    </div>
  );
}
