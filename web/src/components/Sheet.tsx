import { type CSSProperties, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { claimSheet, releaseSheet } from "./sheetStore";
import { closeMs, createSheetLife } from "./sheetLife";
import { useDialog } from "./useDialog";

interface PanelProps {
  title?: string;
  /** capa (ou miniatura) ao lado do nome, no topo */
  art?: ReactNode;
  children: ReactNode;
  /** `false` enquanto a folha está embaixo, fora da tela (sobe/desce por CSS) */
  on?: boolean;
  panelRef?: Ref<HTMLElement>;
}

/** A marcação da folha, sem o portal (os testes renderizam só ela). Vidro de CSS (`.glass`), não o do shader: a folha cobre a lista, e o shader desenha atrás do DOM. */
export function SheetPanel({ title, art, children, on = true, panelRef }: PanelProps) {
  const titleId = useId();
  return (
    <section
      ref={panelRef}
      className={`sheet glass${on ? " is-on" : ""}`}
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
            <h2 id={titleId} className="sheet-title" title={title}>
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
  /** o botão que abriu: o foco volta a ele (num WebView o toque pode não focar o botão) */
  opener?: HTMLElement | null;
  children: ReactNode;
}

/** O véu: um toque nele fecha a folha. */
export function SheetVeil({ on, onClose }: { on: boolean; onClose: () => void }) {
  return <div className={`sheet-veil${on ? " is-on" : ""}`} onClick={onClose} aria-hidden="true" />;
}

/**
 * Folha de baixo do celular: portal no `body`, véu que fecha ao toque, Esc e foco (`useDialog`).
 * Sobe em 320 ms e desce em 200 ms por transição de CSS (dá para interromper no meio). Fechada, sai do DOM.
 */
export function Sheet({ id, open, onClose, title, art, opener, children }: Props) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const close = useRef(onClose);
  close.current = onClose;
  const life = useRef<ReturnType<typeof createSheetLife> | null>(null);

  useEffect(() => {
    const l = createSheetLife({
      onMount: () => setMounted(true),
      onUnmount: () => setMounted(false),
      onClaim: () => claimSheet(id, () => close.current()),
      onRelease: () => releaseSheet(id),
    });
    life.current = l;
    return () => l.dispose();
  }, [id]);
  useEffect(() => life.current?.setOpen(open), [open, id]);

  if (!mounted) return null;
  return createPortal(
    <SheetLayer open={open} onClose={onClose} title={title} art={art} opener={opener}>
      {children}
    </SheetLayer>,
    document.body,
  );
}

function SheetLayer({ open, onClose, title, art, opener: given, children }: Omit<Props, "id">) {
  const panel = useRef<HTMLElement>(null);
  // quem abriu: o foco volta para ele quando a folha sai
  const [opener] = useState(() => given ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
  const [out] = useState(closeMs);
  useDialog(panel, onClose, opener);
  // montada embaixo; no quadro seguinte sobe (sem isso o navegador pula a transição)
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    return () => cancelAnimationFrame(r);
  }, []);
  const on = open && ready;
  return (
    <div className="sheet-root" style={{ "--sheet-out": `${out}ms` } as CSSProperties}>
      <SheetVeil on={on} onClose={onClose} />
      <SheetPanel panelRef={panel} title={title} art={art} on={on}>
        {children}
      </SheetPanel>
    </div>
  );
}
