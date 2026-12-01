import { createContext, useContext } from "react";
import type { ReviewItem } from "../types";

/** A música que a janela de troca vai tratar (só o que a lista da biblioteca ou a conferência sabem). */
export interface SwapTarget {
  id: string;
  title: string;
  artist: string;
}

export interface ReviewCtx {
  items: ReviewItem[];
  loaded: boolean;
  /** pendências que esperam escolha (sem as trocas) */
  waiting: ReviewItem[];
  total: number;
  byPlaylist: Map<string, number>;
  /** o programa roda neste computador (deixa abrir pastas e trocar o áudio, que apaga o antigo) */
  local: boolean;
  swapOf: (songId: string) => ReviewItem | undefined;
  /** abre a janela de escolha; `scope`: só estes ids (uma playlist, um download) */
  openReview: (scope?: string[], opener?: HTMLElement | null) => void;
  openSwap: (song: SwapTarget, opener?: HTMLElement | null) => void;
  openDetails: (songId: string, opener?: HTMLElement | null) => void;
  closeDialog: () => void;
  reload: () => Promise<void>;
  /** solta o arquivo no player e pede a troca; falha com o erro da API */
  startSwap: (songId: string, videoId: string) => Promise<void>;
  /** tira o resultado de uma troca do servidor (a pessoa já viu) */
  clearSwap: (songId: string) => Promise<void>;
  /** a janela de troca desta música está aberta */
  swapDialogFor: string | null;
}

export const ReviewContext = createContext<ReviewCtx | null>(null);

export function useReview(): ReviewCtx {
  const c = useContext(ReviewContext);
  if (!c) throw new Error("useReview fora do ReviewProvider");
  return c;
}
