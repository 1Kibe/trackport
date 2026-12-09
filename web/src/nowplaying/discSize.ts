// Tamanho do canvas do CD e o ponteiro sobre ele. Os dois vêm da página: num worker não há layout nem
// eventos de ponteiro, então a página mede e repassa; na thread principal, o desenho mede sozinho.

/** A resolução do canvas: a mesma regra do WebGPU (`surface(... dpr: [1, 1.5])`). */
export function canvasSize(clientWidth: number, clientHeight: number, devicePixelRatio: number): [number, number] {
  const dpr = Math.min(1.5, Math.max(1, devicePixelRatio));
  return [Math.max(1, Math.floor(Math.round(clientWidth * dpr))), Math.max(1, Math.floor(Math.round(clientHeight * dpr)))];
}

/** De onde o desenho tira o tamanho do canvas, em pixels. */
export interface SizeSource {
  /** O tamanho agora. */
  readonly current: readonly [number, number];
  /** Avisa a cada mudança (não na hora do registro). Devolve a função que para de avisar. */
  onChange(cb: (size: readonly [number, number]) => void): () => void;
}

/** O tamanho que o layout dá ao canvas, avisado pelo ResizeObserver e pela mudança da janela. */
export function layoutSize(canvas: HTMLCanvasElement): SizeSource {
  const measure = () => canvasSize(canvas.clientWidth, canvas.clientHeight, globalThis.devicePixelRatio ?? 1);
  return {
    get current() {
      return measure();
    },
    onChange(cb) {
      const notify = () => cb(measure());
      const observer = typeof ResizeObserver === "function" ? new ResizeObserver(notify) : null;
      observer?.observe(canvas);
      const view = canvas.ownerDocument.defaultView ?? globalThis;
      view.addEventListener("resize", notify);
      return () => {
        observer?.disconnect();
        view.removeEventListener("resize", notify);
      };
    },
  };
}

/** Um tamanho que muda só quando alguém manda (o worker recebe o da página por mensagem). */
export function pushedSize(first: readonly [number, number]): SizeSource & { set(size: readonly [number, number]): void } {
  let size = first;
  const listeners = new Set<(size: readonly [number, number]) => void>();
  return {
    get current() {
      return size;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    set(next) {
      size = next;
      for (const cb of listeners) cb(size);
    },
  };
}

/** Quem recebe o ponteiro, já em coordenadas do disco: o centro é 0 e a borda do disco fica perto de 1. */
export interface DiscPointer {
  pointer(x: number, y: number): void;
  leave(): void;
  click(x: number, y: number): void;
}

/** Posição de um evento em coordenadas do disco (2,5 = o canvas tem 2,5 raios do disco de lado). */
export function discPoint(e: { clientX: number; clientY: number }, r: { left: number; top: number; width: number; height: number }): [number, number] {
  const s = Math.max(1, Math.min(r.width, r.height));
  return [((e.clientX - r.left - r.width / 2) / s) * 2.5, ((e.clientY - r.top - r.height / 2) / s) * 2.5];
}

/** Liga os eventos de ponteiro do canvas a `target`. Devolve a função que desliga. */
export function bindPointer(canvas: HTMLCanvasElement, target: DiscPointer): () => void {
  // arrastando o CD para o lado (celular, `data-dragging` no host do CD ou na tela do Tocando agora): avisa "saiu" uma vez e para de inclinar
  let held = false;
  const move = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    if (canvas.closest("[data-dragging]")) {
      if (!held) target.leave();
      held = true;
      return;
    }
    held = false;
    const [x, y] = discPoint(e, canvas.getBoundingClientRect());
    target.pointer(x, y);
  };
  const leave = () => target.leave();
  const click = (e: MouseEvent) => {
    const [x, y] = discPoint(e, canvas.getBoundingClientRect());
    target.click(x, y);
  };
  canvas.addEventListener("pointermove", move, { passive: true });
  canvas.addEventListener("pointerdown", move, { passive: true });
  canvas.addEventListener("pointerleave", leave);
  canvas.addEventListener("pointercancel", leave);
  canvas.addEventListener("click", click);
  return () => {
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("pointerdown", move);
    canvas.removeEventListener("pointerleave", leave);
    canvas.removeEventListener("pointercancel", leave);
    canvas.removeEventListener("click", click);
  };
}
