import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { ANDROID } from "../android";
import { Collapse } from "../motion/Collapse";
import type { Settings } from "../types";
import { Icon } from "./Icon";
import type { usePlaylistUpdate } from "./PlaylistUpdate";

// a lista de curtidas do YouTube Music (privada: precisa da sessão do navegador)
const YOUTUBE_LIKED = "https://music.youtube.com/playlist?list=LM";

interface Props {
  settings: Settings | null;
  /** o mesmo fluxo do campo do Início: avisos e o guia aparecem logo abaixo dele */
  update: ReturnType<typeof usePlaylistUpdate>;
  /** leva para Configurações, onde se conecta a conta */
  onConfigure: () => void;
  /** foca o campo de link (o Deezer pede o link do perfil) */
  onFocusLink: () => void;
}

/**
 * "Não tem um link?": Curtidas do Spotify e playlist grande ou privada abrem o guia da lista colada
 * (sem login, sem Premium e sem o limite de 100); favoritas do Deezer (link do perfil) e curtidas do
 * YouTube Music (sessão do navegador) continuam como antes. A explicação do Deezer abre pela altura
 * e fecha no X ou ao escolher outra opção.
 */
export function Favorites({ settings, update, onConfigure, onFocusLink }: Props) {
  const [deezerHelp, setDeezerHelp] = useState(false);
  const youtubeReady = !!settings?.youtube.browser;
  const busy = !!update.busy;

  const items = [
    {
      key: "spotify-liked",
      label: "Curtidas do Spotify",
      color: "#1ED760",
      hint: "Sem login e sem Premium",
      onClick: () => update.openList({ name: "Músicas Curtidas" }),
    },
    {
      key: "spotify-big",
      label: "Playlist grande ou privada",
      color: "#1ED760",
      hint: "Mais de 100 músicas ou não pública",
      onClick: () => update.openList({}),
    },
    {
      key: "deezer",
      label: "Favoritas do Deezer",
      color: "#A238FF",
      hint: "Pelo link do seu perfil público",
      onClick: () => {
        setDeezerHelp(true);
        onFocusLink();
      },
    },
    {
      key: "youtube",
      label: "Curtidas do YouTube Music",
      color: "#FF3B30",
      hint: youtubeReady ? "Suas músicas curtidas" : "Precisa da sessão do navegador: abre Configurações",
      onClick: () => (youtubeReady ? update.run({ link: YOUTUBE_LIKED }) : onConfigure()),
    },
    // no celular não há navegador de onde ler a sessão do YouTube (a aba dela nem aparece)
  ].filter((it) => !(ANDROID && it.key === "youtube"));

  return (
    <div className="favorites">
      <span className="small muted">Não tem um link? O que você quer baixar?</span>
      <div className="choices">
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
            <span className="dot" style={{ background: it.color }} />
            <span className="choice-text">
              <span className="choice-label">{it.label}</span>
              <span className="small muted">{it.hint}</span>
            </span>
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
