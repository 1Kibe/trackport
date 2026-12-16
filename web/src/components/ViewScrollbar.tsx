// A barra de rolagem da área principal no computador. A área esconde a barra do sistema (com setas e
// fundo cinza, ela passava por cima dos cantos do vidro), e sem barra nenhuma uma lista longa só descia
// na roda do mouse. Esta fica por cima da borda direita da área: aparece ao rolar ou com o mouse nela,
// arrasta, e um clique na pista vai direto para aquele ponto. Arrastando, um balão diz onde se está
// (a letra, a data…), quando a tela tem uma lista longa (scrollLabel.ts).
import { type RefObject, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { scrollLabelAt } from "./scrollLabel";

const INSET = 10; // px da pista até as bordas da área (os cantos do vidro)
const RAIL_W = 14;
const MIN_THUMB = 40;
const HIDE_AFTER_MS = 1200;
/** o balão fala da linha um pouco abaixo do topo, a que ainda está inteira à vista */
const LABEL_DOWN = 40;

/** Posição e tamanho da cápsula: `max` é o quanto a área rola, `track` a altura da pista. */
export function thumbGeometry(o: { track: number; client: number; scroll: number; top: number; min: number }) {
  const max = Math.max(0, o.scroll - o.client);
  const size = Math.min(o.track, Math.max(o.min, o.scroll > 0 ? (o.track * o.client) / o.scroll : o.track));
  const room = Math.max(0, o.track - size);
  const at = max > 0 ? (room * Math.min(Math.max(o.top, 0), max)) / max : 0;
  return { max, size, room, at };
}

/** Onde a área tem de estar para a cápsula ficar em `at` (px a partir do topo da pista). */
export function scrollForThumb(at: number, room: number, max: number): number {
  if (room <= 0) return 0;
  return (Math.min(Math.max(at, 0), room) / room) * max;
}

export function ViewScrollbar({ target }: { target: RefObject<HTMLElement | null> }) {
  const rail = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const view = target.current;
    const r = rail.current;
    const t = thumb.current;
    const b = bubble.current;
    if (!view || !r || !t || !b) return;
    let frame = 0;
    let hide = 0;
    let drag: { from: number; at: number } | null = null;
    let geo = { max: 0, size: 0, room: 0, at: 0, top: 0 };

    const label = () => {
      const text = drag ? scrollLabelAt(view, view.scrollTop + LABEL_DOWN) : null;
      if (!text) {
        b.removeAttribute("data-show");
        return;
      }
      b.textContent = text;
      b.style.top = `${geo.top + geo.at + geo.size / 2}px`;
      b.setAttribute("data-show", "");
    };
    const place = () => {
      frame = 0;
      const box = view.getBoundingClientRect();
      const track = Math.max(0, box.height - 2 * INSET);
      const g = thumbGeometry({ track, client: view.clientHeight, scroll: view.scrollHeight, top: view.scrollTop, min: MIN_THUMB });
      geo = { ...g, top: box.top + INSET };
      r.hidden = g.max <= 1 || box.height < 120;
      r.style.top = `${box.top + INSET}px`;
      r.style.left = `${box.right - RAIL_W - 2}px`;
      r.style.height = `${track}px`;
      b.style.right = `${window.innerWidth - box.right + RAIL_W + 8}px`;
      t.style.height = `${g.size}px`;
      t.style.transform = `translateY(${g.at}px)`;
      label();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    const show = () => {
      r.setAttribute("data-on", "");
      window.clearTimeout(hide);
      hide = window.setTimeout(() => {
        if (!drag) r.removeAttribute("data-on");
      }, HIDE_AFTER_MS);
    };
    const onScroll = () => {
      schedule();
      show();
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      // fora da cápsula: ela vem para debaixo do ponteiro e já segue arrastando dali
      if (e.target !== t) {
        const at = e.clientY - geo.top - geo.size / 2;
        view.scrollTop = scrollForThumb(at, geo.room, geo.max);
        geo.at = Math.min(Math.max(at, 0), geo.room);
      }
      drag = { from: e.clientY, at: geo.at };
      r.setPointerCapture(e.pointerId);
      r.setAttribute("data-drag", "");
      show();
      label();
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      view.scrollTop = scrollForThumb(drag.at + e.clientY - drag.from, geo.room, geo.max);
    };
    const onUp = (e: PointerEvent) => {
      if (!drag) return;
      drag = null;
      if (r.hasPointerCapture(e.pointerId)) r.releasePointerCapture(e.pointerId);
      r.removeAttribute("data-drag");
      label();
      show();
    };
    // a roda em cima da pista rola a área, como em qualquer barra
    const onWheel = (e: WheelEvent) => view.scrollBy({ top: e.deltaY, left: 0 });

    place();
    view.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", schedule);
    r.addEventListener("pointerdown", onDown);
    r.addEventListener("pointermove", onMove);
    r.addEventListener("pointerup", onUp);
    r.addEventListener("pointercancel", onUp);
    r.addEventListener("pointerenter", show);
    r.addEventListener("wheel", onWheel, { passive: true });
    // a altura do conteúdo muda sem rolar (a lista chega, uma playlist abre): a área e o que há nela
    const ro = new ResizeObserver(schedule);
    ro.observe(view);
    for (const child of view.children) ro.observe(child);
    const mo = new MutationObserver(() => {
      ro.disconnect();
      ro.observe(view);
      for (const child of view.children) ro.observe(child);
      schedule();
    });
    mo.observe(view, { childList: true });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(hide);
      view.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", schedule);
      r.removeEventListener("pointerdown", onDown);
      r.removeEventListener("pointermove", onMove);
      r.removeEventListener("pointerup", onUp);
      r.removeEventListener("pointercancel", onUp);
      r.removeEventListener("pointerenter", show);
      r.removeEventListener("wheel", onWheel);
      ro.disconnect();
      mo.disconnect();
    };
  }, [target]);

  // no corpo da página: dentro do vidro, o `backdrop-filter` dele prenderia o `position: fixed`
  return createPortal(
    <>
      <div ref={rail} className="view-rail" aria-hidden="true" hidden>
        <div ref={thumb} className="view-rail-thumb" />
      </div>
      <div ref={bubble} className="view-rail-bubble glass" aria-hidden="true" />
    </>,
    document.body,
  );
}
