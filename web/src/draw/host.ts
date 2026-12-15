// O worker de desenho: a seda e o CD do Tocando agora desenham fora da thread principal, no mesmo
// worker e no mesmo compasso de quadros. Cada um chega por uma porta própria (MessageChannel), com o
// mesmo protocolo de quando tinha um worker só seu (silk/silkHost.ts, nowplaying/discHost.ts).
// Medido no celular: o CD sozinho num worker gastava MAIS (148% contra 143% de um núcleo), porque a
// seda seguia na página e os quadros dos dois chegavam fora de fase; com a seda fora da composição,
// o worker ganhava (128% contra 140%).
import { type DiscPort, serveDisc } from "../nowplaying/discHost";
import { createCadence } from "../nowplaying/discPace";
import type { Stage } from "../look/look";
import { yieldTask } from "../players/gl";
import { preparePlayer } from "../players/load";
import { type SilkPort, serveSilk } from "../silk/silkHost";

export type DrawKind = "silk" | "disc";

/**
 * Da página para o escopo do worker: uma porta nova para a seda ou para o CD, ou o player escolhido, para
 * adiantar as peças dele com o app parado (players/load.ts, `preparePlayer`).
 */
export type ToDrawWorker = { type: "connect"; kind: DrawKind; port: MessagePort } | { type: "prepare"; stage: Stage };

export interface DrawScope {
  onmessage: ((e: MessageEvent<ToDrawWorker>) => void) | null;
}

export interface DrawServers {
  silk: typeof serveSilk;
  disc: typeof serveDisc;
  prepare: (stage: Stage) => Promise<void>;
}

const prepareInTurns = (stage: Stage) => preparePlayer(stage, yieldTask);

export function serveDraw(scope: DrawScope, servers: DrawServers = { silk: serveSilk, disc: serveDisc, prepare: prepareInTurns }): void {
  // um compasso para todos: a seda desenha no quadro de passo do CD
  const cadence = createCadence();
  // um preparo por vez e uma vez por desenho; se falhar, a abertura monta tudo, como antes
  const prepared = new Set<string>();
  let preparing = Promise.resolve();
  scope.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === "prepare") {
      const key = JSON.stringify(msg.stage);
      if (prepared.has(key)) return;
      prepared.add(key);
      preparing = preparing.then(() => servers.prepare(msg.stage)).catch(() => {});
      return;
    }
    if (msg.kind === "silk") servers.silk(msg.port as unknown as SilkPort, undefined, cadence);
    else servers.disc(msg.port as unknown as DiscPort, undefined, cadence);
  };
}
