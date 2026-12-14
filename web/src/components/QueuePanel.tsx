import { AnimatePresence, motion, Reorder, useIsPresent } from "motion/react";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clock } from "../format";
import { EASE_IN, EASE_OUT, reducedMotion } from "../motion/tokens";
import { coverUrl, usePlayer } from "../player";
import type { LibrarySong } from "../types";
import { Icon } from "./Icon";
import { usePhone } from "./phone";
import { useQueueDrag } from "./queueDrag";
import { Sheet } from "./Sheet";
import { createQueueKeys, movedTo } from "./queueKeys";
import { queueSummary } from "./queueSummary";
import { followScroll, grabsRow, queueWindow, spliceWindow } from "./queueWindow";
import { COVERS } from "./TrackList";
import { useDialog } from "./useDialog";

/**
 * Acima disto a fila não anima a entrada e a saída de cada linha: com milhares de músicas, o
 * AnimatePresence e a animação própria de cada linha mais que dobravam a trava ao tirar uma música.
 * O arraste e o deslize das outras linhas (layout do Reorder) continuam.
 */
export const ROW_MOTION_LIMIT = 200;

/** Altura de uma linha da fila e vão entre linhas (px): a janela de linhas desenhadas conta com eles (ver `.queue-item`). */
const ROW_HEIGHT = 56;
const ROW_GAP = 4;
/** Linhas desenhadas além das que aparecem, de cada lado: dão folga à rolagem rápida e ao foco. */
const OVERSCAN = 8;
/** Sem toque, roda ou tecla na lista por este tempo (ms), a próxima troca de música leva de volta à atual. */
const IDLE_MS = 10_000;

/** Entrada e saída de uma linha da fila (só em filas até ROW_MOTION_LIMIT). */
const ROW_MOTION = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.2, ease: EASE_OUT } },
  exit: { opacity: 0, x: 24, transition: { duration: 0.14, ease: EASE_IN } },
};
const ROW_TRANSITION = { layout: { duration: 0.25, ease: EASE_OUT } };

/**
 * Fila ("A seguir"): a música atual em destaque e as próximas, que dá para arrastar para mudar a
 * ordem (mouse na linha toda, dedo pela alça; no teclado, espaço pega e as setas movem), tocar na hora
 * ou tirar da fila. É uma janela de verdade: o foco fica preso nela e o Esc fecha só ela.
 */
export function QueuePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const phone = usePhone();
  const p = usePlayer();
  // celular: folha alta de baixo (uma só aberta por vez), com a mesma lista do desktop dentro
  if (phone) {
    return (
      <Sheet id="queue" open={open} tall title="A seguir" sub={queueSummary(p.queue, p.index) || undefined} onClose={onClose} panelProps={{ "data-queue": "" }}>
        <QueueInSheet />
      </Sheet>
    );
  }
  return createPortal(<AnimatePresence>{open && <QueueSheet key="queue" onClose={onClose} />}</AnimatePresence>, document.body);
}

function QueueInSheet() {
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} className="queue-sheet">
      <QueueList root={root} />
    </div>
  );
}

function QueueSheet({ onClose }: { onClose: () => void }) {
  const p = usePlayer();
  const summary = queueSummary(p.queue, p.index);
  const panel = useRef<HTMLElement>(null);
  // quem abriu a fila: o foco volta para ele quando ela fecha
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useDialog(panel, onClose, opener);
  // saindo: o fundo não recebe mais cliques
  const present = useIsPresent();

  return (
    <motion.div
      className="queue-backdrop"
      style={present ? undefined : { pointerEvents: "none" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: 0.25, ease: EASE_OUT } }}
      exit={{ opacity: 0, transition: { duration: 0.2, ease: EASE_IN } }}
      onClick={onClose}
    >
      <motion.aside
        ref={panel}
        className="queue-panel glass"
        role="dialog"
        aria-modal="true"
        aria-label="Fila"
        tabIndex={-1}
        initial={{ x: 40, opacity: 0 }}
        animate={{ x: 0, opacity: 1, transition: { duration: 0.28, ease: EASE_OUT } }}
        exit={{ x: 40, opacity: 0, transition: { duration: 0.2, ease: EASE_IN } }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="queue-head">
          <div>
            <span className="eyebrow">Fila</span>
            <h2>A seguir</h2>
            {summary && <p className="small muted queue-sum">{summary}</p>}
          </div>
          <button type="button" className="player-btn" aria-label="Fechar a fila" title="Fechar (Esc)" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <QueueList root={panel} />
      </motion.aside>
    </motion.div>
  );
}

/** A lista da fila (arrastar, tocar, tirar), a mesma no painel do desktop e na folha do celular. `root` é o elemento que a contém (a busca da linha vizinha parte dele). */
export function QueueList({ root }: { root: RefObject<HTMLElement | null> }) {
  const p = usePlayer();
  // chave de cada música da fila (não muda quando outra sai ou muda de lugar)
  const [keysOf] = useState(createQueueKeys);
  const keys = useMemo(() => keysOf(p.queue), [keysOf, p.queue]);
  const at = useMemo(() => new Map(keys.map((k, i) => [k, i])), [keys]);
  const rowMotion = keys.length <= ROW_MOTION_LIMIT;

  // fila longa: só as linhas perto da área visível existem no DOM (o resto é um espaço da altura delas)
  const list = useRef<HTMLUListElement>(null);
  const [scrolled, setScrolled] = useState(0); // primeira linha à vista (rolagem em linhas inteiras)
  const [viewport, setViewport] = useState(800);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setViewport(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.queue.length === 0]);
  const scrollList = (top: number, smooth: boolean) => {
    const el = list.current;
    if (!el) return;
    el.scrollTo({ top, behavior: smooth ? "smooth" : "instant" });
    // de uma vez só: as linhas de lá entram no mesmo quadro, sem esperar o evento de rolagem
    if (!smooth && !rowMotion) setScrolled(Math.floor(el.scrollTop / (ROW_HEIGHT + ROW_GAP)));
  };
  // abre com a música atual no topo: numa playlist longa, as já tocadas ficam acima, fora da vista
  // (todas as linhas têm a mesma altura, então a posição sai da conta, sem medir o DOM)
  useLayoutEffect(() => {
    if (p.index > 0) scrollList(p.index * (ROW_HEIGHT + ROW_GAP), false);
    // só ao abrir: depois, a rolagem é de quem usa (e da troca de música, abaixo)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a música mudou com a fila aberta: a lista acompanha, a não ser que a pessoa esteja vendo outra parte dela
  const currentKey = keys[p.index];
  const was = useRef({ key: currentKey, index: p.index });
  const usedAt = useRef(-Infinity);
  const used = () => {
    usedAt.current = performance.now();
  };
  const drag = useQueueDrag({ list, keys, row: ROW_HEIGHT, gap: ROW_GAP, onMove: p.move, onEnd: used });
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { key: currentKey, index: p.index };
    const el = list.current;
    if (!el || before.key === currentKey || drag.busy()) return;
    const go = followScroll({
      from: before.key === undefined ? -1 : before.index,
      to: currentKey === undefined ? -1 : p.index,
      scrollTop: el.scrollTop,
      viewport: el.clientHeight,
      row: ROW_HEIGHT,
      gap: ROW_GAP,
      idle: performance.now() - usedAt.current >= IDLE_MS,
    });
    if (go) scrollList(go.top, go.smooth && !reducedMotion());
  }, [currentKey, p.index]);
  const win = rowMotion
    ? { start: 0, end: keys.length, before: 0, after: 0 }
    : queueWindow({ count: keys.length, scrollTop: scrolled * (ROW_HEIGHT + ROW_GAP), viewport, row: ROW_HEIGHT, gap: ROW_GAP, overscan: OVERSCAN });
  const shown = rowMotion ? keys : keys.slice(win.start, win.end);
  const lifted = drag.lifted && p.queue[at.get(drag.lifted.key) ?? -1];

  // o botão clicado sai junto com a música: o foco passa antes para a vizinha (a de baixo, ou a de cima)
  const remove = (qi: number) => {
    const near = keys[qi + 1] ?? keys[qi - 1];
    const row = near ? root.current?.querySelector<HTMLElement>(`[data-key="${near}"]`) : null;
    (row?.querySelector<HTMLElement>(".queue-remove") ?? row?.querySelector<HTMLElement>(".queue-main"))?.focus({ preventScroll: true });
    p.removeAt(qi);
  };

  return (
    <>
      {p.queue.length === 0 ? (
        <p className="muted small">Nada na fila.</p>
      ) : (
        <Reorder.Group
          axis="y"
          ref={list}
          values={shown}
          // só o teclado passa por aqui (espaço pega, as setas movem): o ponteiro arrasta pelo useQueueDrag
          onReorder={(part, moved) => {
            const m = movedTo(keys, rowMotion ? part : spliceWindow(keys, win.start, win.end, part), moved);
            if (m) p.move(m.from, m.to);
          }}
          onScroll={rowMotion ? undefined : (e) => setScrolled(Math.floor(e.currentTarget.scrollTop / (ROW_HEIGHT + ROW_GAP)))}
          onPointerDown={used}
          onWheel={used}
          onKeyDown={used}
          onPointerDownCapture={drag.onPointerDownCapture}
          onClickCapture={drag.onClickCapture}
          className="queue-list"
        >
          {win.before > 0 && <li aria-hidden="true" className="queue-gap" style={{ height: win.before }} />}
          {/* quem sai da fila esmaece no lugar enquanto as de baixo sobem (transform, pelo layout) */}
          <RowPresence on={rowMotion}>
            {shown.map((key) => {
              const qi = at.get(key);
              const song = qi === undefined ? undefined : p.queue[qi];
              if (qi === undefined || !song) return null;
              const isCurrent = qi === p.index;
              const played = qi < p.index;
              return (
                <Reorder.Item
                  key={key}
                  value={key}
                  data-key={key}
                  data-index={qi}
                  // o arraste da biblioteca fica desligado: além de travar a rolagem, ele põe `touch-action: pan-x` na linha
                  drag={false}
                  // com uma música na mão, medir só quando a ordem muda; fora disso sempre, senão a biblioteca não
                  // conhece as linhas e as setas do teclado não movem nada
                  layoutDependency={drag.lifted ? keys : undefined}
                  className={`queue-item ${isCurrent ? "is-current" : ""} ${played ? "is-played" : ""} ${drag.lifted?.key === key ? "is-lifted" : ""}`}
                  {...(rowMotion ? ROW_MOTION : null)}
                  transition={ROW_TRANSITION}
                  onPointerDown={(e) => {
                    const on = e.target instanceof Element ? e.target : null;
                    // a atual não sai do lugar, e apertar o X é para tirar
                    if (isCurrent || on?.closest(".queue-remove")) return;
                    if (grabsRow(e.pointerType, on?.closest(".queue-grip") != null)) drag.onPointerDown(e, key, qi);
                  }}
                >
                  <Grip current={isCurrent} />
                  <button type="button" className="queue-main" onClick={() => p.jumpTo(qi)} title="Tocar agora">
                    <SongFace song={song} />
                  </button>
                  {!isCurrent && (
                    <button type="button" className="player-btn queue-remove" aria-label={`Tirar ${song.title} da fila`} onClick={() => remove(qi)}>
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </Reorder.Item>
              );
            })}
          </RowPresence>
          {win.after > 0 && <li aria-hidden="true" className="queue-gap" style={{ height: win.after }} />}
        </Reorder.Group>
      )}
      {/* a música na mão: uma cópia por cima da lista, que segue rolando e desenhando as linhas por baixo */}
      {lifted && (
        <div
          ref={drag.ghost}
          aria-hidden="true"
          className={`queue-ghost ${drag.lifted?.held ? "is-held" : ""}`}
          style={{ top: list.current?.offsetTop, left: list.current?.offsetLeft, width: list.current?.clientWidth }}
        >
          <div className="queue-item">
            <Grip current={false} />
            <span className="queue-main">
              <SongFace song={lifted} now />
            </span>
            <span className="player-btn queue-remove">
              <Icon name="close" size={14} />
            </span>
          </div>
        </div>
      )}
    </>
  );
}

function Grip({ current }: { current: boolean }) {
  return (
    <span className="queue-grip faint" aria-hidden="true">
      {current ? <Icon name="disc" size={14} /> : "⋮⋮"}
    </span>
  );
}

/** Capa, nome, artista e duração: igual na linha e na música que está na mão (`now`: a capa aparece já no primeiro quadro). */
function SongFace({ song, now = false }: { song: LibrarySong; now?: boolean }) {
  const [a, b] = COVERS[parseInt(song.id.slice(0, 4), 16) % COVERS.length];
  return (
    <>
      {song.has_cover ? (
        <img className="queue-cover" src={coverUrl(song.id)} alt="" loading={now ? "eager" : "lazy"} decoding={now ? "sync" : "auto"} draggable={false} />
      ) : (
        <span className="queue-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} />
      )}
      <span className="queue-text">
        <span className="queue-title">{song.title}</span>
        <span className="small muted">{song.artist || "Artista desconhecido"}</span>
      </span>
      <span className="num faint small">{song.duration ? clock(song.duration) : ""}</span>
    </>
  );
}

/** Presença das linhas da fila: só com `on` (fila curta); senão as linhas entram e saem na hora. */
function RowPresence({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? (
    <AnimatePresence mode="popLayout" initial={false}>
      {children}
    </AnimatePresence>
  ) : (
    <>{children}</>
  );
}

/** Entrada e saída do popover do timer (barra do player e Tocando agora no celular). */
export const popoverMotion = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.18, ease: EASE_OUT } },
  exit: { opacity: 0, y: 4, transition: { duration: 0.12, ease: EASE_IN } },
};

const SLEEP_OPTIONS: (number | "track")[] = [15, 30, 45, 60, 90, "track"];

/** Timer para dormir: pausa depois de N minutos (baixando o volume) ou no fim da música. */
export function SleepMenu({ onDone, inSheet = false }: { onDone: () => void; inSheet?: boolean }) {
  const p = usePlayer();
  const [, tick] = useState(0);
  useEffect(() => {
    if (p.sleep?.kind !== "minutes") return;
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [p.sleep]);
  const left = p.sleep?.kind === "minutes" ? Math.max(0, (p.sleep.endsAt - Date.now()) / 1000) : 0;
  return (
    <div className={inSheet ? "menu-pop menu-pop-sheet" : "menu-pop glass"} role="menu" aria-label="Timer para dormir">
      {!inSheet && <span className="eyebrow">Timer para dormir</span>}
      {p.sleep && (
        <p className="small muted">{p.sleep.kind === "track" ? "Pausa no fim desta música." : `Pausa em ${clock(left)}.`}</p>
      )}
      <div className="menu-grid">
        {SLEEP_OPTIONS.map((o) => (
          <button
            key={String(o)}
            type="button"
            role="menuitem"
            className="menu-chip"
            onClick={() => {
              p.setSleep(o);
              onDone();
            }}
          >
            {o === "track" ? "Fim da música" : `${o} min`}
          </button>
        ))}
      </div>
      {p.sleep && (
        <button
          type="button"
          role="menuitem"
          className="btn-ghost small-btn"
          onClick={() => {
            p.setSleep(null);
            onDone();
          }}
        >
          Desligar timer
        </button>
      )}
    </div>
  );
}
