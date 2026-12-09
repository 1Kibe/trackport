import { useEffect, useRef, type RefObject } from "react";
import { createDrag, type DragOptions, type Point } from "./drag";

export type UseDragOptions = DragOptions & { enabled: boolean; ignore?: string };

/** Liga o núcleo do arraste aos eventos de ponteiro do elemento. */
export function useDrag<T extends HTMLElement>(ref: RefObject<T | null>, o: UseDragOptions): void {
  // Sempre a versão mais recente das opções, sem religar os ouvintes a cada render.
  const latest = useRef(o);
  latest.current = o;
  const { enabled } = o;

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;

    const drag = createDrag({
      get axes() {
        return latest.current.axes;
      },
      get edge() {
        return latest.current.edge;
      },
      get top() {
        return latest.current.top;
      },
      get hold() {
        return latest.current.hold;
      },
      canStart: (dx, dy, target) => latest.current.canStart?.(dx, dy, target) ?? true,
      onStart: (a) => {
        el.dataset.dragging = "";
        latest.current.onStart?.(a);
      },
      onMove: (dx, dy, a) => latest.current.onMove(dx, dy, a),
      onEnd: (r) => {
        delete el.dataset.dragging;
        latest.current.onEnd(r);
      },
      onTap: () => latest.current.onTap?.(),
    });

    const point = (e: PointerEvent): Point => ({
      x: e.clientX,
      y: e.clientY,
      t: e.timeStamp,
      primary: e.isPrimary,
      target: e.target,
    });

    const onMove = (e: PointerEvent) => drag.move(point(e));
    const unbind = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    // O clique de depois de segurar/arrastar pode cair em outro elemento (ex.: o véu de uma folha recém-aberta).
    let stopWindowClick: (() => void) | null = null;
    const armWindowClick = () => {
      stopWindowClick?.();
      let timer = 0;
      const onWindowClick = (e: MouseEvent) => {
        if (drag.suppressClick()) {
          e.preventDefault();
          e.stopPropagation();
        }
        stop();
      };
      const stop = () => {
        window.removeEventListener("click", onWindowClick, true);
        window.clearTimeout(timer);
        stopWindowClick = null;
      };
      window.addEventListener("click", onWindowClick, true);
      timer = window.setTimeout(stop, 700);
      stopWindowClick = stop;
    };
    const onUp = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      unbind();
      drag.up(point(e));
      if (drag.pending) armWindowClick();
    };
    const onCancel = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      unbind();
      drag.cancel();
      delete el.dataset.dragging;
    };
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      unbind();
      // Um pointerup perdido deixaria o arraste anterior vivo: encerra antes de qualquer outro toque, ignorado ou não.
      drag.cancel();
      delete el.dataset.dragging;
      const ignore = latest.current.ignore;
      if (ignore && e.target instanceof Element && e.target.closest(ignore)) return;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      drag.down(point(e));
    };
    const onClick = (e: MouseEvent) => {
      if (drag.suppressClick()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("click", onClick, true);
      unbind();
      stopWindowClick?.();
      drag.cancel();
      delete el.dataset.dragging;
    };
  }, [ref, enabled]);
}
