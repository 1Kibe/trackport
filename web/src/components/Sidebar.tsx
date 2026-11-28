import { motion } from "motion/react";
import type { Health, Settings } from "../types";
import { Icon, type IconName } from "./Icon";
import { Logo } from "./Logo";

export type View = "inicio" | "downloads" | "biblioteca" | "config";

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: "inicio", label: "Início", icon: "home" },
  { view: "downloads", label: "Downloads", icon: "download" },
  { view: "biblioteca", label: "Biblioteca", icon: "music" },
  { view: "config", label: "Configurações", icon: "settings" },
];

export const HELP_URL = "https://github.com/1Kibe/trackport#readme";

interface Props {
  view: View;
  onNavigate: (v: View) => void;
  activeCount: number;
  health: Health | null;
  settings: Settings | null;
}

export function Sidebar({ view, onNavigate, activeCount, health, settings }: Props) {
  const missing = health && (!health.dependencies.ffmpeg || !health.dependencies.js_runtime);
  return (
    <aside className="sidebar glass pane" aria-label="Navegação">
      <div className="brand">
        <Logo />
        <span className="brand-name">TrackPort</span>
      </div>

      <nav className="nav">
        {NAV.map((item) => (
          <motion.button
            key={item.view}
            type="button"
            className="nav-item"
            aria-current={view === item.view ? "page" : undefined}
            onClick={() => onNavigate(item.view)}
            whileTap={{ scale: 0.97 }}
          >
            {view === item.view && (
              <motion.span layoutId="nav-active" className="nav-active pane" transition={{ type: "spring", stiffness: 500, damping: 40 }} />
            )}
            <Icon name={item.icon} />
            <span className="nav-label">{item.label}</span>
            {item.view === "downloads" && activeCount > 0 && <span className="badge mono">{activeCount}</span>}
          </motion.button>
        ))}
        <a className="nav-item" href={HELP_URL} target="_blank" rel="noreferrer">
          <Icon name="help" />
          <span className="nav-label">Ajuda</span>
          <Icon name="external" size={14} className="muted" />
        </a>
      </nav>

      <div className="sidebar-foot">
        {settings && !settings.spotify.api && (
          <div className="card-mini pane">
            <div className="card-mini-title">
              <span className="dot" style={{ background: "#1ED760" }} />
              Spotify
              <span className="faint small push">opcional</span>
            </div>
            <p className="small muted">Conecte a API para playlists privadas, Curtidas e mais de 100 faixas.</p>
            <button type="button" className="btn-ghost small-btn" onClick={() => onNavigate("config")}>
              Configurar <Icon name="arrowRight" size={14} />
            </button>
          </div>
        )}
        {missing && (
          <div className="card-mini warn" role="status">
            <Icon name="alert" size={16} />
            <span className="small">
              {!health.dependencies.ffmpeg ? "ffmpeg não encontrado" : "Instale Deno ou Node.js 20+"}
            </span>
          </div>
        )}
        <div className="server-status small faint">
          <span className="dot pulse" />
          <span>{health?.local === false ? "Rodando na rede" : "Rodando localmente"}</span>
          <span className="mono push">{location.host}</span>
        </div>
      </div>
    </aside>
  );
}

export function MobileTabs({ view, onNavigate, activeCount }: Pick<Props, "view" | "onNavigate" | "activeCount">) {
  return (
    <nav className="tabbar glass" aria-label="Navegação">
      {NAV.map((item) => (
        <button
          key={item.view}
          type="button"
          className="tab"
          aria-current={view === item.view ? "page" : undefined}
          onClick={() => onNavigate(item.view)}
        >
          <span className="tab-icon">
            <Icon name={item.icon} />
            {item.view === "downloads" && activeCount > 0 && <span className="badge-dot" />}
          </span>
          <span>{item.view === "config" ? "Ajustes" : item.label}</span>
        </button>
      ))}
    </nav>
  );
}
