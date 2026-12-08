// A seda desenhada no worker de desenho (draw/host.ts, silkHost.ts), vista pela página como um Renderer
// comum: o laço de SilkBackground.tsx continua igual e cada `draw` vira uma mensagem com a cena.
import { type Connect, drawClient } from "../draw/client";
import type { Renderer, Scene } from "./sceneTypes";
import type { FromSilk, Pace, ToSilk } from "./silkHost";

/** A seda no worker: além de desenhar a cena, pode deixar o worker marcar o compasso dela. */
export interface RemoteRenderer extends Renderer {
  /** O worker desenha esta cena a cada `pace.period` ms, com o tempo andando, até outra cena ou `hold`. */
  pace(scene: Scene, pace: Pace): void;
  /** O worker para de marcar o compasso (a seda volta para a página ou a página parou). */
  hold(): void;
}

/** Quanto esperar o worker dizer que o desenho está pronto antes de tentar na thread principal. */
const READY_MS = 8000;

/**
 * Transfere o canvas para o worker e espera o desenho ficar pronto. O canvas não serve mais na página:
 * se isto falhar, quem chama precisa de um canvas novo. `onError` avisa uma falha depois de pronto
 * (o desenho quebrou ou o worker caiu).
 */
export async function createRemoteRenderer(canvas: HTMLCanvasElement, scale: number, onError: () => void, link: Connect = drawClient.connect): Promise<RemoteRenderer> {
  let crashed: (err: Error) => void = () => {};
  const conn = link("silk", (err) => crashed(err));
  const port = conn.port;
  const send = (msg: ToSilk, transfer: Transferable[] = []) => port.postMessage(msg, transfer);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("o worker da seda não respondeu")), READY_MS);
      const fail = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };
      port.onmessage = (e: MessageEvent<FromSilk>) => {
        if (e.data.type === "ready") {
          clearTimeout(timer);
          resolve();
        } else if (e.data.type === "error") fail(new Error(e.data.message));
      };
      crashed = fail;
      const offscreen = canvas.transferControlToOffscreen();
      send({ type: "init", canvas: offscreen, scale }, [offscreen]);
    });
  } catch (err) {
    conn.release();
    throw err;
  }

  let disposed = false;
  let failed = false;
  const fail = () => {
    if (failed || disposed) return;
    failed = true;
    drawClient.setLive("silk", false);
    onError();
  };
  crashed = fail;
  const flushes: (() => void)[] = [];
  port.onmessage = (e: MessageEvent<FromSilk>) => {
    if (e.data.type === "error") fail();
    else if (e.data.type === "flushed") flushes.shift()?.();
  };

  // A capa vira ImageBitmap antes de ir (o canvas da página não passa para o worker). Enquanto ela não
  // vai, o que vem depois espera na fila: as cenas da troca de capa só chegam depois da capa nova.
  let queue: Promise<void> | null = null;
  const post = (msg: ToSilk) => {
    if (!queue) return send(msg);
    const copy = structuredClone(msg); // a cena é reaproveitada pela página a cada quadro
    const mine = queue.then(() => send(copy));
    queue = mine;
    void mine.then(() => {
      if (queue === mine) queue = null;
    });
  };

  drawClient.setLive("silk", true);
  return {
    setCover(image) {
      const ready = image ? (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap ? Promise.resolve(image) : createImageBitmap(image)) : Promise.resolve(null);
      const mine = (queue ?? Promise.resolve())
        .then(() => ready)
        .then(
          (bitmap) => send({ type: "cover", image: bitmap }, bitmap ? [bitmap] : []),
          () => send({ type: "cover", image: null }),
        );
      queue = mine;
      void mine.then(() => {
        if (queue === mine) queue = null;
      });
    },
    draw(scene: Scene) {
      post({ type: "draw", scene });
    },
    pace(scene: Scene, pace: Pace) {
      post({ type: "draw", scene, pace });
    },
    hold() {
      post({ type: "hold" });
    },
    resize(width, height) {
      post({ type: "size", size: [width, height] });
    },
    flush() {
      return new Promise<void>((resolve) => {
        flushes.push(resolve);
        post({ type: "flush" });
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      drawClient.setLive("silk", false);
      for (const resolve of flushes.splice(0)) resolve();
      // o worker solta o desenho e responde; sem resposta, solta a porta mesmo assim
      const stop = setTimeout(() => conn.release(), 1000);
      port.onmessage = (e: MessageEvent<FromSilk>) => {
        if (e.data.type !== "disposed") return;
        clearTimeout(stop);
        conn.release();
      };
      post({ type: "dispose" });
    },
  };
}
