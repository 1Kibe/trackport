import { AnimatePresence, motion } from "motion/react";
import { type Ref, useEffect, useId, useState } from "react";
import { bridge, extractLink } from "../android";
import { detectSource } from "../api";
import type { Job } from "../types";
import { Icon } from "./Icon";
import { usePlaylistUpdate } from "./PlaylistUpdate";

interface Props {
  size?: "large" | "normal";
  onCreated: (job: Job) => void;
  inputRef?: Ref<HTMLInputElement>;
  /** recebe links do menu Compartilhar do Android (só a tela inicial liga) */
  acceptShared?: boolean;
}

export function LinkForm({ size = "normal", onCreated, inputRef, acceptShared = false }: Props) {
  const [link, setLink] = useState("");
  const id = useId();
  const source = detectSource(link);
  // confere a playlist antes: nova já baixa; uma que você já tem mostra o que mudou na origem
  const update = usePlaylistUpdate((job) => {
    setLink("");
    onCreated(job);
  });
  // link compartilhado: vai para o campo, mas a importação só começa quando você tocar em Importar
  useEffect(() => {
    if (!acceptShared) return;
    const receive = (text: string) => {
      const found = extractLink(text);
      if (found) setLink(found);
    };
    try {
      receive(bridge()?.takeSharedText() ?? "");
    } catch {
      /* ponte indisponível */
    }
    const onShare = (e: Event) => receive(String((e as CustomEvent).detail ?? ""));
    window.addEventListener("trackport-share", onShare);
    return () => window.removeEventListener("trackport-share", onShare);
  }, [acceptShared]);
  const busy = !!update.busy;
  const error = update.error;

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    if (!link.trim() || busy) return;
    await update.run({ link: link.trim() });
  }

  return (
    <form className={`link-form ${size}`} onSubmit={submit} noValidate>
      <label htmlFor={id} className="sr-only">
        Link da playlist, álbum ou faixa
      </label>
      <div className={`link-field glass pane ${error ? "has-error" : ""}`}>
        <Icon name="link" className="faint" />
        <input
          ref={inputRef}
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={size === "large" ? "https://open.spotify.com/playlist/…" : "Cole o link de uma playlist, álbum ou faixa"}
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            if (error) update.clearError();
          }}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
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
        disabled={busy || !link.trim()}
        whileTap={{ scale: 0.96 }}
        transition={{ type: "spring", stiffness: 400, damping: 30 }}
      >
        {busy ? <Icon name="loader" className="spin" size={18} /> : null}
        {update.busy === "check" ? "Conferindo" : busy ? "Importando" : "Importar"}
        {!busy && <Icon name="arrowRight" size={16} />}
      </motion.button>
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
