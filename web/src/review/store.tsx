// Estado da escolha e da troca de áudio: a lista de /api/review (pendências e trocas), carregada ao
// abrir o app, atualizada pelos eventos "review" e "review_progress" e relida quando o SSE
// reconecta. Também guarda qual janela está aberta (escolher, trocar ou detalhes) e liga o player
// à troca: a música em troca para e fica bloqueada até o servidor terminar.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useLibrary } from "../library";
import { usePlayer } from "../player";
import type { ReviewItem, ReviewProgress } from "../types";
import { AudioChoice } from "../components/AudioChoice";
import { ReviewContext, type ReviewCtx, type SwapTarget } from "./context";
import { SwapNotices } from "../components/SwapNotices";
import { SongDetailsDialog } from "../components/SongDetailsDialog";
import { applyProgress, countWaiting, countsByPlaylist, isSwap, mergeReviewList, waitingItems } from "./logic";

type Dialog =
  | { kind: "queue"; scope?: string[]; opener: HTMLElement | null }
  | { kind: "swap"; song: SwapTarget; opener: HTMLElement | null }
  | { kind: "details"; songId: string; opener: HTMLElement | null };

export interface ReviewData {
  items: ReviewItem[];
  loaded: boolean;
  reload: () => Promise<void>;
  setList: (items: ReviewItem[]) => void;
  progress: (p: ReviewProgress) => void;
}

/** A lista do servidor, para o App ligar ao fluxo SSE (useJobs) antes de montar o provider. */
export function useReviewData(): ReviewData {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const setList = useCallback((next: ReviewItem[]) => {
    setItems((prev) => mergeReviewList(prev, next));
    setLoaded(true); // a lista também chega pelo SSE, mesmo que a primeira leitura falhe
  }, []);
  const progress = useCallback((p: ReviewProgress) => setItems((prev) => applyProgress(prev, p)), []);
  const reload = useCallback(async () => {
    try {
      const res = await api.review();
      if (!alive.current) return;
      setList(res.items ?? []);
      setLoaded(true);
    } catch {
      /* sem a lista: o aviso some até a próxima conexão; nada quebra */
    }
  }, [setList]);

  useEffect(() => {
    void reload(); // ao abrir o app
  }, [reload]);

  return useMemo(() => ({ items, loaded, reload, setList, progress }), [items, loaded, reload, setList, progress]);
}

const activeElement = () => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);

export function ReviewProvider({ data, local, children }: { data: ReviewData; local: boolean; children: ReactNode }) {
  const { items, loaded, reload } = data;
  const player = usePlayer();
  const lib = useLibrary();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const requesting = useRef(new Set<string>()); // trocas pedidas que ainda não apareceram na lista
  const [tick, setTick] = useState(0); // refaz a conferência do bloqueio quando um pedido termina

  const waiting = useMemo(() => waitingItems(items), [items]);
  const total = useMemo(() => countWaiting(items), [items]);
  const byPlaylist = useMemo(() => countsByPlaylist(items), [items]);
  const swapOf = useCallback((id: string) => items.find((i) => isSwap(i) && i.id === id), [items]);

  // O player só toca de novo a música quando o servidor termina a troca (ou desiste dela).
  const { blocked, prepareSwap, finishSwap } = player;
  const { reload: reloadLibrary } = lib;
  useEffect(() => {
    if (!loaded) return;
    for (const it of items) {
      if (isSwap(it) && (it.state === "queued" || it.state === "downloading") && !blocked.has(it.id)) {
        void prepareSwap(it.id); // troca iniciada em outra aba ou antes de recarregar a página
      }
    }
    for (const id of blocked) {
      if (requesting.current.has(id)) continue;
      const it = items.find((i) => isSwap(i) && i.id === id);
      if (!it || it.state === "done") {
        // sem registro: outra aba pode ter dispensado o resultado, e o arquivo pode já ser o novo
        finishSwap(id, true);
        void reloadLibrary();
      } else if (it.state === "error") {
        finishSwap(id, false);
      }
    }
  }, [items, loaded, blocked, tick, prepareSwap, finishSwap, reloadLibrary]);

  const openReview = useCallback(
    (scope?: string[], opener?: HTMLElement | null) => setDialog({ kind: "queue", scope, opener: opener ?? activeElement() }),
    [],
  );
  const openSwap = useCallback(
    (song: SwapTarget, opener?: HTMLElement | null) => setDialog({ kind: "swap", song, opener: opener ?? activeElement() }),
    [],
  );
  const openDetails = useCallback(
    (songId: string, opener?: HTMLElement | null) => setDialog({ kind: "details", songId, opener: opener ?? activeElement() }),
    [],
  );
  const closeDialog = useCallback(() => setDialog(null), []);

  const startSwap = useCallback(
    async (songId: string, videoId: string) => {
      requesting.current.add(songId);
      try {
        await prepareSwap(songId);
        await api.swapChoose(songId, videoId);
      } catch (e) {
        requesting.current.delete(songId);
        finishSwap(songId, false);
        throw e;
      }
      await reload(); // a troca entra na lista; só então o bloqueio passa a seguir o servidor
      requesting.current.delete(songId);
      setTick((t) => t + 1);
    },
    [prepareSwap, finishSwap, reload],
  );

  const clearSwap = useCallback(
    async (songId: string) => {
      try {
        await api.reviewDiscard(songId);
      } catch {
        /* já tinha saído da lista ou está em andamento: sem problema */
      }
      void reload();
    },
    [reload],
  );

  const swapDialogFor = dialog?.kind === "swap" ? dialog.song.id : null;
  const value = useMemo<ReviewCtx>(
    () => ({ items, loaded, waiting, total, byPlaylist, local, swapOf, openReview, openSwap, openDetails, closeDialog, reload, startSwap, clearSwap, swapDialogFor }),
    [items, loaded, waiting, total, byPlaylist, local, swapOf, openReview, openSwap, openDetails, closeDialog, reload, startSwap, clearSwap, swapDialogFor],
  );

  return (
    <ReviewContext.Provider value={value}>
      {children}
      <SwapNotices />
      {dialog?.kind === "queue" && <AudioChoice key="queue" mode="queue" scope={dialog.scope} opener={dialog.opener} onClose={closeDialog} />}
      {dialog?.kind === "swap" && <AudioChoice key={`swap-${dialog.song.id}`} mode="swap" song={dialog.song} opener={dialog.opener} onClose={closeDialog} />}
      {dialog?.kind === "details" && (
        <SongDetailsDialog
          key={dialog.songId}
          songId={dialog.songId}
          opener={dialog.opener}
          onClose={closeDialog}
          onSwap={local ? (song) => setDialog({ kind: "swap", song, opener: dialog.opener }) : undefined}
        />
      )}
    </ReviewContext.Provider>
  );
}
