import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { claimSheet, releaseSheet } from "./sheetStore";
import { useDialog } from "./useDialog";

/** Tempo da descida; a folha só sai da tela (e deixa de ser vidro do shader) depois dele. */
const CLOSE_MS = 200;

interface PanelProps {
  title?: string;
  /** capa (ou miniatura) ao lado do nome, no topo */
  art?: ReactNode;
  children: ReactNode;
  /** `false` enquanto a folha está embaixo, fora da tela (sobe/desce por CSS) */
  on?: boolean;
  panelRef?: Ref<HTMLElement>;
}

/** A marcação da folha, sem o portal (os testes renderizam só ela). Um único vidro: o `.pane`. */
export function SheetPanel({ title, art, children, on = true, panelRef }: PanelProps) {
  const titleId = useId();
  return (
    <section
      ref={panelRef}
      className={`sheet glass pane${on ? " is-on" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      tabIndex={-1}
    >
      <div className="sheet-handle" aria-hidden="true" />
      {(art || title) && (
        <header className="sheet-head">
          {art && <span className="sheet-art">{art}</span>}
          {title && (
            <h2 id={titleId} className="sheet-title">
              {title}
            </h2>
          )}
        </header>
      )}
      <div className="sheet-body">{children}</div>
    </section>
  );
}

interface Props {
  /** nome da folha na loja: abrir outra com este `id` diferente fecha esta */
  id: string;
  open: boolean;
  onClose: () => void;
  title?: string;
  art?: ReactNode;
  children: ReactNode;
}

/**
 * Folha de baixo do celular: portal no `body`, véu que fecha ao toque, Esc e foco (`useDialog`).
 * Sobe em 320 ms e desce em 200 ms por transição de CSS (dá para interromper no meio). Fechada, sai do DOM.
 */
export function Sheet({ id, open, onClose, title, art, children }: Props) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (open || !mounted) return;
    const t = setTimeout(() => setMounted(false), CLOSE_MS);
    return () => clearTimeout(t);
  }, [open, mounted]);

  useEffect(() => {
    if (!open) return;
    claimSheet(id, () => close.current());
    return () => releaseSheet(id);
  }, [open, id]);

  if (!mounted) return null;
  return createPortal(
    <SheetLayer open={open} onClose={onClose} title={title} art={art}>
      {children}
    </SheetLayer>,
    document.body,
  );
}

function SheetLayer({ open, onClose, title, art, children }: Omit<Props, "id">) {
  const panel = useRef<HTMLElement>(null);
  // quem abriu: o foco volta para ele quando a folha sai
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
  useDialog(panel, onClose, opener);
  // montada embaixo; no quadro seguinte sobe (sem isso o navegador pula a transição)
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    return () => cancelAnimationFrame(r);
  }, []);
  const on = open && ready;
  return (
    <div className="sheet-root">
      <div className={`sheet-veil${on ? " is-on" : ""}`} onClick={onClose} aria-hidden="true" />
      <SheetPanel panelRef={panel} title={title} art={art} on={on}>
        {children}
      </SheetPanel>
    </div>
  );
}
