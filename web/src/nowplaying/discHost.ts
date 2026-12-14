// O lado do worker do CD: recebe o OffscreenCanvas e as mensagens da página e roda o desenho e o laço
// (discLoop.ts) fora da thread principal, no worker de desenho junto com a seda (draw/host.ts). A página
// mede o canvas e repassa o ponteiro; a capa o worker baixa e decodifica sozinho.
import type { RenderMode } from "../renderBackend";
import type { DiscLoop } from "./discLoop";
import type { Cadence } from "./discPace";
import { pushedSize, type SizeSource } from "./discSize";

/** Da página para o worker. */
export type ToWorker =
  | { type: "init"; canvas: OffscreenCanvas; modes: RenderMode[]; reducedMotion: boolean; size: [number, number] }
  | { type: "size"; size: [number, number] }
  | { type: "pointer"; x: number; y: number }
  | { type: "leave" }
  | { type: "click"; x: number; y: number }
  | { type: "cover"; id: number; url: string | null; colors: [string, string]; instantMs?: number }
  | { type: "playing"; value: boolean }
  | { type: "progress"; value: number }
  | { type: "flip" }
  | { type: "dispose" };

/** Do worker para a página. */
export type FromWorker =
  | { type: "ready"; mode: RenderMode }
  | { type: "error"; message: string }
  | { type: "disposed" }
  /** A GPU se perdeu: o canvas ficou em branco, e a página cria outro CD. */
  | { type: "lost" }
  /** A capa `id` (e as de antes) já está no disco: a página pode trazer o CD de volta. */
  | { type: "cover-shown"; id: number };

/** A porta do CD no worker (uma MessagePort). */
export interface DiscPort {
  postMessage(msg: FromWorker): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  close(): void;
}

export type CreateDisc = (mode: RenderMode, canvas: OffscreenCanvas, opts: { reducedMotion: boolean; size: SizeSource; cadence?: Cadence }) => Promise<DiscLoop>;

// o mesmo par de desenhos da thread principal, cada um no seu módulo (o WebGL2 não puxa o vgpu)
const createDisc: CreateDisc = async (mode, canvas, opts) =>
  mode === "webgl" ? (await import("./holoDiscGL")).createHoloDiscGL(canvas, opts) : (await import("./holoDisc")).createHoloDisc(canvas, opts);

export function serveDisc(port: DiscPort, create: CreateDisc = createDisc, cadence?: Cadence): void {
  let disc: DiscLoop | null = null;
  let size: ReturnType<typeof pushedSize> | null = null;
  let closed = false;

  const start = async (msg: Extract<ToWorker, { type: "init" }>) => {
    size = pushedSize(msg.size);
    let error: unknown = new Error("sem GPU");
    for (const mode of msg.modes) {
      if (mode === "css") continue;
      try {
        const made = await create(mode, msg.canvas, { reducedMotion: msg.reducedMotion, size, cadence });
        if (closed) return made.dispose(); // a página desistiu no meio
        disc = made;
        port.postMessage({ type: "ready", mode });
        // a GPU se perdeu: o laço parou e o canvas ficou em branco; a página cria outro CD
        void made.lost?.then(() => {
          if (!closed && disc === made) port.postMessage({ type: "lost" });
        });
        return;
      } catch (err) {
        error = err;
      }
    }
    port.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) });
  };

  port.onmessage = (e) => {
    const msg = e.data;
    switch (msg.type) {
      case "init":
        void start(msg);
        return;
      case "size":
        size?.set(msg.size);
        return;
      case "pointer":
        disc?.pointer(msg.x, msg.y);
        return;
      case "leave":
        disc?.leave();
        return;
      case "click":
        disc?.click(msg.x, msg.y);
        return;
      case "cover": {
        const done = disc?.setCover(msg.url, msg.colors, { instantMs: msg.instantMs });
        void Promise.resolve(done).then(() => {
          if (!closed) port.postMessage({ type: "cover-shown", id: msg.id });
        });
        return;
      }
      case "playing":
        disc?.setPlaying(msg.value);
        return;
      case "progress":
        disc?.setProgress(msg.value);
        return;
      case "flip":
        disc?.flip();
        return;
      case "dispose":
        // solta o contexto da GPU antes de fechar: o WebView limita quantos contextos ficam vivos
        closed = true;
        disc?.dispose();
        disc = null;
        port.postMessage({ type: "disposed" });
        port.close();
        return;
    }
  };
}
