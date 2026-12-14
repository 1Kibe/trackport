// O lado do worker da seda: recebe o OffscreenCanvas e desenha as cenas que a página manda. A página
// continua dona do laço (painéis, capa, ritmo, grave da música; SilkBackground.tsx): aqui só se desenha.
// No mesmo worker do CD (draw/host.ts), com o mesmo compasso: com o CD girando, a seda desenha no quadro
// de passo dele, e o sistema compõe um quadro só para os dois. Com o CD parado (ou fora da tela), desenha
// na hora em que a cena chega, para o vidro não ficar atrás dos painéis.
import { cancelFrame, type Cadence, createCadence, FRAME_MS, nextFrame } from "../nowplaying/discPace";
import { PACE_STALE_MS, pacedTime } from "./pace";
import type { Renderer, Scene } from "./sceneTypes";
import { createWebGLRenderer } from "./webgl";

/**
 * O compasso da seda quando o worker o marca: um passo a cada `period` ms e o tempo da seda andando
 * `rate` por ms desde a cena (o grave da música acelera a seda; a página mede e manda).
 */
export interface Pace {
  period: number;
  rate: number;
}

/** Da página para o worker. `pace`: o worker marca o compasso desta cena em diante (até outra cena sem ele ou `hold`). */
export type ToSilk =
  | { type: "init"; canvas: OffscreenCanvas; scale: number }
  | { type: "size"; size: [number, number] }
  | { type: "cover"; image: ImageBitmap | null }
  | { type: "draw"; scene: Scene; pace?: Pace }
  | { type: "hold" }
  | { type: "flush" }
  | { type: "dispose" };

/** Do worker para a página. */
export type FromSilk = { type: "ready" } | { type: "error"; message: string } | { type: "flushed" } | { type: "disposed" };

export interface SilkPort {
  postMessage(msg: FromSilk): void;
  onmessage: ((e: MessageEvent<ToSilk>) => void) | null;
  close(): void;
}

export type CreateSilk = (canvas: OffscreenCanvas, scale: number) => Renderer | null;

/** Quadros do worker entre desenhar e responder ao flush (o quadro chegou ao compositor). */
export const FLUSH_FRAMES = 3;
/** Folga do compasso: o quadro que chega um pouco antes do período ainda vale (como em pace.ts). */
const PACE_SLACK_MS = 4;
/** Diferença de tempo da seda tratada como volta (a página atrás do que já foi mostrado), não como salto. */
const BACK_LIMIT = 0.5;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function serveSilk(port: SilkPort, create: CreateSilk = createWebGLRenderer, cadence: Cadence = createCadence()): void {
  let renderer: Renderer | null = null;
  let pending: Scene | null = null;
  let raf = 0;
  let flushRaf = 0;
  let flushWaiting = 0;
  let flushLeft = 0;
  let failed = false;
  // o compasso marcado aqui: a última cena da página, a hora em que chegou e o ritmo
  let paced: { scene: Scene; base: number; at: number; pace: Pace } | null = null;
  let lastPaced = Number.NEGATIVE_INFINITY;
  let paceRaf = 0;
  let paceTimer = 0;
  // o tempo da seda já mostrado: ao trocar de quem marca o compasso, a cena da página pode vir um
  // pouco atrás dele (o worker andou o período); a seda espera em vez de voltar
  let shown = Number.NEGATIVE_INFINITY;

  const fail = (err: unknown) => {
    failed = true;
    pending = null;
    cancelFrame(raf);
    raf = 0;
    port.postMessage({ type: "error", message: message(err) });
  };
  const draw = (scene: Scene) => {
    if (!renderer || failed) return;
    if (scene.time < shown && shown - scene.time < BACK_LIMIT) scene.time = shown;
    shown = scene.time;
    try {
      renderer.draw(scene);
    } catch (err) {
      fail(err);
    }
  };
  const paint = () => {
    const scene = pending;
    pending = null;
    if (scene) draw(scene);
  };
  const stopPaced = () => {
    paced = null;
    cancelFrame(paceRaf);
    clearTimeout(paceTimer);
    paceRaf = paceTimer = 0;
  };
  // um passo a cada período, com o tempo da seda do instante do quadro; sem notícia da página, a seda
  // para onde está. Com o CD girando, o passo vem no quadro de passo dele (o sistema compõe um quadro
  // só para os dois, e o worker não pede quadro a mais); com o CD parado, o worker pede o próprio
  const step = (ts: number) => {
    if (!paced || !renderer || failed) return;
    if (ts - paced.at > paced.pace.period + PACE_STALE_MS) return;
    if (ts - lastPaced < paced.pace.period - PACE_SLACK_MS) return;
    lastPaced = ts;
    paced.scene.time = pacedTime({ base: paced.base, at: paced.at, ...paced.pace }, ts);
    draw(paced.scene);
  };
  const unbeat = cadence.beat?.(step);
  const onPaced = (ts: number) => {
    paceRaf = 0;
    if (!paced || cadence.busy(performance.now())) return; // o CD voltou a girar: os passos vêm dele
    step(ts);
    schedulePaced();
  };
  const schedulePaced = () => {
    if (!paced || paceRaf || paceTimer) return;
    const now = performance.now();
    if (cadence.busy(now)) return;
    const wait = lastPaced + paced.pace.period - PACE_SLACK_MS - now;
    // dorme até perto do passo em vez de acordar a cada quadro da tela
    if (wait > 2 * FRAME_MS)
      paceTimer = setTimeout(() => {
        paceTimer = 0;
        schedulePaced();
      }, wait - FRAME_MS) as unknown as number;
    else paceRaf = nextFrame(onPaced);
  };

  const onFrame = (ts: number) => {
    raf = 0;
    if (!pending) return;
    if (!cadence.due(ts)) {
      raf = nextFrame(onFrame);
      return;
    }
    paint();
  };
  const onFlushFrame = () => {
    flushRaf = 0;
    if (!renderer) return;
    if (--flushLeft > 0) {
      flushRaf = nextFrame(onFlushFrame);
      return;
    }
    for (; flushWaiting > 0; flushWaiting--) port.postMessage({ type: "flushed" });
  };

  port.onmessage = (e) => {
    const msg = e.data;
    switch (msg.type) {
      case "init":
        try {
          renderer = create(msg.canvas, msg.scale);
        } catch {
          renderer = null;
        }
        if (renderer) {
          // GPU perdida no worker: o canvas dele fica vazio; a página volta a desenhar a seda ela mesma
          (msg.canvas as Partial<EventTarget>).addEventListener?.("webglcontextlost", () => {
            if (!failed) fail(new Error("a GPU perdeu o contexto da seda"));
          });
          port.postMessage({ type: "ready" });
        } else fail(new Error("sem WebGL2 para a seda"));
        return;
      case "size":
        renderer?.resize(msg.size[0], msg.size[1]);
        return;
      case "cover":
        try {
          renderer?.setCover(msg.image);
        } catch (err) {
          fail(err);
        }
        msg.image?.close();
        return;
      case "draw":
        if (msg.pace) {
          // daqui em diante o worker marca o compasso desta cena
          cancelFrame(raf);
          raf = 0;
          pending = null;
          paced = { scene: msg.scene, base: msg.scene.time, at: performance.now(), pace: msg.pace };
          schedulePaced();
          return;
        }
        stopPaced();
        // a cena mais nova vale: se duas chegam antes do quadro, só a segunda é desenhada
        pending = msg.scene;
        if (cadence.busy(performance.now())) {
          if (!raf) raf = nextFrame(onFrame);
        } else {
          cancelFrame(raf);
          raf = 0;
          paint();
        }
        return;
      case "hold":
        stopPaced();
        return;
      case "flush": {
        cancelFrame(raf);
        raf = 0;
        paint();
        // o quadro desenhado aqui chega à tela por outro caminho que o da página: responder na hora deixava
        // a página mostrar este canvas antes do quadro (um quadro vazio ou o da vez anterior). Espera
        // alguns quadros do worker, já entregues ao compositor (um flush novo recomeça a conta e todos
        // respondem juntos)
        flushWaiting++;
        flushLeft = FLUSH_FRAMES;
        if (!flushRaf) flushRaf = nextFrame(onFlushFrame);
        return;
      }
      case "dispose":
        stopPaced();
        unbeat?.();
        cancelFrame(raf);
        cancelFrame(flushRaf);
        raf = flushRaf = 0;
        pending = null;
        renderer?.dispose();
        renderer = null;
        port.postMessage({ type: "disposed" });
        port.close();
        return;
    }
  };
}
