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
  /** Quanto o elemento fica, no máximo, invisível depois da troca, esperando algo assíncrono (a capa nova), em ms. Padrão: 0. */
  hold?: number;
  /**
   * O que esperar, com o elemento escondido, depois da troca (a capa nova já aplicada): ele volta assim que
   * isto termina, ou em `hold` ms, o que vier antes. Sem isto (ou devolvendo nada), volta na hora.
   */
  ready?: () => PromiseLike<unknown> | undefined;
}

export type SwapDir = "next" | "prev";

/** Os `transform` de saída e de entrada para cada sentido: "next" sai para a esquerda e volta pela direita. */
export function slideValues(dir: SwapDir, o: Pick<SlideSwapOptions, "out" | "inFrom" | "unit">): { exit: string; enter: string } {
  const sign = dir === "next" ? -1 : 1;
  return { exit: `translateX(${sign * o.out}${o.unit})`, enter: `translateX(${-sign * o.inFrom}${o.unit})` };
}

export interface Running {
  finish: () => void;
  cancel: () => void;
}

/** Onde o elemento está na troca: `hidden` vai do fim da saída ao começo da volta (fora da tela, invisível). */
export type SwapPhase = "idle" | "out" | "hidden" | "in";

/** O que a troca mexe no elemento. */
export type SlideTarget = { style: Pick<CSSStyleDeclaration, "transition" | "transform" | "opacity">; readonly offsetWidth: number };

interface SlideRun {
  /** Troca a música (já dentro do `flushSync`); não chamada se ela mudou por fora no meio. */
  go: () => void;
  /** As opções de agora (a música mostrada muda a cada render). */
  latest: () => SlideSwapOptions;
  phase: { current: SwapPhase };
  /** A troca acabou sozinha (a volta terminou). */
  done: () => void;
}

/**
 * Uma troca deslizando, sem React: sai em `MINI_SLIDE_MS`, troca a música fora da tela, espera escondido a capa
 * nova (`ready`, até `hold` ms) e volta pelo lado oposto. Devolve como concluir na hora ou cancelar.
 */
export function startSlide(el: SlideTarget, dir: SwapDir, run: SlideRun): Running {
  const o = run.latest();
  const { exit, enter } = slideValues(dir, o);
  const shownId = o.songId;
  const timers: ReturnType<typeof setTimeout>[] = [];
  let fired = false;
  let over = false;
  const clear = () => {
    run.phase.current = "idle";
    el.style.transition = "";
    el.style.transform = "";
    el.style.opacity = "";
  };
  const fire = () => {
    if (fired) return;
    fired = true;
    // a música já mudou por fora (acabou, outro controle): não pula mais uma
    if (run.latest().songId === shownId) run.go();
  };
  const enterNow = () => {
    if (over) return;
    over = true;
    run.phase.current = "in";
    el.style.transition = "none";
    el.style.transform = enter;
    void el.offsetWidth; // fixa o ponto de partida antes de religar a transição
    el.style.transition = "";
    el.style.transform = "";
    el.style.opacity = "";
    timers.push(
      setTimeout(() => {
        run.phase.current = "idle";
        run.done();
      }, MINI_SLIDE_MS),
    );
  };
  run.phase.current = "out";
  el.style.transform = exit;
  if (o.fade !== false) el.style.opacity = "0";
  timers.push(
    setTimeout(() => {
      // fora da tela: quem renderiza a música nova pode trocar sem animação (ver `phase`)
      run.phase.current = "hidden";
      fire();
      const wait = o.hold ? run.latest().ready?.() : undefined;
      if (!wait) return enterNow();
      // a música nova já está na tela; o elemento espera, escondido, o que chega depois (a capa)
      el.style.transition = "none";
      el.style.transform = enter;
      el.style.opacity = "0";
      timers.push(setTimeout(enterNow, o.hold));
      wait.then(enterNow, enterNow);
    }, MINI_SLIDE_MS),
  );
  return {
    finish: () => {
      timers.forEach(clearTimeout);
      over = true;
      fire();
      clear();
    },
    cancel: () => {
      timers.forEach(clearTimeout);
      over = true;
      clear();
    },
  };
}

/**
 * A troca de música deslizando (mini player e CD): sai pelo lado do gesto em 170 ms, troca a música, e volta pelo
 * lado oposto. Sem movimento reduzido, troca no lugar. `settle` conclui a troca em andamento na hora (um arraste
 * novo); desmontar cancela sem trocar. O React renderiza a música nova (`flushSync`) antes de a entrada começar.
 * `phase` diz, a quem renderiza a música nova, se o elemento está fora da tela (`hidden`): aí a troca pode ser
 * seca, sem animação, porque ninguém vê.
 */
export function useSlideSwap(ref: RefObject<HTMLElement | null>, options: SlideSwapOptions) {
  const latest = useRef(options);
  latest.current = options;
  const running = useRef<Running | null>(null);
  const phase = useRef<SwapPhase>("idle");

  const settle = useCallback(() => {
    running.current?.finish();
    running.current = null;
  }, []);
  // desmontou no meio da troca: solta os temporizadores e os estilos, sem trocar de música
  useEffect(
    () => () => {
      running.current?.cancel();
      running.current = null;
      phase.current = "idle";
    },
    [],
  );

  const swap = useCallback(
    (dir: SwapDir, go: (() => void) | null | undefined) => {
      const el = ref.current;
      if (!el) return;
      if (!go || reducedMotion()) {
        phase.current = "idle";
        el.style.transition = "";
        el.style.transform = "";
        el.style.opacity = "";
        return go?.();
      }
      const me = startSlide(el, dir, {
        go: () => flushSync(go),
        latest: () => latest.current,
        phase,
        done: () => {
          if (running.current === me) running.current = null;
        },
      });
      running.current = me;
    },
    [ref],
  );

  return useMemo(() => ({ settle, swap, phase }), [settle, swap]);
}
