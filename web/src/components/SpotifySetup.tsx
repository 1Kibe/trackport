import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { ANDROID, bridge, deviceWord } from "../android";
import { DESKTOP } from "../desktop";
import type { SpotifyStatus } from "../types";
import { Icon } from "./Icon";

const DASHBOARD = "https://developer.spotify.com/dashboard";
const AUTHORIZE = "https://accounts.spotify.com/";

type Busy = "" | "save" | "clear" | "login" | "logout";

const reveal = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: "auto" },
  exit: { opacity: 0, height: 0 },
  transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const },
};

/**
 * Configuração da Spotify Web API pela interface: credenciais do app (Client ID e Secret) e,
 * opcionalmente, login com a conta (Curtidas e playlists privadas). O servidor guarda o segredo
 * num arquivo do usuário e nunca o devolve; aqui só aparece o Client ID mascarado.
 */
export function SpotifySetup({ local, onChange }: { local: boolean; onChange: () => void }) {
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [editing, setEditing] = useState(false);
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<Busy>("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await api.spotify());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // enquanto o login está aberto na outra aba, confere a cada 1,5 s
  const pending = !!status?.login_pending;
  useEffect(() => {
    if (!pending) return;
    const timer = window.setInterval(async () => {
      const s = await api.spotify().catch(() => null);
      if (!s) return;
      setStatus(s);
      if (!s.login_pending) onChange();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [pending, onChange]);

  const run = async (kind: Busy, fn: () => Promise<SpotifyStatus>) => {
    setBusy(kind);
    setError("");
    try {
      setStatus(await fn());
      onChange();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Algo deu errado.");
      return false;
    } finally {
      setBusy("");
    }
  };

  const save = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (await run("save", () => api.saveSpotify(clientId.trim(), secret.trim()))) {
      setEditing(false);
      setClientId("");
      setSecret("");
    }
  };

  const login = async () => {
    // a aba é aberta já no clique (senão o navegador bloqueia) e só depois recebe o endereço; na
    // janela do app, o endereço abre no navegador do sistema e não há bloqueio
    const tab = DESKTOP || ANDROID ? null : window.open("", "_blank");
    setBusy("login");
    setError("");
    try {
      const { url } = await api.spotifyLogin();
      if (!url.startsWith(AUTHORIZE)) throw new Error("Endereço de login inesperado.");
      if (ANDROID) {
        // o app abre o endereço numa aba do navegador (Custom Tab)
        bridge()?.openExternal(url);
      } else if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.open(url, "_blank", "noopener");
      }
      await refresh();
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : "Não consegui abrir o login.");
    } finally {
      setBusy("");
    }
  };

  const copy = async () => {
    if (!status) return;
    try {
      await navigator.clipboard.writeText(status.redirect_uri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* sem permissão de área de transferência: o texto continua selecionável */
    }
  };

  if (!status) {
    return (
      <section className="panel glass pane spotify">
        <h2>Spotify</h2>
        <p className="muted small">Configuração indisponível: o TrackPort foi iniciado com --no-spotify-api.</p>
      </section>
    );
  }

  const hasApp = !!status.client_id;
  const showForm = local && (editing || !hasApp);

  return (
    <section className="panel glass pane spotify">
      <div className="spotify-head">
        <h2>Spotify</h2>
        <span className={`chip ${status.configured ? "tone-ok" : "tone-muted"}`}>
          <span className="dot" style={{ background: status.configured ? "var(--ok)" : "var(--faint)" }} />
          {status.configured ? "API conectada" : "usando a página pública"}
        </span>
      </div>
      <p className="muted small">
        Sem a API, playlists do Spotify vêm pela página pública: até 100 faixas e sem álbum. Com ela, vem a lista inteira,
        com álbum, número da faixa e ISRC.
      </p>

      {!local && (
        <p className="note small">
          <Icon name="alert" size={15} /> Para configurar, abra o TrackPort no {deviceWord()} onde ele está rodando.
        </p>
      )}

      {hasApp && !editing && (
        <div className="kv-list">
          <div className="kv">
            <span className="muted">Client ID</span>
            <span className="mono">{status.client_id}</span>
          </div>
          <div className="kv">
            <span className="muted">Client Secret</span>
            <span>{status.has_secret ? "salvo" : "não informado (só login com a conta)"}</span>
          </div>
          <div className="kv">
            <span className="muted">Origem</span>
            <span>{status.source === "interface" ? "esta tela" : "arquivo .env ou variável de ambiente"}</span>
          </div>
        </div>
      )}

      {hasApp && !editing && local && (
        <div className="form-actions">
          <button type="button" className="btn-ghost" onClick={() => setEditing(true)}>
            <Icon name="key" size={16} /> {status.source === "interface" ? "Trocar credenciais" : "Usar outras credenciais"}
          </button>
          {status.source === "interface" && (
            <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => run("clear", api.clearSpotify)}>
              <Icon name="trash" size={16} /> Remover
            </button>
          )}
        </div>
      )}

      <AnimatePresence initial={false}>
        {showForm && (
          <motion.div key="form" className="spotify-form" {...reveal}>
            <ol className="steps small">
              <li>
                Abra o{" "}
                <a href={DASHBOARD} target="_blank" rel="noreferrer">
                  painel de desenvolvedor do Spotify <Icon name="external" size={12} />
                </a>
                , entre com sua conta e crie um app. Em <em>APIs used</em>, marque <strong>Web API</strong>. O Spotify só
                libera a API se a conta dona do app tiver <strong>Premium</strong>.
              </li>
              <li>
                Em <em>Redirect URIs</em>, cadastre exatamente:
                <span className="uri-row">
                  <code className="mono">{status.redirect_uri}</code>
                  <button type="button" className="btn-ghost small-btn" onClick={copy}>
                    <Icon name={copied ? "check" : "copy"} size={14} /> {copied ? "Copiado" : "Copiar"}
                  </button>
                </span>
              </li>
              <li>
                Salve o app, abra <em>Settings</em> e copie o <strong>Client ID</strong> e o <strong>Client Secret</strong>{" "}
                para os campos abaixo.
              </li>
            </ol>

            <form className="spotify-fields" onSubmit={save}>
              <label className="field">
                <span className="small muted">Client ID</span>
                <input
                  className="field-input mono"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="32 letras e números"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </label>
              <label className="field">
                <span className="small muted">Client Secret</span>
                <input
                  className="field-input mono"
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="opcional se for só entrar com a conta"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              <p className="faint small">
                O segredo fica só neste {deviceWord()}, num arquivo que apenas o seu usuário lê. O TrackPort confere com o
                Spotify antes de salvar.
              </p>
              <div className="form-actions">
                <motion.button
                  type="submit"
                  className="btn-primary compact"
                  disabled={!!busy || !clientId.trim()}
                  whileTap={{ scale: 0.97 }}
                >
                  {busy === "save" ? <Icon name="loader" size={16} className="spin" /> : <Icon name="check" size={16} />}
                  {busy === "save" ? "Conferindo…" : "Salvar e conectar"}
                </motion.button>
                {editing && (
                  <button type="button" className="btn-ghost" onClick={() => setEditing(false)}>
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {hasApp && (
        <div className="account">
          <div className="account-text">
            <strong className="small">Conta do Spotify</strong>
            <span className="muted small">
              {status.logged_in
                ? "Conectada: Músicas Curtidas (link liked) e playlists privadas liberadas."
                : "Opcional. Libera as Músicas Curtidas (link liked) e as playlists privadas."}
            </span>
          </div>
          {local &&
            (status.logged_in ? (
              <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => run("logout", api.spotifyLogout)}>
                <Icon name="logout" size={16} /> Sair
              </button>
            ) : (
              <button type="button" className="btn-ghost" disabled={!!busy || pending} onClick={login}>
                {pending || busy === "login" ? <Icon name="loader" size={16} className="spin" /> : <Icon name="user" size={16} />}
                {pending ? "Esperando a autorização…" : "Entrar com o Spotify"}
              </button>
            ))}
        </div>
      )}

      {pending && (
        <p className="muted small">Autorize o TrackPort na aba do Spotify que abriu; esta tela atualiza sozinha.</p>
      )}
      {(error || status.login_error) && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error || status.login_error}
        </p>
      )}
    </section>
  );
}
