import { AnimatePresence, motion } from "motion/react";
import { useId, useState } from "react";
import { ApiError, api, detectSource } from "../api";
import type { Job } from "../types";
import { Icon } from "./Icon";

interface Props {
  size?: "large" | "normal";
  onCreated: (job: Job) => void;
}

export function LinkForm({ size = "normal", onCreated }: Props) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  const source = detectSource(link);

  async function submit(e: { preventDefault(): void }) {
    e.preventDefault();
    if (!link.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const job = await api.createJob(link.trim());
      setLink("");
      onCreated(job);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não consegui falar com o TrackPort.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`link-form ${size}`} onSubmit={submit} noValidate>
      <label htmlFor={id} className="sr-only">
        Link da playlist, álbum ou faixa
      </label>
      <div className={`link-field glass pane ${error ? "has-error" : ""}`}>
        <Icon name="link" className="faint" />
        <input
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={size === "large" ? "https://open.spotify.com/playlist/…" : "Cole o link de uma playlist, álbum ou faixa"}
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            if (error) setError("");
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
        {busy ? "Importando" : "Importar"}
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
    </form>
  );
}
