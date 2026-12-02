import { AnimatePresence, motion } from "motion/react";
import { type RefObject, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import { bridge, extractLink } from "../android";
import { detectSource } from "../api";
import { classifyPaste } from "../lists/logic";
import { Icon } from "./Icon";
import type { usePlaylistUpdate } from "./PlaylistUpdate";

const SPOTIFY = { name: "Spotify", color: "#1ED760" };
const MIXED = "Uma playlist por vez: cole o link de uma playlist ou a lista de músicas de uma playlist.";
const TOO_LONG = "A lista é grande demais: o limite é de 10.000 músicas e 1 MB de texto.";
const MAX_HEIGHT = 132; // o campo cresce até umas 5 linhas e depois rola

interface Props {
  update: ReturnType<typeof usePlaylistUpdate>;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
}

/**
 * O campo do Início: um só, que entende o que foi colado. Um link segue como sempre; duas ou mais
 * músicas do Spotify abrem a confirmação da lista; playlist com músicas (ou várias playlists) só explica.
 * Um textarea, e não um input: o input juntaria as linhas da lista ao colar.
 */
export function PasteForm({ update, fieldRef }: Props) {
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const id = useId();
  const paste = useMemo(() => classifyPaste(text), [text]);
  const source = paste.kind === "link" ? detectSource(paste.link) : paste.kind === "tracks" ? SPOTIFY : null;
  const busy = !!update.busy;
  const error = notice || update.error;

  // link compartilhado pelo menu Compartilhar do Android: vai para o campo, mas a importação só começa
  // quando você tocar em Continuar
  useEffect(() => {
    const receive = (shared: string) => {
      const found = extractLink(shared);
      if (found) setText(found);
    };
    try {
      receive(bridge()?.takeSharedText() ?? "");
    } catch {
      /* ponte indisponível */
    }
    const onShare = (e: Event) => receive(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("trackport-share", onShare);
    return () => window.removeEventListener("trackport-share", onShare);
  }, []);

  // o campo cresce com o texto; vazio, com o texto de exemplo (que quebra em duas linhas no celular).
  // Mede de novo quando a largura muda (a abertura anima o painel, e a primeira medida pode sair menor).
  useLayoutEffect(() => {
    const el = fieldRef.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      width = el.clientWidth;
      el.style.height = "auto";
      const empty = !el.value;
      if (empty) el.value = el.placeholder; // só para medir: volta vazio antes de desenhar
      const height = el.scrollHeight;
      if (empty) el.value = "";
      el.style.height = `${Math.min(height, MAX_HEIGHT)}px`;
    };
    fit();
    const observer = new ResizeObserver(() => el.clientWidth !== width && fit());
    observer.observe(el);
    // a fonte da interface pode chegar depois da primeira medida e mudar a quebra das linhas
    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", fit);
    let alive = true;
    void fonts?.ready.then(() => alive && fit());
    return () => {
      alive = false;
      observer.disconnect();
      fonts?.removeEventListener("loadingdone", fit);
    };
  }, [text, fieldRef]);

  async function submit() {
    if (busy) return;
    setNotice("");
    if (paste.kind === "link") await update.run({ link: paste.link });
    else if (paste.kind === "tracks") update.openList({ text });
    else if (paste.kind === "mixed") setNotice(MIXED);
    else if (paste.kind === "too_long") setNotice(TOO_LONG);
  }

  return (
    <form
      className="link-form large paste-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={id} className="sr-only">
        Cole um link ou uma lista de músicas
      </label>
      <div className={`link-field glass pane multi ${error ? "has-error" : ""}`}>
        <Icon name="link" className="faint" />
        <textarea
          ref={fieldRef}
          id={id}
          rows={1}
          autoComplete="off"
          spellCheck={false}
          placeholder="Cole um link ou uma lista de músicas"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setNotice("");
            if (update.error) update.clearError();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
          aria-invalid={!!error}
          aria-describedby={`${id}-hint ${error ? `${id}-error` : ""}`}
        />
        <AnimatePresence>
          {source && (
            <motion.span
              key={source.name}
              className="source-chip"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.15 }}
            >
              <span className="dot" style={{ background: source.color }} />
              {source.name}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <motion.button
        type="submit"
        className="btn-primary"
        disabled={busy || paste.kind === "empty"}
        whileTap={{ scale: 0.96 }}
        transition={{ type: "spring", stiffness: 400, damping: 30 }}
      >
        {busy ? <Icon name="loader" className="spin" size={18} /> : null}
        {update.busy === "check" ? "Conferindo" : busy ? "Importando" : "Continuar"}
        {!busy && <Icon name="arrowRight" size={16} />}
      </motion.button>
      <p className="paste-hint small muted" id={`${id}-hint`} aria-live="polite">
        {paste.kind === "tracks"
          ? `${paste.parsed.ids.length} músicas encontradas`
          : "Spotify, Deezer ou YouTube Music. Links de playlist do Spotify trazem até 100 músicas."}
      </p>
      <div className="form-error" role="alert" id={`${id}-error`}>
        <AnimatePresence>
          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <Icon name="alert" size={16} /> {error}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      {update.dialog}
    </form>
  );
}
