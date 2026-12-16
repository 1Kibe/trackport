// O lado da página do worker de desenho (host.ts): um worker só para a seda e o CD, criado quando o
// primeiro se liga e encerrado quando o último se solta. Cada um recebe uma porta própria.
import type { Stage } from "../look/look";
import type { DrawKind, ToDrawWorker } from "./host";

export interface DrawLink {
  port: MessagePort;
  /** Solta a porta; sem mais ninguém ligado, o worker é encerrado. */
  release(): void;
}

export type Connect = (kind: DrawKind, onCrash: (err: Error) => void) => DrawLink;

const spawn = () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "desenho" });

/**
 * Uma fábrica de ligações a um worker compartilhado (a da página usa o worker de verdade; os testes, um falso).
 * `canSpawn`: o navegador tem worker com OffscreenCanvas (o preparo do player pode criar o worker).
 */
export function createDrawClient(make: () => Worker = spawn, canSpawn: () => boolean = canTransfer) {
  let worker: Worker | null = null;
  const crashes = new Set<(err: Error) => void>();
  const live = new Set<DrawKind>();
  const watchers = new Set<() => void>();
  // o último player pedido: vai para o worker assim que ele existir (e de novo se ele for refeito)
  let wanted: ToDrawWorker | null = null;
  // um player já passou por este worker (ou foi preparado nele): ele fica vivo quando o Tocando agora fecha, com o
  // código do three.js carregado e as peças prontas, e a próxima abertura não começa do zero
  let keep = false;

  const ensure = (): Worker => {
    if (worker) return worker;
    const w = make();
    worker = w;
    // o arquivo não carregou ou o worker quebrou: todos voltam para a thread principal
    w.onerror = (e) => {
      e.preventDefault();
      keep = false;
      const err = new Error(e.message || "erro no worker de desenho");
      for (const cb of [...crashes]) cb(err);
    };
    if (wanted) w.postMessage(wanted);
    return w;
  };

  const connect: Connect = (kind, onCrash) => {
    const w = ensure();
    if (kind === "disc") keep = true;
    const { port1, port2 } = new MessageChannel();
    crashes.add(onCrash);
    w.postMessage({ type: "connect", kind, port: port2 } satisfies ToDrawWorker, [port2]);
    let released = false;
    return {
      port: port1,
      release() {
        if (released) return;
        released = true;
        crashes.delete(onCrash);
        port1.close();
        if (crashes.size === 0 && worker === w && !keep) {
          w.terminate();
          worker = null;
          live.clear();
          for (const cb of [...watchers]) cb();
        }
      },
    };
  };

  return {
    connect,
    /**
     * Pede ao worker que adiante as peças deste player (na CPU, sem placa). O player desenha sempre no worker
     * (nowplaying/disc.ts, `mountDisc`): sem worker ainda, este pedido o cria, e ele fica vivo para a abertura.
     */
    prepare(stage: Stage) {
      wanted = { type: "prepare", stage };
      if (worker) worker.postMessage(wanted);
      else if (canSpawn()) {
        keep = true;
        ensure();
      }
    },
    /** Marca que a seda (ou o CD) está desenhando no worker: o CD só vai para lá junto com a seda. */
    setLive(kind: DrawKind, on: boolean) {
      if (live.has(kind) === on) return;
      if (on) live.add(kind);
      else live.delete(kind);
      for (const cb of [...watchers]) cb();
    },
    isLive: (kind: DrawKind) => live.has(kind),
    /** Avisa quando a seda ou o CD entra no worker ou sai dele (a seda troca de canvas com o CD aberto). */
    watch(cb: () => void): () => void {
      watchers.add(cb);
      return () => watchers.delete(cb);
    },
  };
}

export const drawClient = createDrawClient();

/** O navegador deixa desenhar num worker (OffscreenCanvas) e `?draw=main` não pediu a thread principal. */
export function canTransfer(search: string = typeof location === "undefined" ? "" : location.search): boolean {
  return (
    typeof Worker === "function" &&
    typeof HTMLCanvasElement !== "undefined" &&
    typeof HTMLCanvasElement.prototype.transferControlToOffscreen === "function" &&
    new URLSearchParams(search).get("draw") !== "main"
  );
}

/**
 * O canvas pode ir para o worker: o navegador tem OffscreenCanvas, o canvas está na janela principal (o
 * mini player abre o CD noutra janela, e lá ele fica na thread principal) e `?draw=main` não pediu a
 * thread principal (para comparar as duas).
 */
export function workerSupported(canvas: HTMLCanvasElement, search: string = typeof location === "undefined" ? "" : location.search): boolean {
  return (
    typeof Worker === "function" &&
    typeof canvas.transferControlToOffscreen === "function" &&
    typeof document !== "undefined" &&
    canvas.ownerDocument === document &&
    new URLSearchParams(search).get("draw") !== "main"
  );
}
