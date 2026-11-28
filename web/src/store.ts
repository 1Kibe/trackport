import { useEffect, useReducer, useState } from "react";
import type { Job, ServerEvent } from "./types";

export type JobsState = Record<string, Job>;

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

export function sortedJobs(state: JobsState): Job[] {
  return Object.values(state).sort((a, b) => b.created_at - a.created_at);
}

export type Connection = "connecting" | "open" | "lost";

/** Estado dos jobs alimentado pelo fluxo SSE /api/events (reconecta sozinho). */
export function useJobs(): { jobs: JobsState; connection: Connection; apply: (e: ServerEvent) => void } {
  const [jobs, dispatch] = useReducer(reduce, {});
  const [connection, setConnection] = useState<Connection>("connecting");

  useEffect(() => {
    const source = new EventSource("/api/events");
    const listen = (type: ServerEvent["type"]) =>
      source.addEventListener(type, (e) => {
        dispatch({ type, data: JSON.parse((e as MessageEvent).data) } as ServerEvent);
      });
    (["snapshot", "job", "track", "removed"] as const).forEach(listen);
    source.onopen = () => setConnection("open");
    source.onerror = () => setConnection("lost"); // o EventSource tenta reconectar sozinho
    return () => source.close();
  }, []);

  return { jobs, connection, apply: dispatch };
}
