import { type CSSProperties, type ReactNode, type Ref, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { claimSheet, releaseSheet } from "./sheetStore";
import { closeMs, createSheetLife } from "./sheetLife";
import { Icon } from "./Icon";
import { useDialog } from "./useDialog";
import { usePhone } from "./phone";
import { releaseDecision } from "./gesture";
import { useDrag } from "./useDrag";
import { useBackLayer } from "./useBackLayer";

/** Fecha a folha arrastando para baixo: 90 px, ou 0,5 px/ms. */
export const SHEET_CLOSE = { axis: "y", distance: 90, velocity: 0.5 } as const;
/** O véu fica com opacidade `1 - dy / SHEET_VEIL_RANGE`. */
const SHEET_VEIL_RANGE = 320;
/** O arraste só começa na alça e no cabeçalho; o corpo rola, e botões e campos seguem seus toques. */
const SHEET_DRAG_IGNORE = ".sheet-body, button, a, input, select, textarea, [role=slider]";

interface PanelProps {
  title?: string;
  /** linha de apoio embaixo do título (pequena, apagada) */
  sub?: string;
  /** capa (ou miniatura) ao lado do nome, no topo */
  art?: ReactNode;
  /** folha alta: o corpo rola por dentro e as ações (`.modal-actions`) ficam fixas embaixo */
  tall?: boolean;
  /** com ele, o cabeçalho mostra o X de fechar */
  onClose?: () => void;
  children: ReactNode;
  /** `false` enquanto a folha está embaixo, fora da tela (sobe/desce por CSS) */
  on?: boolean;
  panelRef?: Ref<HTMLElement>;
  /** atributos `data-*` na folha (a janela de áudio marca a dela com `data-audio-dialog`) */
  panelProps?: PanelData;
}

/** Atributos `data-*` repassados à folha. */
export type PanelData = Record<`data-${string}`, string>;

/** A marcação da folha, sem o portal (os testes renderizam só ela). Vidro de CSS (`.glass`), não o do shader: a folha cobre a lista, e o shader desenha atrás do DOM. */
export function SheetPanel({ title, sub, art, tall, onClose, children, on = true, panelRef, panelProps }: PanelProps) {
  const titleId = useId();
  return (
    <section
      ref={panelRef}
      className={`sheet glass${tall ? " sheet-tall" : ""}${on ? " is-on" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      tabIndex={-1}
      {...panelProps}
    >
      <div className="sheet-handle" aria-hidden="true" />
      {(art || title || onClose) && (
        <header className="sheet-head">
          {art && <span className="sheet-art">{art}</span>}
          {title && (
            <div className="sheet-heads">
              <h2 id={titleId} className="sheet-title" title={title}>
                {title}
              </h2>
              {sub && <span className="small muted sheet-sub">{sub}</span>}
            </div>
          )}
          {onClose && (
            <button type="button" className="btn-ghost icon-only sheet-x" aria-label="Fechar" onClick={onClose}>
              <Icon name="close" size={18} />
            </button>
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
  sub?: string;
  art?: ReactNode;
  tall?: boolean;
  /** o botão que abriu: o foco volta a ele (num WebView o toque pode não focar o botão) */
  opener?: HTMLElement | null;
  panelProps?: PanelData;
  children: ReactNode;
}

/** O véu: um toque nele fecha a folha. */
export function SheetVeil({ on, onClose, veilRef }: { on: boolean; onClose: () => void; veilRef?: Ref<HTMLDivElement> }) {
  return <div ref={veilRef} className={`sheet-veil${on ? " is-on" : ""}`} onClick={onClose} aria-hidden="true" />;
}

/**
 * Folha de baixo do celular: portal no `body`, véu que fecha ao toque, Esc e foco (`useDialog`).
 * Sobe em 320 ms e desce em 200 ms por transição de CSS (dá para interromper no meio). Fechada, sai do DOM.
 */
export function Sheet({ id, open, onClose, title, sub, art, tall, opener, panelProps, children }: Props) {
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
    <SheetLayer id={id} open={open} onClose={onClose} title={title} sub={sub} art={art} tall={tall} opener={opener} panelProps={panelProps}>
      {children}
    </SheetLayer>,
    document.body,
  );
}

function SheetLayer({ id, open, onClose, title, sub, art, tall, opener: given, panelProps, children }: Props) {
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
  const veil = useRef<HTMLDivElement>(null);
  const live = useRef(on);
  live.current = on;
  const phone = usePhone();
  useBackLayer(id, open, onClose);

  // Arrasto 1:1 por transform e opacity escritos direto (sem estado do React a cada movimento).
  useDrag(panel, {
    enabled: phone,
    axes: "y",
    ignore: SHEET_DRAG_IGNORE,
    canStart: (_dx, dy) => dy > 0,
    onStart: () => {
      if (veil.current) veil.current.dataset.dragging = "";
    },
    onMove: (_dx, dy) => {
      const down = Math.max(0, dy);
      if (panel.current) panel.current.style.transform = `translateY(${down}px)`;
      if (veil.current) veil.current.style.opacity = String(Math.max(0, 1 - down / SHEET_VEIL_RANGE));
    },
    onEnd: (r) => {
      if (veil.current) {
        delete veil.current.dataset.dragging;
        veil.current.style.opacity = "";
      }
      if (releaseDecision(r, SHEET_CLOSE) === "commit") {
        // O transform inline fica: a saída parte de onde o dedo largou (o efeito abaixo o solta ao perder `is-on`).
        onClose();
        // Se quem usa não fechou a folha, ela volta ao lugar.
        requestAnimationFrame(() => {
          if (live.current && panel.current) panel.current.style.transform = "";
        });
      } else if (panel.current) {
        panel.current.style.transform = "";
      }
    },
  });
  // Sem `is-on`, o transform de CSS (fora da tela) volta a valer e a transição de saída parte do valor inline.
  useLayoutEffect(() => {
    if (on) return;
    // Fechou no meio de um arraste (Esc, outra folha): solta o arraste para a saída ter transição.
    if (panel.current) {
      panel.current.style.transform = "";
      delete panel.current.dataset.dragging;
    }
    if (veil.current) {
      veil.current.style.opacity = "";
      delete veil.current.dataset.dragging;
    }
  }, [on]);
  return (
    <div className="sheet-root" style={{ "--sheet-out": `${out}ms` } as CSSProperties}>
      <SheetVeil on={on} onClose={onClose} veilRef={veil} />
      <SheetPanel panelRef={panel} title={title} sub={sub} art={art} tall={tall} onClose={tall ? onClose : undefined} on={on} panelProps={panelProps}>
        {children}
      </SheetPanel>
    </div>
  );
}
