import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import type { Job, Settings } from "../types";
import { Icon } from "./Icon";
import { usePlaylistUpdate } from "./PlaylistUpdate";

// a lista de curtidas do YouTube Music (privada: precisa da sessão do navegador)
const YOUTUBE_LIKED = "https://music.youtube.com/playlist?list=LM";

interface Props {
  settings: Settings | null;
  onCreated: (job: Job) => void;
  /** leva para Configurações, onde se conecta a conta */
  onConfigure: () => void;
  /** foca o campo de link (o Deezer pede o link do perfil) */
  onFocusLink: () => void;
}

/**
 * Favoritas de cada serviço, que não têm link para copiar: Curtidas do Spotify (API com login),
 * favoritas do Deezer (link do perfil) e curtidas do YouTube Music (sessão do navegador).
 */
export function Favorites({ settings, onCreated, onConfigure, onFocusLink }: Props) {
  const update = usePlaylistUpdate(onCreated);
  const [deezerHelp, setDeezerHelp] = useState(false);
  const spotifyReady = !!settings?.spotify.user_login;
  const youtubeReady = !!settings?.youtube.browser;
  const busy = !!update.busy;

  const items = [
    {
      key: "spotify",
      label: "Curtidas do Spotify",
      color: "#1ED760",
      ready: spotifyReady,
      hint: spotifyReady ? "Baixa suas Músicas Curtidas" : "Precisa da API do Spotify com login: abre Configurações",
      onClick: () => (spotifyReady ? update.run({ link: "liked" }) : onConfigure()),
    },
    {
      key: "deezer",
      label: "Favoritas do Deezer",
      color: "#A238FF",
      ready: true,
      hint: "Cole o link do seu perfil do Deezer",
      onClick: () => {
        setDeezerHelp(true);
        onFocusLink();
      },
    },
    {
      key: "youtube",
      label: "Curtidas do YouTube Music",
      color: "#FF3B30",
      ready: youtubeReady,
      hint: youtubeReady ? "Baixa suas músicas curtidas" : "Precisa da sessão do navegador: abre Configurações",
      onClick: () => (youtubeReady ? update.run({ link: YOUTUBE_LIKED }) : onConfigure()),
    },
  ];

  return (
    <div className="favorites">
      <span className="small muted">Sem link para copiar? Baixe as favoritas:</span>
      <div className="favorites-row">
        {items.map((it) => (
          <motion.button
            key={it.key}
            type="button"
            className="chip fav-btn"
            title={it.hint}
            disabled={busy}
            onClick={it.onClick}
            whileTap={{ scale: 0.96 }}
            transition={{ type: "spring", stiffness: 400, damping: 30 }}
          >
            <span className="dot" style={{ background: it.color }} />
            {it.label}
            {!it.ready && <span className="faint">· configurar</span>}
          </motion.button>
        ))}
      </div>
      <AnimatePresence>
        {deezerHelp && (
          <motion.p
            className="faint small fav-help"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          >
            No Deezer, abra o seu perfil (no site: clique na sua foto e em Meu perfil) e cole o endereço da página no
            campo acima, algo como <code>deezer.com/br/profile/123456</code>. O perfil precisa estar público.
          </motion.p>
        )}
      </AnimatePresence>
      {update.busy === "check" && (
        <p className="small muted" role="status">
          <Icon name="loader" size={14} className="spin" /> Lendo a lista…
        </p>
      )}
      {update.error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {update.error}
        </p>
      )}
      {update.dialog}
    </div>
  );
}
