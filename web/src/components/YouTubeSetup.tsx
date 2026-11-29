import { useId, useState } from "react";
import { api } from "../api";
import { ANDROID } from "../android";
import type { Settings } from "../types";
import { Icon } from "./Icon";

/**
 * Sessão do navegador para o YouTube: com ela, o yt-dlp lê as músicas curtidas e as playlists
 * privadas. Desligada por padrão; só o nome do navegador é guardado, os cookies ficam nele.
 */
export function YouTubeSetup({ settings, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const yt = settings.youtube;
  const name = yt.browser ? (yt.browsers[yt.browser] ?? yt.browser) : "";

  const choose = async (browser: string) => {
    setBusy(true);
    setError("");
    try {
      onChange(await api.setYouTubeBrowser(browser || null));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar.");
    } finally {
      setBusy(false);
    }
  };

  // no app Android a sessão do navegador não existe (o servidor responde 404)
  if (ANDROID) return null;

  return (
    <section className="panel glass pane youtube">
      <div className="spotify-head">
        <h2>YouTube Music</h2>
        <span className="chip">
          <span className="dot" style={{ background: yt.browser ? "var(--ok)" : "var(--faint)" }} />
          {yt.browser ? `Sessão do ${name}` : "Sem sessão"}
        </span>
      </div>
      <p className="muted small">
        Playlists públicas funcionam sem nada. Para as <strong>músicas curtidas</strong> e as playlists privadas, o
        TrackPort precisa da sua sessão: o yt-dlp lê os cookies do navegador onde você entrou no YouTube, só para
        listar as faixas (os downloads não usam).
      </p>

      {yt.editable ? (
        <>
          <label className="field" htmlFor={id}>
            <span className="small muted">Navegador da sessão</span>
            <select
              id={id}
              className="field-input"
              value={yt.browser}
              disabled={busy}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Desligado</option>
              {Object.entries(yt.browsers).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className="note small">
            <Icon name="alert" size={14} />
            Esses cookies dão acesso à sua conta Google. Eles não saem do seu computador e o TrackPort não os guarda,
            mas ligue só no seu computador.
          </p>
          <p className="faint small">
            No Windows, use o Firefox: Chrome, Edge e outros baseados no Chromium protegem os cookies e o yt-dlp não
            consegue lê-los. Entre na sua conta do YouTube no navegador escolhido antes de baixar.
          </p>
        </>
      ) : (
        <p className="faint small">
          {yt.locked
            ? "Definido pelo comando (--youtube-cookies). Para escolher aqui, inicie o TrackPort sem ele."
            : "Disponível só com o TrackPort aberto neste computador."}
        </p>
      )}
      {error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </section>
  );
}
