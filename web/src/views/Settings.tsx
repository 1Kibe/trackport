import { BackgroundColors } from "../background/BackgroundColors";
import { FolderSetting } from "../components/FolderSetting";
import { Icon } from "../components/Icon";
import { PlayerSettings } from "../components/PlayerSettings";
import { SpotifySetup } from "../components/SpotifySetup";
import { ThemeToggle } from "../components/ThemeToggle";
import { YouTubeSetup } from "../components/YouTubeSetup";
import { quality } from "../format";
import type { Theme } from "../theme";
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
  onSettingsChange: (s: SettingsData) => void;
  onSpotifyChange: () => void;
  theme: Theme;
  onToggleTheme: (origin: HTMLElement | null) => void;
}

export function Settings({ health, settings, onSettingsChange, onSpotifyChange, theme, onToggleTheme }: Props) {
  return (
    <div className="settings">
      <section className="panel glass pane">
        <h1>Configurações</h1>
        <div className="kv theme-row">
          <span className="muted">Tema</span>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
        {settings && (
          <>
            <FolderSetting settings={settings} onChange={onSettingsChange} />
            <div className="kv-list">
              <Row label="Formato" value={quality(settings.bitrate)} mono />
              <Row label="Downloads em paralelo" value={settings.workers} mono />
            </div>
            <p className="faint small">
              Formato e downloads em paralelo vêm do comando que iniciou o TrackPort (<code>--bitrate</code> e{" "}
              <code>-j</code>).
            </p>
          </>
        )}
      </section>

      <BackgroundColors theme={theme} />

      <PlayerSettings local={health?.local ?? true} />

      <SpotifySetup local={health?.local ?? true} onChange={onSpotifyChange} />

      {settings && <YouTubeSetup settings={settings} onChange={onSettingsChange} />}

      <section className="panel glass pane">
        <h2>Sistema</h2>
        {health && (
          <div className="kv-list">
            <Row label="ffmpeg" value={<Ok ok={health.dependencies.ffmpeg} yes="instalado" no="não encontrado" />} />
            <Row
              label="Runtime JS"
              value={<Ok ok={!!health.dependencies.js_runtime} yes={health.dependencies.js_runtime ?? ""} no="instale Deno ou Node.js 20+" />}
            />
            <Row label="Endereço" value={location.host} mono />
            <Row label="Acesso" value={health.local ? "neste computador" : "pela rede"} />
            <Row label="Versão" value={health.version} mono />
          </div>
        )}
      </section>
    </div>
  );
}
