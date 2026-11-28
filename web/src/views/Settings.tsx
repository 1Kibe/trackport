import { Icon } from "../components/Icon";
import { SpotifySetup } from "../components/SpotifySetup";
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

interface Props {
  health: Health | null;
  settings: SettingsData | null;
  onSpotifyChange: () => void;
}

export function Settings({ health, settings, onSpotifyChange }: Props) {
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

      <SpotifySetup local={health?.local ?? true} onChange={onSpotifyChange} />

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
