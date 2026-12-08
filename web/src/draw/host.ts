// O worker de desenho: a seda e o CD do Tocando agora desenham fora da thread principal, no mesmo
// worker e no mesmo compasso de quadros. Cada um chega por uma porta própria (MessageChannel), com o
// mesmo protocolo de quando tinha um worker só seu (silk/silkHost.ts, nowplaying/discHost.ts).
// Medido no celular: o CD sozinho num worker gastava MAIS (148% contra 143% de um núcleo), porque a
// seda seguia na página e os quadros dos dois chegavam fora de fase; com a seda fora da composição,
// o worker ganhava (128% contra 140%).
import { type DiscPort, serveDisc } from "../nowplaying/discHost";
import { createCadence } from "../nowplaying/discPace";
import { type SilkPort, serveSilk } from "../silk/silkHost";

export type DrawKind = "silk" | "disc";

/** Da página para o escopo do worker: uma porta nova para a seda ou para o CD. */
export type ToDrawWorker = { type: "connect"; kind: DrawKind; port: MessagePort };

export interface DrawScope {
  onmessage: ((e: MessageEvent<ToDrawWorker>) => void) | null;
}

export interface DrawServers {
  silk: typeof serveSilk;
  disc: typeof serveDisc;
}

export function serveDraw(scope: DrawScope, servers: DrawServers = { silk: serveSilk, disc: serveDisc }): void {
  // um compasso para todos: a seda desenha no quadro de passo do CD
  const cadence = createCadence();
  scope.onmessage = (e) => {
    const msg = e.data;
    if (msg.type !== "connect") return;
    if (msg.kind === "silk") servers.silk(msg.port as unknown as SilkPort, undefined, cadence);
    else servers.disc(msg.port as unknown as DiscPort, undefined, cadence);
  };
}
