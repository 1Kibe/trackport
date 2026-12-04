import { AnimatePresence, motion } from "motion/react";
import { type Ref, useEffect, useId, useState } from "react";
import { bridge, extractLink } from "../android";
import { detectSource } from "../api";
import { Collapse } from "../motion/Collapse";
import { DETAIL, pop } from "../motion/presence";
import type { Job } from "../types";
import { Icon } from "./Icon";
import { usePlaylistUpdate } from "./PlaylistUpdate";

/**
 * O selo do serviço reconhecido no campo. `mode="wait"`: ao trocar de serviço, o selo antigo sai antes
 * de o novo entrar (os dois juntos empurravam o campo).
 */
export function SourceChip({ source }: { source: { name: string; color: string } | null }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {source && (
        <motion.span key={source.name} className="source-chip" {...pop(DETAIL)}>
          <span className="dot" style={{ background: source.color }} />
          {source.name}
        </motion.span>
      )}
    </AnimatePresence>
  );
}

interface Props {
  size?: "large" | "normal" | "inline";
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

  // O formulário é uma coluna flex: em cima, a grade do campo e do botão; embaixo, o erro e os avisos
  // do Spotify, que abrem e fecham pela altura. Na grade, o gap de uma linha nova pularia.
  return (
    <form className={`link-form-stack ${size}`} onSubmit={submit} noValidate>
      <div className={`link-form ${size}`}>
        <label htmlFor={id} className="sr-only">
          Link da playlist, álbum ou faixa
        </label>
        <div className={`link-field ${size === "inline" ? "" : "glass pane"} ${error ? "has-error" : ""}`}>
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
          <SourceChip source={source} />
        </div>
        <motion.button
          type="submit"
          className={size === "inline" ? "btn-primary import-btn" : "btn-primary"}
          aria-label={size === "inline" ? (update.busy === "check" ? "Conferindo" : busy ? "Importando" : "Importar") : undefined}
          disabled={busy || !link.trim()}
          whileTap={{ scale: 0.96 }}
          transition={{ type: "spring", stiffness: 400, damping: 30 }}
        >
          {busy ? <Icon name="loader" className="spin" size={18} /> : null}
          <span className={size === "inline" ? "import-label" : undefined}>{update.busy === "check" ? "Conferindo" : busy ? "Importando" : "Importar"}</span>
          {!busy && <Icon name="arrowRight" size={16} />}
        </motion.button>
      </div>
      <AnimatePresence initial={false}>
        {error && (
          <Collapse key="error" className="form-error">
            <p role="alert" id={`${id}-error`}>
              <Icon name="alert" size={16} /> {error}
            </p>
          </Collapse>
        )}
      </AnimatePresence>
      {update.dialog}
    </form>
  );
}
