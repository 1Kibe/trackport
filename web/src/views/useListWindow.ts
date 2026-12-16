import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { type ListWindow, listWindow, rowAt, scrollParent } from "../components/listWindow";
import { setScrollLabel } from "../components/scrollLabel";

/** Listas até este tamanho desenham todas as linhas (e guardam a animação e a busca da página). */
export const WINDOW_FROM = 120;
const FIRST = 48;
/** linhas desenhadas além das à vista, de cada lado: a rolagem rápida não chega na borda */
const OVERSCAN = 24;
const STEP = 12;
/** a altura de uma linha antes de medir (a do desktop) */
const PITCH_GUESS = 58;

/**
 * Lista longa sem "Mostrar mais": só as linhas perto da área visível são desenhadas, medindo a altura
 * de uma linha e acompanhando a rolagem de quem rola (a área principal no desktop). `label` diz o que
 * aparece no balão da barra lateral em cada linha.
 */
export function useListWindow(
  count: number,
  list: RefObject<HTMLElement | null>,
  label?: (index: number) => string | null,
): ListWindow & { pitch: number; on: boolean } {
  const on = count > WINDOW_FROM;
  const [win, setWin] = useState<ListWindow>({ start: 0, end: Math.min(count, FIRST) });
  const [pitch, setPitch] = useState(PITCH_GUESS);
  const labelRef = useRef(label);
  labelRef.current = label;

  useLayoutEffect(() => {
    const el = list.current;
    if (!on || !el) return;
    const box = scrollParent(el);
    let frame = 0;
    let row = PITCH_GUESS;
    const geometry = () => {
      const rows = el.querySelectorAll<HTMLElement>(":scope > .track");
      const measured = rows.length >= 2 ? rows[1].offsetTop - rows[0].offsetTop : (rows[0]?.offsetHeight ?? 0);
      if (measured > 0) row = measured;
      const viewTop = box ? box.scrollTop : window.scrollY;
      const viewHeight = box ? box.clientHeight : window.innerHeight;
      const boxTop = box ? box.getBoundingClientRect().top : 0;
      const pad = parseFloat(getComputedStyle(el).paddingTop) || 0;
      return { viewTop, viewHeight, offset: el.getBoundingClientRect().top - boxTop + viewTop + pad };
    };
    const compute = () => {
      frame = 0;
      const g = geometry();
      setPitch((p) => (p === row ? p : row));
      const next = listWindow({ count, pitch: row, offset: g.offset, viewTop: g.viewTop, viewHeight: g.viewHeight, overscan: OVERSCAN, step: STEP });
      setWin((w) => (w.start === next.start && w.end === next.end ? w : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(compute);
    };
    compute();
    const target: HTMLElement | Window = box ?? window;
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const off = box
      ? setScrollLabel(box, (y) => {
          const g = geometry();
          const i = rowAt(y, { count, pitch: row, offset: g.offset });
          return i < 0 || y < g.offset - row ? null : (labelRef.current?.(i) ?? null);
        })
      : () => undefined;
    return () => {
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
      off();
    };
  }, [on, count, list]);

  return on ? { ...win, end: Math.min(win.end, count), pitch, on } : { start: 0, end: count, pitch, on };
}
