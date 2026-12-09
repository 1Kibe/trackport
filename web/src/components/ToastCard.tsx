import { motion } from "motion/react";
import { enterWith, exitWith, CARD } from "../motion/presence";
import { reducedMotion } from "../motion/tokens";
import type { ToastView } from "../updateFlow";
import { CopyButton } from "./CopyButton";
import { Icon } from "./Icon";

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
    case "command":
      return (
        <>
          <div className="update-text">
            <strong>TrackPort {view.version} disponível</strong>
            <span className="small muted">
              Para atualizar, rode no terminal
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
          <div className="update-command">
            <code>{view.command}</code>
          </div>
          <div className="update-actions">
            <CopyButton key={view.command} text={view.command} className="update-btn primary" />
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

interface CardProps {
  view: ToastView;
  onUpdate: () => void;
  onLater: () => void;
  onRetry: () => void;
  closable: boolean;
  onClose: () => void;
}

/** O cartão do aviso. Vidro de CSS também no celular: o shader não alcança o que fica sobre a lista. */
export function ToastCard({ view, onUpdate, onLater, onRetry, closable, onClose }: CardProps) {
  const spinning = view.mode === "installing";
  return (
    <motion.div className="update-toast" role="status" aria-live="polite" {...toastMotion()}>
      <span className="update-icon" aria-hidden="true">
        <Icon name={spinning ? "loader" : view.mode === "failed" ? "alert" : "download"} size={18} className={spinning ? "spin" : ""} />
      </span>
      <Content view={view} onUpdate={onUpdate} onLater={onLater} onRetry={onRetry} />
      {closable && (
        <button type="button" className="update-close" aria-label="Fechar" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      )}
    </motion.div>
  );
}
