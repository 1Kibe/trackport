import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { PreviewSnap } from "./preview/controller";
import type { RefreshState } from "./refresh/logic";
import type { Job, ReviewItem, ReviewProgress, ReviewTotals, ServerEvent } from "./types";

export type JobsState = Record<string, Job>;

/** Intervalo mínimo entre dois desenhos da tela causados por eventos dos downloads. */
const EVENT_BATCH_MS = 100;

/** Aplica um evento do servidor ao estado. Funções puras: testadas em store.test.ts. */
export function reduce(state: JobsState, event: ServerEvent): JobsState {
  switch (event.type) {
    case "snapshot":
      return Object.fromEntries(event.data.jobs.map((j) => [j.id, j]));
    case "job": {
      const prev = state[event.data.id];
      // eventos de job sem faixas preservam as faixas que já conhecemos
      const tracks = event.data.tracks ?? prev?.tracks;
      return { ...state, [event.data.id]: { ...event.data, tracks } };
    }
    case "track": {
      const prev = state[event.data.job_id];
      if (!prev) return state;
      const tracks = (prev.tracks ?? []).slice();
      tracks[event.data.track.index] = event.data.track;
      return {
        ...state,
        [prev.id]: { ...prev, tracks, summary: event.data.summary, status: event.data.status },
      };
    }
    case "removed": {
      const next = { ...state };
      delete next[event.data.id];
      return next;
    }
  }
}

/** Aplica um lote de eventos, na ordem em que chegaram. */
export function reduceAll(state: JobsState, events: ServerEvent[]): JobsState {
  return events.reduce(reduce, state);
}

/**
 * Junta itens que chegam em sequência: o primeiro sai logo e os seguintes saem juntos, no máximo um
 * lote a cada `every` ms. Durante um download chegam dezenas de eventos por segundo; desenhar a
 * tela a cada um pesa na lista grande e no celular.
 */
export function batcher<T>(
  flush: (items: T[]) => void,
  every: number,
  now: () => number = () => performance.now(),
  later: (fn: () => void, ms: number) => void = (fn, ms) => void setTimeout(fn, ms),
): (item: T) => void {
  let items: T[] = [];
  let waiting = false;
  let last = -Infinity;
  const run = () => {
    waiting = false;
    last = now();
    const batch = items;
    items = [];
    flush(batch);
  };
  return (item) => {
    items.push(item);
    if (waiting) return;
    waiting = true;
    later(run, Math.max(0, last + every - now()));
  };
}

export function sortedJobs(state: JobsState): Job[] {
  return Object.values(state).sort((a, b) => b.created_at - a.created_at);
}

export type Connection = "connecting" | "open" | "lost";

/** Quem mais quer ouvir o mesmo fluxo: a lista de escolhas e trocas de áudio. */
export interface StreamHandlers {
  /** lista completa de /api/review (evento "review") */
  onReview?: (items: ReviewItem[], meta?: { totals: ReviewTotals; trimmed: number }) => void;
  /** estado da prévia do Ouvir (só chega a quem usa o TrackPort neste computador) */
  onPreview?: (snap: PreviewSnap) => void;
  /** progresso do Atualizar tudo (só chega a quem usa o TrackPort neste computador) */
  onRefresh?: (state: RefreshState) => void;
  /** progresso leve de uma escolha ou troca (evento "review_progress") */
  onReviewProgress?: (p: ReviewProgress) => void;
  /** a conexão abriu (a primeira vez e cada reconexão): quem guarda estado relê o que perdeu */
  onOpen?: () => void;
}

/** Estado dos jobs alimentado pelo fluxo SSE /api/events (reconecta sozinho). */
export function useJobs(handlers?: StreamHandlers): { jobs: JobsState; connection: Connection; apply: (e: ServerEvent) => void } {
  const [jobs, dispatchAll] = useReducer(reduceAll, {});
  const [connection, setConnection] = useState<Connection>("connecting");
  const extra = useRef(handlers);
  extra.current = handlers;
  const apply = useCallback((e: ServerEvent) => dispatchAll([e]), []);

  useEffect(() => {
    let closed = false;
    const dispatch = batcher<ServerEvent>((events) => {
      if (!closed) dispatchAll(events);
    }, EVENT_BATCH_MS);
    const source = new EventSource("/api/events");
    const parse = (e: Event) => {
      try {
        return JSON.parse((e as MessageEvent).data);
      } catch {
        return null; // evento malformado: ignora
      }
    };
    source.addEventListener("review", (e) => {
      const data = parse(e);
      if (data && Array.isArray(data.items)) {
        const t = data.totals;
        const ok = t && typeof t === "object" && ["queued", "downloading", "done", "cancelled", "error"].every((k) => Number.isFinite(t[k]));
        extra.current?.onReview?.(data.items, ok ? { totals: t, trimmed: Number.isFinite(data.trimmed) ? data.trimmed : 0 } : undefined);
      }
    });
    source.addEventListener("preview", (e) => {
      const data = parse(e);
      if (data && typeof data.id === "string") extra.current?.onPreview?.(data);
    });
    source.addEventListener("refresh", (e) => {
      const data = parse(e);
      if (data && typeof data.state === "string" && typeof data.seq === "number" && Array.isArray(data.playlists)) extra.current?.onRefresh?.(data);
    });
    source.addEventListener("review_progress", (e) => {
      const data = parse(e);
      if (data && typeof data.id === "string") extra.current?.onReviewProgress?.(data);
    });
    const listen = (type: ServerEvent["type"]) =>
      source.addEventListener(type, (e) => {
        dispatch({ type, data: JSON.parse((e as MessageEvent).data) } as ServerEvent);
      });
    (["snapshot", "job", "track", "removed"] as const).forEach(listen);
    source.onopen = () => {
      setConnection("open");
      extra.current?.onOpen?.();
    };
    source.onerror = () => setConnection("lost"); // o EventSource tenta reconectar sozinho
    return () => {
      closed = true;
      source.close();
    };
  }, []);

  return { jobs, connection, apply };
}
