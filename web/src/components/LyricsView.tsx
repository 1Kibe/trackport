import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { usePlayer, usePlayerTime } from "../player";
import type { Lyrics } from "../types";
import { Icon } from "./Icon";

type State = { status: "loading" } | { status: "none"; message: string } | { status: "ok"; lyrics: Lyrics };

const cache = new Map<string, State>(); // letras já buscadas nesta sessão

/**
 * Letra da música atual. Sincronizada (LRC): a linha da vez fica em destaque e a lista rola junto;
 * clicar numa linha pula para ela. A primeira busca usa o LRCLIB; depois a letra fica salva ao
 * lado do MP3 e funciona sem internet.
 */
export function LyricsView({ compact = false }: { compact?: boolean }) {
  const p = usePlayer();
  const { time } = usePlayerTime();
  const id = p.current?.id ?? "";
  const [state, setState] = useState<State>(() => cache.get(id) ?? { status: "loading" });
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!id) return;
    const hit = cache.get(id);
    if (hit) return setState(hit);
    let alive = true;
    setState({ status: "loading" });
    api
      .lyrics(id)
      .then((lyrics) => {
        const s: State = { status: "ok", lyrics };
        cache.set(id, s);
        if (alive) setState(s);
      })
      .catch((e) => {
        const notFound = e instanceof ApiError && e.status === 404;
        const s: State = { status: "none", message: notFound ? "Letra não encontrada." : "Sem conexão com o serviço de letras." };
        if (notFound) cache.set(id, s); // erro de rede tenta de novo na próxima vez
        if (alive) setState(s);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const lines = state.status === "ok" ? state.lyrics.lines : [];
  const synced = state.status === "ok" && state.lyrics.synced;
  const active = useMemo(() => {
    if (!synced) return -1;
    let at = -1;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].time;
      if (t !== null && t <= time + 0.25) at = i;
      else if (t !== null && t > time + 0.25) break;
    }
    return at;
  }, [synced, lines, time]);

  // a linha da vez fica perto do meio da lista
  useEffect(() => {
    const ol = list.current;
    const li = active >= 0 ? (ol?.children[active] as HTMLElement | undefined) : undefined;
    if (!ol || !li) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ol.scrollTo({ top: li.offsetTop - ol.clientHeight / 2 + li.clientHeight / 2, behavior: reduce ? "auto" : "smooth" });
  }, [active]);

  if (state.status === "loading") {
    return (
      <p className="lyrics-empty small muted">
        <Icon name="loader" size={14} className="spin" /> Buscando a letra…
      </p>
    );
  }
  if (state.status === "none") return <p className="lyrics-empty small muted">{state.message}</p>;
  if (state.lyrics.instrumental) return <p className="lyrics-empty small muted">Instrumental.</p>;

  return (
    <ol ref={list} className={`lyrics ${compact ? "is-compact" : ""} ${synced ? "is-synced" : ""}`} aria-label="Letra">
      {lines.map((l, i) => (
        <li key={`${i}-${l.time}`} className={i === active ? "is-active" : i < active ? "is-past" : ""}>
          {synced && l.time !== null ? (
            <button type="button" className="lyrics-line" onClick={() => p.seek(l.time as number)}>
              {l.text || "♪"}
            </button>
          ) : (
            <span className="lyrics-line">{l.text || " "}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
