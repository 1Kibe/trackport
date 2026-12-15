import type { RefObject } from "react";
import { discSwipe } from "../nowplaying/npLogic";
import { usePlayer } from "../player";
import { usePhone } from "./phone";
import { useDrag } from "./useDrag";
import { useSlideSwap } from "./useSlideSwap";

/**
 * Troca por gesto: quanto o CD espera, no máximo, escondido fora da tela, a capa da música nova antes de voltar,
 * em ms. Ele volta assim que ela está no disco (em geral bem antes); o disco usa o mesmo prazo para trocar a capa
 * seca, sem a volta de 360°, porque até ali ninguém o vê.
 */
export const COVER_HOLD_MS = 300;

/**
 * Celular: o CD (ou a capa, no modo economia) segue o dedo para o lado; ao soltar com decisão, sai, troca a
 * música fora da tela e volta do lado oposto já com a capa nova. `ready` é a capa nova ainda a caminho: o CD
 * espera, escondido, até ela chegar (no máximo `COVER_HOLD_MS`).
 */
export function useArtSwipe(host: RefObject<HTMLElement | null>, songId: string, ready: () => PromiseLike<unknown> | undefined) {
  const phone = usePhone();
  const { next, prev } = usePlayer();
  const { settle, swap, phase } = useSlideSwap(host, { out: 120, inFrom: 120, unit: "%", songId, hold: COVER_HOLD_MS, ready });
  useDrag(host, {
    enabled: phone,
    axes: "x",
    onStart: settle,
    onMove: (dx) => {
      if (host.current) host.current.style.transform = `translateX(${dx}px)`;
    },
    onEnd: (r) => {
      const el = host.current;
      if (!el) return;
      const act = discSwipe(r, el.clientWidth);
      if (act !== "next" && act !== "prev") {
        el.style.transform = "";
        return;
      }
      el.style.transform = ""; // com movimento reduzido a troca é no lugar; senão a saída parte daqui
      swap(act, act === "next" ? next : prev);
    },
  });
  return { phase };
}
