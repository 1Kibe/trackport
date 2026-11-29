import { useState } from "react";
import { ANDROID, bridge, deviceWord, parseUpdate } from "../android";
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

/** Android: procura a versão nova pela casca e, havendo uma, oferece instalá-la. */
function UpdateRow() {
  const [state, setState] = useState<{ kind: "idle" | "none" | "error" } | { kind: "found"; latest: string }>({ kind: "idle" });

  function check() {
    try {
      const b = bridge();
      if (!b) return setState({ kind: "error" });
      const res = parseUpdate(b.checkUpdate());
      if (!res) setState({ kind: "error" });
      else setState(res.latest ? { kind: "found", latest: res.latest } : { kind: "none" });
    } catch {
      setState({ kind: "error" });
    }
  }

  return (
    <div className="kv">
      <span className="muted">Atualização</span>
      <span>
        {state.kind === "found" ? (
          <button type="button" className="btn-ghost" onClick={() => bridge()?.installUpdate()}>
            Atualizar para {state.latest}
          </button>
        ) : (
          <button type="button" className="btn-ghost" onClick={check}>
            Procurar atualização
          </button>
        )}
        {state.kind === "none" && <span className="faint small"> Você já está na versão mais recente.</span>}
        {state.kind === "error" && <span className="tone-warn small"> Não deu para procurar atualização agora.</span>}
      </span>
    </div>
  );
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
            {!ANDROID && <Row label="Endereço" value={location.host} mono />}
            <Row label="Acesso" value={health.local ? `neste ${deviceWord()}` : "pela rede"} />
            <Row label="Versão" value={health.version} mono />
            {ANDROID && <UpdateRow />}
          </div>
        )}
      </section>
    </div>
  );
}
