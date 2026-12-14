import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { reducedMotion } from "../motion/tokens";
import { holdEscape } from "./useDialog";
import { dropIndex, edgeSpeed, edgeZone, rowShift, rubber } from "./queueWindow";

/** Quanto o ponteiro anda antes de a música sair do lugar (px): menos que isto é um clique. */
const SLOP = 4;
/** A rolagem sozinha ganha velocidade aos poucos (ms), para não dar tranco; para parar, é na hora. */
const SPEED_UP_MS = 110;
/** A música solta desliza da mão até o lugar dela. */
const SETTLE_MS = 200;

interface Drag {
  key: string;
  keys: readonly string[];
  pointer: number;
  from: number;
  to: number;
  /** onde o ponteiro apertou e onde está (px da janela) */
  downY: number;
  y: number;
  /** do topo da linha até o ponteiro: a música fica presa ao ponto em que foi pega */
  grab: number;
  top: number;
  bottom: number;
  ghostTop: number;
  moving: boolean;
  /** quanto da zona de cada ponta já vale (ver `edgeSpeed`) */
  reachTop: number;
  reachBottom: number;
  speed: number;
  rest: number;
  last: number;
  frame: number;
  /** devolve o Esc à janela da fila */
  freeEscape: () => void;
}

/**
 * Arrastar uma música da fila. A música na mão é uma cópia que flutua por cima da lista, presa ao ponteiro; a
 * lista segue viva por baixo: rola (roda, outro dedo ou sozinha, perto das pontas) e desenha as linhas que
 * chegam. O lugar sai da conta, porque toda linha tem a mesma altura, e não das linhas na tela: numa fila longa
 * a linha de origem pode até sair do DOM. Durante o arraste o React não desenha nada: as linhas abrem espaço por
 * `translate`, direto no estilo.
 */
export function useQueueDrag(o: {
  list: RefObject<HTMLElement | null>;
  keys: readonly string[];
  row: number;
  gap: number;
  onMove: (from: number, to: number) => void;
  onEnd: () => void;
}) {
  const pitch = o.row + o.gap;
  const opts = useRef(o);
  opts.current = o;
  const drag = useRef<Drag | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const settling = useRef<Animation | null>(null);
  const landed = useRef(false); // soltou noutro lugar: as linhas voltam ao normal junto com a nova ordem
  const dropped = useRef(false); // o clique que vem depois de soltar não toca a música
  const [lifted, setLifted] = useState<{ key: string; held: boolean } | null>(null);

  const rowsOf = (el: HTMLElement) => el.querySelectorAll<HTMLElement>("[data-index]");
  /** As linhas entre a origem e o destino abrem espaço. Vale também para as que acabaram de entrar no DOM. */
  const shift = () => {
    const d = drag.current;
    const el = opts.current.list.current;
    if (!el || !d?.moving) return;
    for (const row of rowsOf(el)) {
      const by = rowShift(Number(row.dataset.index), d.from, d.to) * pitch;
      const next = by ? `0 ${by}px` : "";
      if (row.dataset.shift !== next) {
        row.dataset.shift = next;
        row.style.translate = next;
      }
    }
  };
  const unshift = (el: HTMLElement) => {
    for (const row of rowsOf(el)) {
      delete row.dataset.shift;
      row.style.translate = "";
    }
  };
  const place = (d: Drag) => {
    if (ghost.current) ghost.current.style.transform = `translateY(${d.ghostTop - d.top}px)`;
  };
  const clear = () => {
    settling.current?.cancel();
    settling.current = null;
    delete opts.current.list.current?.dataset.moving;
    setLifted(null);
  };

  const step = (now: number) => {
    const d = drag.current;
    const el = opts.current.list.current;
    if (!d || !el) return;
    const dt = Math.min(48, now - d.last);
    d.last = now;
    const zone = edgeZone(d.bottom - d.top);
    const above = d.y - d.top;
    const below = d.bottom - d.y;
    d.reachTop = Math.max(d.reachTop, Math.min(zone, above));
    d.reachBottom = Math.max(d.reachBottom, Math.min(zone, below));
    const want = edgeSpeed(below, d.reachBottom) - edgeSpeed(above, d.reachTop);
    // ganha velocidade aos poucos; perde, para ou muda de lado na hora
    const base = Math.sign(want) === Math.sign(d.speed) ? d.speed : 0;
    d.speed = Math.abs(want) <= Math.abs(base) ? want : base + (want - base) * (1 - Math.exp(-dt / SPEED_UP_MS));
    if (d.speed !== 0) {
      // o navegador pode arredondar o scrollTop: a sobra fica para o próximo quadro, senão o começo lento não anda
      const top = Math.min(Math.max(0, el.scrollTop + d.rest + (d.speed * dt) / 1000), el.scrollHeight - el.clientHeight);
      el.scrollTop = top;
      d.rest = Math.abs(top - el.scrollTop) < 1 ? top - el.scrollTop : 0;
    }
    d.ghostTop = rubber(d.y - d.grab, d.top, d.bottom - opts.current.row);
    place(d);
    const middle = Math.min(Math.max(d.ghostTop + opts.current.row / 2, d.top + 1), d.bottom - 1);
    const to = dropIndex({ y: middle - d.top + el.scrollTop, pitch, count: d.keys.length, current: d.to });
    if (to !== d.to) {
      d.to = to;
      shift();
    }
    d.frame = requestAnimationFrame(step);
  };

  const lift = (d: Drag, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    d.top = box.top;
    d.bottom = Math.min(box.bottom, window.innerHeight);
    const rowTop = box.top + d.from * pitch - el.scrollTop;
    d.grab = d.downY - rowTop;
    d.ghostTop = rowTop;
    // pega já perto de uma ponta: a zona só vale a partir dali, senão a lista sairia correndo ao pegar a música
    const zone = edgeZone(d.bottom - d.top);
    d.reachTop = Math.min(zone, d.downY - d.top - SLOP * 2);
    d.reachBottom = Math.min(zone, d.bottom - d.downY - SLOP * 2);
    settling.current?.cancel(); // pegou outra antes de a anterior assentar
    settling.current = null;
    d.moving = true;
    d.freeEscape = holdEscape(); // o Esc desiste do arraste, sem fechar a fila
    d.last = performance.now();
    el.dataset.moving = "";
    try {
      el.setPointerCapture(d.pointer);
    } catch {
      // ponteiro que já soltou: o pointerup vem em seguida
    }
    setLifted({ key: d.key, held: true });
    d.frame = requestAnimationFrame(step);
  };

  const stop = useRef<(keep: boolean) => void>(() => {});
  const onPointerDown = (e: ReactPointerEvent, key: string, index: number) => {
    const el = o.list.current;
    if (!el || drag.current || !e.isPrimary || e.button !== 0) return;
    const d: Drag = {
      key, keys: o.keys, pointer: e.pointerId, from: index, to: index, downY: e.clientY, y: e.clientY,
      grab: 0, top: 0, bottom: 0, ghostTop: 0, moving: false, reachTop: 0, reachBottom: 0, speed: 0, rest: 0, last: 0, frame: 0,
      freeEscape: () => {},
    };
    drag.current = d;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== d.pointer) return;
      d.y = ev.clientY;
      if (!d.moving && Math.abs(d.y - d.downY) >= SLOP) lift(d, el);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === d.pointer) stop.current(ev.type === "pointerup");
    };
    const escape = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !d.moving) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      stop.current(false);
    };
    const away = () => stop.current(false);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", away);
    window.addEventListener("resize", away);
    stop.current = (keep) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", away);
      window.removeEventListener("resize", away);
      stop.current = () => {};
      cancelAnimationFrame(d.frame);
      d.freeEscape();
      drag.current = null;
      if (!d.moving) return;
      dropped.current = true;
      const to = keep ? d.to : d.from;
      if (to !== d.from) {
        landed.current = true;
        opts.current.onMove(d.from, to);
      } else {
        unshift(el); // desistiu ou voltou ao mesmo lugar: as linhas se fecham deslizando
      }
      setLifted({ key: d.key, held: false });
      const g = ghost.current;
      if (!g || reducedMotion()) return clear();
      const top = d.top + to * pitch - el.scrollTop;
      const seen = top > d.top - pitch && top < d.bottom;
      const now = g.style.transform;
      const a = g.animate(seen ? { transform: [now, `translateY(${top - d.top}px)`] } : { opacity: [1, 0] }, { duration: SETTLE_MS, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" });
      settling.current = a;
      a.onfinish = clear;
    };
  };

  // a fila mudou com a música na mão (outra saiu, o aleatório ligou): os lugares não valem mais
  useLayoutEffect(() => {
    const d = drag.current;
    if (!d || d.keys === o.keys) return;
    if (d.keys.length === o.keys.length && d.keys.every((k, i) => k === o.keys[i])) d.keys = o.keys;
    else stop.current(false);
  }, [o.keys]);
  useEffect(
    () => () => {
      stop.current(false);
      settling.current?.cancel();
    },
    [],
  );

  // depois de cada desenho: as linhas que chegaram abrem espaço; ao soltar, todas voltam ao normal no mesmo quadro
  useLayoutEffect(() => {
    if (drag.current?.moving) {
      place(drag.current);
      shift();
    } else if (landed.current && o.list.current) {
      landed.current = false;
      delete o.list.current.dataset.moving; // sem a transição, senão as linhas deslizariam de volta
      unshift(o.list.current);
    }
  });

  return {
    /** a música na mão (`held`) ou ainda assentando no lugar, ou null */
    lifted,
    ghost,
    /** há uma música na mão (ou prestes a sair do lugar)? */
    busy: () => drag.current !== null,
    onPointerDown,
    /** um toque novo vale: no toque, soltar não gera clique, e a trava abaixo ficaria armada para o próximo */
    onPointerDownCapture: () => {
      dropped.current = false;
    },
    /** o clique do fim do arraste não vale como clique na música */
    onClickCapture: (e: { preventDefault(): void; stopPropagation(): void }) => {
      if (!dropped.current) return;
      dropped.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
