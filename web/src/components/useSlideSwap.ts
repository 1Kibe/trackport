import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { reducedMotion } from "../motion/tokens";
import { MINI_SLIDE_MS } from "./miniLogic";

export interface SlideSwapOptions {
  /** Quanto o elemento sai para o lado do gesto. */
  out: number;
  /** De quanto ele volta, pelo lado oposto. */
  inFrom: number;
  unit: "px" | "%";
  /** O elemento some (opacidade) durante a saída. Padrão: sim. */
  fade?: boolean;
  /** A música mostrada agora: se mudar por fora no meio da troca, a troca não pula mais uma. */
  songId: string;
  /** Quanto o elemento fica invisível depois da troca, esperando algo assíncrono (a capa nova), em ms. Padrão: 0. */
  hold?: number;
}

export type SwapDir = "next" | "prev";

/** Os `transform` de saída e de entrada para cada sentido: "next" sai para a esquerda e volta pela direita. */
export function slideValues(dir: SwapDir, o: Pick<SlideSwapOptions, "out" | "inFrom" | "unit">): { exit: string; enter: string } {
  const sign = dir === "next" ? -1 : 1;
  return { exit: `translateX(${sign * o.out}${o.unit})`, enter: `translateX(${-sign * o.inFrom}${o.unit})` };
}

interface Running {
  finish: () => void;
  cancel: () => void;
}

/**
 * A troca de música deslizando (mini player e CD): sai pelo lado do gesto em 170 ms, troca a música, e volta pelo
 * lado oposto. Sem movimento reduzido, troca no lugar. `settle` conclui a troca em andamento na hora (um arraste
 * novo); desmontar cancela sem trocar. O React renderiza a música nova (`flushSync`) antes de a entrada começar.
 */
export function useSlideSwap(ref: RefObject<HTMLElement | null>, options: SlideSwapOptions) {
  const latest = useRef(options);
  latest.current = options;
  const running = useRef<Running | null>(null);

  const settle = useCallback(() => {
    running.current?.finish();
    running.current = null;
  }, []);
  // desmontou no meio da troca: solta os temporizadores e os estilos, sem trocar de música
  useEffect(
    () => () => {
      running.current?.cancel();
      running.current = null;
    },
    [],
  );

  const swap = useCallback(
    (dir: SwapDir, go: (() => void) | null | undefined) => {
      const el = ref.current;
      const o = latest.current;
      const clear = () => {
        if (!el) return;
        el.style.transition = "";
        el.style.transform = "";
        el.style.opacity = "";
      };
      if (!el || !go) return clear();
      if (reducedMotion()) {
        clear();
        return go();
      }
      const { exit, enter } = slideValues(dir, o);
      const shownId = o.songId;
      let fired = false;
      const fire = () => {
        if (fired) return;
        fired = true;
        // a música já mudou por fora (acabou, outro controle): não pula mais uma
        if (latest.current.songId === shownId) flushSync(go);
      };
      const timers: number[] = [];
      const enterNow = () => {
        el.style.transition = "none";
        el.style.transform = enter;
        void el.offsetWidth; // fixa o ponto de partida antes de religar a transição
        el.style.transition = "";
        el.style.transform = "";
        el.style.opacity = "";
        timers.push(window.setTimeout(() => (running.current = null), MINI_SLIDE_MS));
      };
      el.style.transform = exit;
      if (o.fade !== false) el.style.opacity = "0";
      timers.push(
        window.setTimeout(() => {
          fire();
          if (!o.hold) return enterNow();
          // a música nova já está na tela; o elemento espera, escondido, o que chega depois (a capa)
          el.style.transition = "none";
          el.style.transform = enter;
          el.style.opacity = "0";
          timers.push(window.setTimeout(enterNow, o.hold));
        }, MINI_SLIDE_MS),
      );
      running.current = {
        finish: () => {
          timers.forEach(window.clearTimeout);
          fire();
          clear();
        },
        cancel: () => {
          timers.forEach(window.clearTimeout);
          clear();
        },
      };
    },
    [ref],
  );

  return useMemo(() => ({ settle, swap }), [settle, swap]);
}
