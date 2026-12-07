import { createContext, useContext } from "react";
import type { ReviewItem, ReviewTotals } from "../types";
import type { BatchSong } from "./batch";

/** A música que a janela de troca vai tratar (só o que a lista da biblioteca ou a conferência sabem). */
export interface SwapTarget {
  id: string;
  title: string;
  artist: string;
}

/** Como a janela Conferir abre: já em uma música, avisando a tela de trás de cada "Está certa". */
export interface BatchOptions {
  startId?: string;
  /** a conferência trouxe o limite de músicas: pode haver mais */
  more?: boolean;
  onConfirmed?: (songId: string) => void;
  opener?: HTMLElement | null;
}

export interface ReviewCtx {
  items: ReviewItem[];
  /** totais do servidor (certos mesmo com concluídas fora da lista); null até o primeiro evento */
  totals: ReviewTotals | null;
  /** quantas concluídas saíram da lista por ela passar do limite */
  trimmed: number;
  loaded: boolean;
  /** pendências que esperam escolha (sem as trocas) */
  waiting: ReviewItem[];
  total: number;
  byPlaylist: Map<string, number>;
  /** o programa roda neste computador (deixa abrir pastas e trocar o áudio, que apaga o antigo) */
  local: boolean;
  /** trocar o áudio de uma música da biblioteca: só neste computador, e nunca no Android (a pasta Música não aceita os arquivos da troca) */
  canSwap: boolean;
  swapOf: (songId: string) => ReviewItem | undefined;
  /** abre a janela de escolha; `scope`: só estes ids (uma playlist, um download) */
  openReview: (scope?: string[], opener?: HTMLElement | null) => void;
  /** "Escolher o áudio" de uma não encontrada: `create` faz dela uma pendência (devolve o id), e a janela
   * de escolha abre só com ela. Falha com o erro da API, sem abrir nada. */
  chooseAudio: (create: () => Promise<{ id: string }>, opener?: HTMLElement | null) => Promise<void>;
  openSwap: (song: SwapTarget, opener?: HTMLElement | null) => void;
  /** abre a janela Conferir (trocar várias músicas) */
  openBatch: (songs: BatchSong[], options?: BatchOptions) => void;
  /** as trocas destes ids aparecem só em Downloads, sem aviso solto na tela */
  hideNotices: (ids: string[]) => void;
  hiddenNotices: ReadonlySet<string>;
  /** só neste computador */
  cancelQueued: () => Promise<number>;
  clearFinished: () => Promise<number>;
  retryItem: (id: string) => Promise<void>;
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
