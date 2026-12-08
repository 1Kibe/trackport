import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { enterWith, exitWith, CARD } from "../motion/presence";
import { reducedMotion } from "../motion/tokens";
import { toastView, type ToastView } from "../updateFlow";
import { useAutoCheck, useUpdate } from "../useUpdate";
import { Icon } from "./Icon";

/** Quanto o aviso sobe: acima do player (que fica no fim da coluna) e, no celular, das abas. */
function useLift(): number {
  const [lift, setLift] = useState(0);
  useEffect(() => {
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
  }, []);
  return lift;
}

function toastMotion() {
  if (reducedMotion()) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: enterWith(CARD) },
      exit: { opacity: 0, transition: exitWith(CARD) },
    };
  }
  return {
    initial: { opacity: 0, y: 16 },
    animate: { opacity: 1, y: 0, transition: enterWith(CARD) },
    exit: { opacity: 0, y: 12, transition: exitWith(CARD) },
  };
}

function Content({ view, onUpdate, onLater, onRetry }: { view: ToastView; onUpdate: () => void; onLater: () => void; onRetry: () => void }) {
  switch (view.mode) {
    case "found":
      return (
        <>
          <div className="update-text">
            <strong>TrackPort {view.version} disponível</strong>
            <span className="small muted">
              Correções e melhorias
              {view.url && (
                <>
                  {" · "}
                  <a href={view.url} target="_blank" rel="noreferrer">
                    ver novidades
                  </a>
                </>
              )}
            </span>
          </div>
          <div className="update-actions">
            <button type="button" className="update-btn primary" onClick={onUpdate}>
              Atualizar
            </button>
            <button type="button" className="update-btn" onClick={onLater}>
              Depois
            </button>
          </div>
        </>
      );
    case "downloading":
      return (
        <div className="update-text">
          <strong>Baixando {view.version}</strong>
          {view.detail && <span className="small muted">{view.detail}</span>}
          <span className="update-bar" aria-hidden="true">
            {view.percent === null ? <i className="indeterminate" /> : <i style={{ width: `${view.percent}%` }} />}
          </span>
        </div>
      );
    case "android":
      return (
        <div className="update-text">
          <strong>Baixando {view.version}</strong>
          <span className="small muted">O Android pede para confirmar quando terminar</span>
          <span className="update-bar" aria-hidden="true">
            <i className="indeterminate" />
          </span>
        </div>
      );
    case "waiting":
      return (
        <div className="update-text">
          <strong>{view.title}</strong>
          <span className="small muted">{view.detail}</span>
        </div>
      );
    case "installing":
      return (
        <div className="update-text">
          <strong>Instalando {view.version}</strong>
          <span className="small muted">O TrackPort fecha e abre sozinho em instantes</span>
        </div>
      );
    case "failed":
      return (
        <>
          <div className="update-text">
            <strong>Não deu para atualizar</strong>
          </div>
          <div className="update-actions">
            <button type="button" className="update-btn primary" onClick={onRetry}>
              Tentar de novo
            </button>
          </div>
        </>
      );
  }
}

/**
 * Aviso de versão nova do app instalado. Usa o vidro leve do CSS (não entra nos painéis do shader) e
 * esconde com o Tocando agora e o mini player abertos (ver styles.css). `downloads`: quantos
 * downloads seguram a instalação, para a frase de espera.
 */
export function UpdateToast({ downloads = 0 }: { downloads?: number }) {
  useAutoCheck();
  const { snap, install, dismiss } = useUpdate();
  const lift = useLift();
  const view = toastView(snap, downloads);
  const spinning = view?.mode === "installing";
  const closable = view !== null && view.mode !== "installing";

  return (
    <div className="update-toast-wrap" style={{ "--update-lift": `${lift}px` } as React.CSSProperties}>
      <AnimatePresence>
        {view && (
          <motion.div key="toast" className="update-toast" role="status" aria-live="polite" {...toastMotion()}>
            <span className="update-icon" aria-hidden="true">
              <Icon name={spinning ? "loader" : view.mode === "failed" ? "alert" : "download"} size={18} className={spinning ? "spin" : ""} />
            </span>
            <Content
              view={view}
              onUpdate={() => void install()}
              onLater={dismiss}
              onRetry={() => void install()}
            />
            {closable && (
              <button type="button" className="update-close" aria-label="Fechar" onClick={dismiss}>
                <Icon name="close" size={14} />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
