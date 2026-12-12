import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api } from "../api";
import { getLyrics, type LyricsState, setLyrics, sourceLabel, subscribeLyrics, switchError, switchLabel } from "../lyricsStore";
import { usePlayer, usePlayerTime } from "../player";
import type { Lyrics, LyricsSource } from "../types";
import { Icon } from "./Icon";

export type { LyricsState };

/** Letra de uma música (busca uma vez por sessão; 404 fica guardado, erro de rede tenta de novo, também
 * sozinho quando a internet volta). Quando a letra troca de fonte, todos os usos da mesma música recebem a
 * nova. */
export function useLyrics(id: string): LyricsState {
  const [state, setState] = useState<LyricsState>(() => getLyrics(id) ?? { status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const waiting = state.status === "none" && state.retry === true;
  useEffect(() => {
    if (!waiting) return;
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [waiting]);
  useEffect(() => {
    if (!id) return;
    const stop = subscribeLyrics(id, setState);
    const hit = getLyrics(id);
    if (hit) {
      setState(hit);
      return stop;
    }
    let alive = true;
    setState({ status: "loading" });
    api
      .lyrics(id)
      .then((lyrics) => setLyrics(id, { status: "ok", lyrics }))
      .catch((e) => {
        const notFound = e instanceof ApiError && e.status === 404;
        const s: LyricsState = notFound
          ? { status: "none", message: "Letra não encontrada." }
          : { status: "none", message: "Sem conexão com o serviço de letras.", retry: true };
        if (notFound) setLyrics(id, s);
        else if (alive) setState(s);
      });
    return () => {
      alive = false;
      stop();
    };
  }, [id, attempt]);
  return state;
}

/**
 * De onde veio a letra e "Buscar na outra fonte". A troca regrava o .lrc; um .lrc de origem desconhecida
 * (antigo ou feito à mão) só é trocado depois de confirmar, porque não daria para voltar a ele.
 */
function LyricsSourceLine({ id, lyrics }: { id: string; lyrics: Lyrics }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState<LyricsSource | null>(null); // a fonte que acabou de dizer "não tenho"
  const current = useRef(id);
  current.current = id;
  useEffect(() => {
    setBusy(false);
    setConfirm(false);
    setError(null);
    setGone(null);
  }, [id]);
  const other = lyrics.other && lyrics.other !== gone ? lyrics.other : null;

  const run = (source: LyricsSource, replace = false) => {
    setConfirm(false);
    setBusy(true);
    setError(null);
    api
      .switchLyrics(id, source, replace)
      .then((next) => setLyrics(id, { status: "ok", lyrics: next }))
      .catch((e) => {
        if (current.current !== id) return;
        const status = e instanceof ApiError ? e.status : 0;
        if (status === 409) return setConfirm(true); // o servidor achou um .lrc sem a fonte gravada
        if (status === 404) setGone(source);
        setError(switchError(source, status));
      })
      .finally(() => {
        if (current.current === id) setBusy(false);
      });
  };

  return (
    <p className="lyrics-source small muted" aria-live="polite">
      {sourceLabel(lyrics.origin)}
      {busy ? (
        " · Buscando…"
      ) : confirm && other ? (
        <>
          {" · A letra salva será substituída. "}
          <button type="button" className="link-btn" onClick={() => run(other, true)}>
            Substituir
          </button>{" "}
          <button type="button" className="link-btn" onClick={() => setConfirm(false)}>
            Cancelar
          </button>
        </>
      ) : other ? (
        <>
          {" · "}
          <button type="button" className="link-btn" onClick={() => (lyrics.origin === null ? setConfirm(true) : run(other))}>
            {switchLabel(other)}
          </button>
        </>
      ) : null}
      {error && <span className="lyrics-source-error"> {error}</span>}
    </p>
  );
}

/** Índice da linha que está tocando (letra sincronizada), ou -1. */
export function activeLine(lines: Lyrics["lines"], time: number): number {
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].time;
    if (t === null) continue;
    if (t <= time + 0.25) at = i;
    else break;
  }
  return at;
}

/**
 * Letra da música atual. Sincronizada (LRC): a linha da vez fica em destaque e a lista rola junto;
 * clicar numa linha pula para ela. A primeira busca usa o YouTube Music (pelo id do vídeo) e, sem letra com
 * tempo lá, a LRCLIB; depois a letra fica salva ao lado do MP3 e funciona sem internet. O servidor também
 * busca sozinho, em segundo plano, a letra das músicas baixadas (lyrics_saver.py).
 */
export function LyricsView({ compact = false }: { compact?: boolean }) {
  const p = usePlayer();
  const { time } = usePlayerTime();
  const id = p.current?.id ?? "";
  const state = useLyrics(id);
  const list = useRef<HTMLOListElement>(null);

  const lines = state.status === "ok" ? state.lyrics.lines : [];
  const synced = state.status === "ok" && state.lyrics.synced;
  const active = useMemo(() => (synced ? activeLine(lines, time) : -1), [synced, lines, time]);

  // a linha da vez fica perto do meio da lista
  useEffect(() => {
    const ol = list.current;
    const li = active >= 0 ? (ol?.children[active] as HTMLElement | undefined) : undefined;
    if (!ol || !li) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ol.scrollTo({
      top: li.offsetTop - ol.clientHeight / 2 + li.clientHeight / 2,
      behavior: reduce ? "auto" : "smooth",
    });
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
    <>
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
      {!compact && <LyricsSourceLine id={id} lyrics={state.lyrics} />}
    </>
  );
}
