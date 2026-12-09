import { motion } from "motion/react";
import { useMemo } from "react";
import { folderSize, plural, songsSize } from "../format";
import { FAVORITES, useLibrary } from "../library";
import { useReview } from "../review/context";
import { noticeHeadline } from "../review/logic";
import type { Theme } from "../theme";
import type { Health } from "../types";
import { SongCover } from "../views/Library";
import { ActiveMark } from "./ActiveMark";
import { downloadsDot } from "./dockLogic";
import { Icon, type IconName } from "./Icon";
import { Logo } from "./Logo";
import type { SideMode } from "./menuState";
import { ThemeToggle } from "./ThemeToggle";

export type View = "inicio" | "downloads" | "biblioteca" | "config";

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: "inicio", label: "Início", icon: "home" },
  { view: "downloads", label: "Downloads", icon: "download" },
  { view: "biblioteca", label: "Biblioteca", icon: "music" },
  { view: "config", label: "Ajustes", icon: "settings" },
];

export const HELP_URL = "https://github.com/1Kibe/trackport#readme";

interface Props {
  view: View;
  onNavigate: (v: View) => void;
  activeCount: number;
  health: Health | null;
  theme: Theme;
  onToggleTheme: (origin: HTMLElement | null) => void;
  mode: SideMode;
  onToggleCompact: () => void;
  onHide: () => void;
  toggleRef: React.RefObject<HTMLButtonElement | null>;
}

/** Playlists na barra lateral: as Favoritas primeiro, depois as pastas da biblioteca. */
function SidebarPlaylists({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  const lib = useLibrary();
  const { data, byId } = lib;
  const items = useMemo(() => {
    if (!data) return [];
    return [
      {
        name: FAVORITES,
        label: "Favoritas",
        count: data.favorites.length,
        size: songsSize(data.favorites, byId),
        first: byId.get(data.favorites[0]),
      },
      ...data.playlists.map((p) => ({
        name: p.name,
        label: p.name,
        count: p.songs.length,
        size: songsSize(p.songs, byId),
        first: p.songs.map((id) => byId.get(id)).find((s) => s?.has_cover) ?? byId.get(p.songs[0]),
      })),
    ];
  }, [data, byId]);
  if (!data || (data.playlists.length === 0 && data.favorites.length === 0)) return null;
  const go = (name: string) => {
    lib.setOpen(name);
    onNavigate("biblioteca");
  };
  return (
    <section className="side-playlists" aria-label="Playlists">
      <span className="eyebrow side-title">Playlists</span>
      <ul>
        {items.map((it) => {
          const active = view === "biblioteca" && lib.open === it.name;
          return (
            <li key={it.name}>
              <button type="button" className="side-playlist" aria-current={active ? "true" : undefined} onClick={() => go(it.name)}>
                {it.name === FAVORITES ? (
                  <span className="side-cover side-fav">
                    <Icon name="heartFill" size={14} />
                  </span>
                ) : (
                  <SongCover song={it.first} className="side-cover" />
                )}
                <span className="side-text">
                  <span className="side-name">{it.label}</span>
                  <span className="faint small">
                    {it.count}
                    <span className="sr-only">{it.count === 1 ? " música" : " músicas"}</span>
                    {it.size > 0 && ` · ${folderSize(it.size)}`}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Nome do item quando o rótulo some (menu compacto): inclui o que o selo mostraria. */
function navName(item: { view: View; label: string }, active: number, waiting: number): string {
  if (item.view !== "downloads") return item.label;
  const extra = [active > 0 ? plural(active, "download ativo", "downloads ativos") : "", waiting > 0 ? noticeHeadline(waiting) : ""].filter(Boolean);
  return extra.length ? `${item.label}, ${extra.join(", ")}` : item.label;
}

/** O botão discreto que traz o menu de volta (só no computador, com o menu escondido). */
export function SideReveal({ onShow, revealRef }: { onShow: () => void; revealRef: React.RefObject<HTMLButtonElement | null> }) {
  return (
    <button ref={revealRef} type="button" className="side-reveal" aria-label="Mostrar o menu" title="Mostrar o menu" onClick={onShow}>
      <Icon name="panelLeft" size={18} />
    </button>
  );
}

export function Sidebar({ view, onNavigate, activeCount, health, theme, onToggleTheme, mode, onToggleCompact, onHide, toggleRef }: Props) {
  const compact = mode === "compact";
  const hidden = mode === "hidden";
  const missing = health && (!health.dependencies.ffmpeg || !health.dependencies.js_runtime);
  const { total: waiting } = useReview();
  return (
    <aside className="sidebar glass pane" aria-label="Navegação" inert={hidden}>
      <div className="side-inner">
      <div className="brand">
        <Logo />
        <span className="brand-name">TrackPort</span>
        <div className="side-ctrl">
          <button
            ref={toggleRef}
            type="button"
            className="side-btn"
            aria-label={compact ? "Expandir o menu" : "Recolher o menu para só ícones"}
            title={compact ? "Expandir o menu" : "Recolher o menu"}
            onClick={onToggleCompact}
          >
            <Icon name={compact ? "chevronRight" : "chevronLeft"} size={18} />
          </button>
          <button type="button" className="side-btn" aria-label="Esconder o menu" title="Esconder o menu" onClick={onHide}>
            <Icon name="panelLeft" size={18} />
          </button>
        </div>
      </div>

      <nav className="nav">
        {NAV.map((item) => (
          <motion.button
            key={item.view}
            type="button"
            className="nav-item"
            aria-current={view === item.view ? "page" : undefined}
            aria-label={compact ? navName(item, activeCount, waiting) : undefined}
            title={compact ? item.label : undefined}
            onClick={() => onNavigate(item.view)}
            whileTap={{ scale: 0.97 }}
          >
            {view === item.view && (
              <motion.span layoutId="nav-active" className="nav-active pane" transition={{ type: "spring", stiffness: 500, damping: 40 }} />
            )}
            <Icon name={item.icon} />
            <span className="nav-label">{item.label}</span>
            {item.view === "downloads" && activeCount > 0 && (
              <>
                <span className="badge num" aria-hidden="true">
                  {activeCount}
                </span>
                <span className="sr-only">, {plural(activeCount, "download ativo", "downloads ativos")}</span>
              </>
            )}
            {item.view === "downloads" && waiting > 0 && (
              <>
                <span className="badge badge-wait num" aria-hidden="true">
                  {waiting}
                </span>
                <span className="sr-only">, {noticeHeadline(waiting)}</span>
              </>
            )}
          </motion.button>
        ))}
        <a
          className="nav-item"
          href={HELP_URL}
          target="_blank"
          rel="noreferrer"
          aria-label={compact ? "Ajuda (abre em outra aba)" : undefined}
          title={compact ? "Ajuda" : undefined}
        >
          <Icon name="help" />
          <span className="nav-label">Ajuda</span>
          <Icon name="external" size={14} className="muted" />
        </a>
      </nav>

      <SidebarPlaylists view={view} onNavigate={onNavigate} />

      <div className="sidebar-foot">
        {missing && (
          <div className="card-mini warn" role="status" title={compact ? "Dependência faltando" : undefined}>
            <Icon name="alert" size={16} />
            <span className="small">
              {!health.dependencies.ffmpeg ? "ffmpeg não encontrado" : "Instale Deno ou Node.js 20+"}
            </span>
          </div>
        )}
        <div className="sidebar-theme">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </div>
      </div>
    </aside>
  );
}

/** As abas da barra de baixo do celular (dentro do `MobileDock`): só o ícone, e a ativa com o nome. */
export function MobileTabs({ view, onNavigate, activeCount, waiting = 0 }: Pick<Props, "view" | "onNavigate" | "activeCount"> & { waiting?: number }) {
  return (
    <nav className="dock-tabs" aria-label="Navegação">
      {NAV.map((item) => {
        const name = item.view === "config" ? "Ajustes" : item.label;
        const active = view === item.view;
        const dot = item.view === "downloads" && downloadsDot(view, activeCount);
        const notice = item.view === "downloads" && waiting > 0;
        // o nome acessível leva o que o ponto e o número mostram (o aria-label apaga o conteúdo da aba)
        const label = [name, dot ? plural(activeCount, "download ativo", "downloads ativos") : "", notice ? noticeHeadline(waiting) : ""].filter(Boolean).join(", ");
        return (
          <button key={item.view} type="button" className="tab" aria-label={label} aria-current={active ? "page" : undefined} onClick={() => onNavigate(item.view)}>
            {/* como no menu lateral: o fundo da aba escolhida desliza até a nova */}
            <ActiveMark on={active} layoutId="tab-active" className="tab-active" />
            <span className="tab-icon">
              <Icon name={item.icon} />
              {dot && <span className="dock-dot" aria-hidden="true" />}
              {notice && (
                <span className="tab-count num" aria-hidden="true">
                  {waiting}
                </span>
              )}
            </span>
            {active && <span className="tab-name">{name}</span>}
          </button>
        );
      })}
    </nav>
  );
}
