import { motion } from "motion/react";
import { useEffect, useMemo, type CSSProperties } from "react";
import { ANDROID } from "../android";
import { folderSize, plural, songsSize } from "../format";
import { FAVORITES, useLibrary } from "../library";
import { useReview } from "../review/context";
import { noticeHeadline } from "../review/logic";
import type { Theme } from "../theme";
import type { Health } from "../types";
import { ActiveMark, useMarkSpot } from "./ActiveMark";
import { coverBackground } from "./covers";
import { downloadsDot, type DownloadProgress } from "./dockLogic";
import { Icon, type IconName } from "./Icon";
import { requestLibraryTab, type LibraryTab } from "./libraryFilter";
import { Logo } from "./Logo";
import type { SideMode } from "./menuState";
import { Mosaic } from "./Shelf";
import { ThemeToggle } from "./ThemeToggle";

export type View = "inicio" | "downloads" | "biblioteca" | "config";

const NAV: { view: View; label: string; icon: IconName }[] = [
  { view: "inicio", label: "Início", icon: "home" },
  { view: "downloads", label: "Downloads", icon: "download" },
  { view: "biblioteca", label: "Biblioteca", icon: "music" },
  { view: "config", label: "Ajustes", icon: "settings" },
];

export const HELP_URL = "https://github.com/1Kibe/trackport/blob/main/README.pt-BR.md";

/** O botão de busca só avisa; quem abre a paleta escuta este evento. */
export const openPalette = () => void window.dispatchEvent(new CustomEvent("tp:open-palette"));

interface Props {
  view: View;
  onNavigate: (v: View) => void;
  activeCount: number;
  /** o progresso somado dos downloads ativos; null: nada para mostrar */
  download: DownloadProgress | null;
  /** janela estreita: só os ícones, sem os botões de recolher e esconder */
  narrow: boolean;
  health: Health | null;
  theme: Theme;
  onToggleTheme: (origin: HTMLElement | null) => void;
  mode: SideMode;
  onToggleCompact: () => void;
  onHide: () => void;
  toggleRef: React.RefObject<HTMLButtonElement | null>;
}

/** O que o clique num item faz: abrir uma playlist (ou as Favoritas) ou pedir um filtro da Biblioteca. */
export type SideTarget = { open: string } | { tab: LibraryTab };

interface SideItem {
  key: string;
  label: string;
  sub: string;
  /** as capas do mosaico; sem elas é o item das Favoritas (coração) */
  covers?: string[];
  target: SideTarget;
}

export function openSideItem(target: SideTarget, setOpen: (name: string | null) => void, onNavigate: (v: View) => void) {
  if ("open" in target) setOpen(target.open);
  else {
    setOpen(null);
    requestLibraryTab(target.tab);
  }
  onNavigate("biblioteca");
}

/** Playlists na barra lateral: as Favoritas primeiro, as pastas da biblioteca, Recentes e Mais tocadas. */
function SidebarPlaylists({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  const lib = useLibrary();
  const { data, byId, stats, reloadStats } = lib;
  // Recentes e Mais tocadas aparecem em qualquer tela, não só depois de abrir a Biblioteca
  useEffect(() => {
    void reloadStats();
  }, [reloadStats]);
  const items = useMemo<SideItem[]>(() => {
    if (!data) return [];
    const cover = (id: string | undefined) => {
      const song = id ? byId.get(id) : undefined;
      return coverBackground(song ? song.id : "0000", !!song?.has_cover);
    };
    // pasta sem músicas: um quadrinho de degradê, nunca um mosaico vazio
    const covers = (ids: string[]) => (ids.length ? ids.slice(0, 4) : [undefined]).map(cover);
    const count = (ids: string[]) => {
      const size = songsSize(ids, byId);
      return `${plural(ids.length, "música", "músicas")}${size > 0 ? ` · ${folderSize(size)}` : ""}`;
    };
    const list: SideItem[] = [
      { key: "fav", label: "Favoritas", sub: count(data.favorites), target: { open: FAVORITES } },
      ...data.playlists.map((p) => ({ key: `playlist:${p.name}`, label: p.name, sub: count(p.songs), covers: covers(p.songs), target: { open: p.name } })),
    ];
    const recent = (stats?.recent ?? []).filter((id) => byId.has(id));
    if (recent.length) list.push({ key: "recent", label: "Recentes", sub: "Tocadas há pouco", covers: covers(recent), target: { tab: "recentes" } });
    const top = (stats?.top ?? []).map((t) => t.id).filter((id) => byId.has(id));
    if (top.length) list.push({ key: "top", label: "Mais tocadas", sub: "Mais ouvidas", covers: covers(top), target: { tab: "mais" } });
    return list;
  }, [data, byId, stats]);
  const chosen = view === "biblioteca" ? items.find((it) => "open" in it.target && it.target.open === lib.open) : undefined;
  const spot = useMarkSpot(chosen?.key ?? null);
  return (
    <section className="side-playlists" aria-label="Playlists">
      <div className="side-head">
        <span className="side-title">Playlists</span>
        {/* uma playlist nasce de um link baixado: o + leva ao Início */}
        <button type="button" className="side-add" aria-label="Baixar uma playlist" title="Baixar uma playlist" onClick={() => onNavigate("inicio")}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      <ul>
        {items.map((it) => {
          return (
            <li key={it.key}>
              <button type="button" className="side-playlist" aria-current={it === chosen ? "true" : undefined} onClick={() => openSideItem(it.target, lib.setOpen, onNavigate)}>
                <ActiveMark on={it.key === spot.key} spot={spot} layoutId="side-playlist-active" className="side-active" radius={12} />
                {it.covers ? (
                  <Mosaic covers={it.covers} className="side-art" oneClass="side-art-one" />
                ) : (
                  <span className="side-art side-art-fav" aria-hidden="true">
                    <Icon name="heartFill" size={18} />
                  </span>
                )}
                <span className="side-text">
                  <span className="side-name" title={it.label}>
                    {it.label}
                  </span>
                  <span className="side-sub num">{it.sub}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Nome do item quando o rótulo some (menu compacto): inclui o que o anel e o selo mostrariam. */
function navName(item: { view: View; label: string }, active: number, waiting: number, download: DownloadProgress | null): string {
  if (item.view !== "downloads") return item.label;
  const running = download ? `${download.done} de ${download.total} baixadas` : active > 0 ? plural(active, "download ativo", "downloads ativos") : "";
  return [item.label, running, waiting > 0 ? noticeHeadline(waiting) : ""].filter(Boolean).join(", ");
}

/** O anel e o "12/40" no item Downloads, durante um download. */
function NavProgress({ done, total }: DownloadProgress) {
  return (
    <>
      <span className="nav-progress num" aria-hidden="true">
        <i className="nav-ring" style={{ "--p": `${total ? Math.round((done / total) * 100) : 0}%` } as CSSProperties} />
        <b>{`${done}/${total}`}</b>
      </span>
      <span className="sr-only">{`, ${done} de ${total} baixadas`}</span>
    </>
  );
}

/** O botão discreto que traz o menu de volta (só no computador, com o menu escondido). */
export function SideReveal({ onShow, revealRef }: { onShow: () => void; revealRef: React.RefObject<HTMLButtonElement | null> }) {
  return (
    <button ref={revealRef} type="button" className="side-reveal" aria-label="Mostrar o menu" title="Mostrar o menu" onClick={onShow}>
      <Icon name="panelLeft" size={18} />
    </button>
  );
}

export function Sidebar({ view, onNavigate, activeCount, download, narrow, health, theme, onToggleTheme, mode, onToggleCompact, onHide, toggleRef }: Props) {
  const compact = mode === "compact";
  const hidden = mode === "hidden";
  // o que falta instalar (vazio: nada); só de ícones, a mensagem vai no título e no nome do link
  const missing = !health ? "" : !health.dependencies.ffmpeg ? "ffmpeg não encontrado" : !health.dependencies.js_runtime ? "Instale Deno ou Node.js 20+" : "";
  const missingName = compact ? `${missing}. Ver como instalar` : undefined;
  const { total: waiting } = useReview();
  return (
    <aside className="sidebar glass pane" aria-label="Navegação" inert={hidden}>
      <div className="side-inner">
      <div className="brand">
        <Logo />
        <span className="brand-name">TrackPort</span>
        {/* na janela estreita o menu já é só de ícones: não há o que recolher nem esconder */}
        {!narrow && (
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
        )}
      </div>

      {/* sem o botão de recolher, é para cá que o foco volta quando o menu escondido reaparece */}
      <button
        ref={narrow ? toggleRef : undefined}
        type="button"
        className="side-search"
        aria-label={compact ? "Buscar" : undefined}
        title={compact ? "Buscar" : undefined}
        onClick={openPalette}
      >
        <Icon name="search" size={18} />
        <span className="side-search-label">Buscar</span>
        {!ANDROID && <kbd className="kbd">Ctrl K</kbd>}
      </button>

      <nav className="nav">
        {NAV.map((item) => (
          <motion.button
            key={item.view}
            type="button"
            className="nav-item"
            aria-current={view === item.view ? "page" : undefined}
            aria-label={compact ? navName(item, activeCount, waiting, download) : undefined}
            title={compact ? item.label : undefined}
            onClick={() => onNavigate(item.view)}
            whileTap={{ scale: 0.97 }}
          >
            <ActiveMark on={view === item.view} layoutId="nav-active" className="nav-active" radius={12} />
            <Icon name={item.icon} />
            <span className="nav-label">{item.label}</span>
            {item.view === "downloads" && download && <NavProgress {...download} />}
            {item.view === "downloads" && !download && activeCount > 0 && (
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
      </nav>

      <SidebarPlaylists view={view} onNavigate={onNavigate} />

      <div className="sidebar-foot">
        {missing && (
          <div role="status">
            <a className="side-warn" href={HELP_URL} target="_blank" rel="noreferrer" aria-label={missingName} title={missingName}>
              <Icon name="alert" size={18} />
              {!compact && (
                <span>
                  {missing}
                  <u>Ver como instalar</u>
                </span>
              )}
            </a>
          </div>
        )}
        <div className="side-foot-row">
          <a
            className="side-help"
            href={HELP_URL}
            target="_blank"
            rel="noreferrer"
            aria-label={compact ? "Ajuda (abre em outra aba)" : undefined}
            title={compact ? "Ajuda" : undefined}
          >
            <Icon name="help" size={19} />
            <span className="side-help-label">Ajuda</span>
          </a>
          <div className="sidebar-theme">
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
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
