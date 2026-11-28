import { Icon } from "../components/Icon";
import { HELP_URL } from "../components/Sidebar";
import { quality } from "../format";
import type { Health, Settings as SettingsData } from "../types";

function Row({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="kv">
      <span className="muted">{label}</span>
      <span className={mono ? "mono" : ""}>{value}</span>
    </div>
  );
}

function Ok({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <span className={ok ? "tone-ok" : "tone-warn"}>
      <Icon name={ok ? "check" : "alert"} size={14} /> {ok ? yes : no}
    </span>
  );
}

export function Settings({ health, settings }: { health: Health | null; settings: SettingsData | null }) {
  return (
    <div className="settings">
      <section className="panel glass pane">
        <h1>Configurações</h1>
        <p className="muted small">
          Estas opções vêm do comando que iniciou o TrackPort. Para mudar, reinicie com <code>-o pasta</code>,{" "}
          <code>--bitrate</code> ou <code>-j</code>.
        </p>
        {settings && (
          <div className="kv-list">
            <Row label="Pasta das músicas" value={settings.output_dir} mono />
            <Row label="Formato" value={quality(settings.bitrate)} mono />
            <Row label="Downloads em paralelo" value={settings.workers} mono />
          </div>
        )}
      </section>

      <section className="panel glass pane">
        <h2>Spotify</h2>
        {settings && (
          <div className="kv-list">
            <Row
              label="API oficial"
              value={<Ok ok={settings.spotify.api} yes="configurada" no="não configurada (usando a página pública)" />}
            />
            <Row label="Login do usuário" value={<Ok ok={settings.spotify.user_login} yes="ativo" no="desligado" />} />
          </div>
        )}
        <p className="muted small">
          Sem a API, playlists do Spotify vêm pela página pública: até ~100 faixas e sem álbum. Veja como configurar no{" "}
          <a href={HELP_URL} target="_blank" rel="noreferrer">
            guia
          </a>
          .
        </p>
      </section>

      <section className="panel glass pane">
        <h2>Sistema</h2>
        {health && (
          <div className="kv-list">
            <Row label="ffmpeg" value={<Ok ok={health.dependencies.ffmpeg} yes="instalado" no="não encontrado" />} />
            <Row
              label="Runtime JS"
              value={<Ok ok={!!health.dependencies.js_runtime} yes={health.dependencies.js_runtime ?? ""} no="instale Deno ou Node.js 20+" />}
            />
            <Row label="Versão" value={health.version} mono />
          </div>
        )}
      </section>
    </div>
  );
}
