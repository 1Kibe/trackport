import { AnimatePresence, motion } from "motion/react";
import { type CSSProperties, useState } from "react";
import { Collapse } from "../motion/Collapse";
import { Icon } from "./Icon";
import type { usePlaylistUpdate } from "./PlaylistUpdate";

interface Props {
  /** o mesmo fluxo do campo do Início: avisos e o guia aparecem logo abaixo dele */
  update: ReturnType<typeof usePlaylistUpdate>;
  /** foca o campo de link (o Deezer pede o link do perfil) */
  onFocusLink: () => void;
}

/**
 * "Não tem um link?": Curtidas do Spotify e playlist grande ou privada abrem o guia da lista colada
 * (sem login, sem Premium e sem o limite de 100); favoritas do Deezer (link do perfil) continuam como antes. A explicação do Deezer abre pela altura
 * e fecha no X ou ao escolher outra opção. Uma linha por opção, com ícone e seta; no desktop a lista vai num
 * cartão de tinta (desk.css).
 */
export function Favorites({ update, onFocusLink }: Props) {
  const [deezerHelp, setDeezerHelp] = useState(false);
  const busy = !!update.busy;

  const items = [
    {
      key: "spotify-liked",
      label: "Curtidas do Spotify",
      icon: "heart" as const,
      color: "#1ED760",
      hint: "Sem login e sem Premium",
      onClick: () => update.openList({ name: "Músicas Curtidas" }),
    },
    {
      key: "spotify-big",
      label: "Playlist grande ou privada",
      icon: "list" as const,
      color: "#1ED760",
      hint: "Mais de 100 músicas ou não pública",
      onClick: () => update.openList({}),
    },
    {
      key: "deezer",
      label: "Favoritas do Deezer",
      icon: "heart" as const,
      color: "#A238FF",
      hint: "Pelo link do seu perfil público",
      onClick: () => {
        setDeezerHelp(true);
        onFocusLink();
      },
    },
  ];

  return (
    <div className="favorites">
      <span className="small muted">Não tem um link?</span>
      <div className="choices choices-list">
        {items.map((it) => (
          <motion.button
            key={it.key}
            type="button"
            className="choice"
            disabled={busy}
            onClick={() => {
              if (it.key !== "deezer") setDeezerHelp(false);
              it.onClick();
            }}
            whileTap={{ scale: 0.98 }}
            transition={{ type: "spring", stiffness: 400, damping: 30 }}
          >
            <span className="choice-icon" style={{ "--choice-color": it.color } as CSSProperties} aria-hidden="true">
              <Icon name={it.icon} size={18} />
            </span>
            <span className="choice-text">
              <span className="choice-label">{it.label}</span>
              <span className="small muted">{it.hint}</span>
            </span>
            <Icon name="chevronRight" size={18} className="choice-chevron faint" />
          </motion.button>
        ))}
      </div>
      <AnimatePresence initial={false}>
        {deezerHelp && (
          <Collapse key="deezer">
            <div className="fav-help">
              <p className="faint small">
                No Deezer, abra o seu perfil (no site: clique na sua foto e em Meu perfil) e cole o endereço da página no
                campo acima, algo como <code>deezer.com/br/profile/123456</code>. O perfil precisa estar público.
              </p>
              <button type="button" className="btn-ghost icon-only" aria-label="Fechar a ajuda do Deezer" onClick={() => setDeezerHelp(false)}>
                <Icon name="close" size={14} />
              </button>
            </div>
          </Collapse>
        )}
      </AnimatePresence>
    </div>
  );
}
