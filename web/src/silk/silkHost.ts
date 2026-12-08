// O lado do worker da seda: recebe o OffscreenCanvas e desenha as cenas que a página manda. A página
// continua dona do laço (painéis, capa, ritmo, grave da música; SilkBackground.tsx): aqui só se desenha.
// No mesmo worker do CD (draw/host.ts), com o mesmo compasso: com o CD girando, a seda desenha no quadro
// de passo dele, e o sistema compõe um quadro só para os dois. Com o CD parado (ou fora da tela), desenha
// na hora em que a cena chega, para o vidro não ficar atrás dos painéis.
import { cancelFrame, type Cadence, createCadence, nextFrame } from "../nowplaying/discPace";
import type { Renderer, Scene } from "./sceneTypes";
import { createWebGLRenderer } from "./webgl";

/** Da página para o worker. */
export type ToSilk =
  | { type: "init"; canvas: OffscreenCanvas; scale: number }
  | { type: "size"; size: [number, number] }
  | { type: "cover"; image: ImageBitmap | null }
  | { type: "draw"; scene: Scene }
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

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function serveSilk(port: SilkPort, create: CreateSilk = createWebGLRenderer, cadence: Cadence = createCadence()): void {
  let renderer: Renderer | null = null;
  let pending: Scene | null = null;
  let raf = 0;
  let flushRaf = 0;
  let flushWaiting = 0;
  let flushLeft = 0;
  let failed = false;

  const fail = (err: unknown) => {
    failed = true;
    pending = null;
    cancelFrame(raf);
    raf = 0;
    port.postMessage({ type: "error", message: message(err) });
  };
  const paint = () => {
    const scene = pending;
    pending = null;
    if (!scene || !renderer || failed) return;
    try {
      renderer.draw(scene);
    } catch (err) {
      fail(err);
    }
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
        if (renderer) port.postMessage({ type: "ready" });
        else fail(new Error("sem WebGL2 para a seda"));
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
