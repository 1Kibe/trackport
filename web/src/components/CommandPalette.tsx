// A busca única (Ctrl+K), só no computador: músicas, playlists, telas e ações numa janela por cima de
// tudo. O que aparece vem de paletteLogic.ts; aqui se desenha e se age.
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ANDROID } from "../android";
import { api } from "../api";
import { startsDownload } from "../dropLink";
import { FAVORITES, useLibrary } from "../library";
import { usePlayer } from "../player";
import { CLOSE_FULLSCREEN, layerOpen, OPEN_PALETTE } from "../shortcuts";
import type { Theme } from "../theme";
import { SongCover } from "../views/Library";
import { coverBackground } from "./covers";
import { Icon } from "./Icon";
import { requestLibraryQuery } from "./libraryFilter";
import { paletteResults, stepActive, type PaletteAction, type PaletteGroup, type PaletteItem, type PalettePlaylist } from "./paletteLogic";
import { pasteFromClipboard } from "./pasteLogic";
import type { View } from "./Sidebar";
import { useDialog } from "./useDialog";
import "./palette.css";

const LIST_ID = "palette-list";
const optionId = (index: number) => `palette-opt-${index}`;

/** O quadro à esquerda do item: capa da música, mosaico da playlist ou o ícone da tela e da ação. */
function Art({ item, theme }: { item: PaletteItem; theme: Theme }) {
  if (item.kind === "song") return <SongCover song={item.song} className="palette-cover" />;
  if (item.kind === "playlist") {
    if (item.name === FAVORITES) {
      return (
        <span className="palette-fav" aria-hidden="true">
          <Icon name="heartFill" size={18} />
        </span>
      );
    }
    // 2 ou 3 capas se repetem para o mosaico não ter buraco; sem nenhuma, o degradê de quem não tem capa
    const covers = item.covers.length ? item.covers : [coverBackground("0000", false)];
    const tiles = covers.length > 1 ? Array.from({ length: 4 }, (_, i) => covers[i % covers.length]) : covers;
    return (
      <span className={`palette-mosaic${tiles.length === 1 ? " palette-one" : ""}`} aria-hidden="true">
        {tiles.map((c, i) => (
          <i key={i} style={{ background: c }} />
        ))}
      </span>
    );
  }
  // "Trocar o tema" mostra para onde vai
  const icon = item.kind === "action" && item.action === "theme" ? (theme === "dark" ? "sun" : "moon") : item.icon;
  return (
    <span className="palette-icon" aria-hidden="true">
      <Icon name={icon} size={18} />
    </span>
  );
}

interface ViewProps {
  query: string;
  groups: PaletteGroup[];
  /** posição da opção ativa, contando todos os grupos */
  active: number;
  error: string;
  theme: Theme;
  onQuery: (q: string) => void;
  onKeyDown: (e: KeyboardEvent) => void;
  onPick: (item: PaletteItem) => void;
  onHover: (index: number) => void;
}

/** O conteúdo da janela, sem o portal (os testes renderizam só ele). O foco fica sempre no campo. */
export function PaletteView({ query, groups, active, error, theme, onQuery, onKeyDown, onPick, onHover }: ViewProps) {
  const list = useRef<HTMLDivElement>(null);
  const items = groups.flatMap((g) => g.items);

  // com o mouse a opção já está sob o ponteiro: rolar ali faria a lista andar sozinha
  const byMouse = useRef(false);
  // a opção ativa rola para a vista; na primeira, a lista volta ao topo (e o título do grupo aparece)
  useEffect(() => {
    const el = list.current;
    if (!el || byMouse.current) return;
    if (active === 0) el.scrollTop = 0;
    else el.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, query]);

  return (
    <>
      <div className="palette-field">
        <Icon name="search" />
        <input
          type="text"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={LIST_ID}
          aria-activedescendant={items[active] ? optionId(active) : undefined}
          aria-autocomplete="list"
          aria-label="Buscar músicas, playlists, telas e ações"
          placeholder="Buscar"
          autoComplete="off"
          spellCheck={false}
          data-autofocus
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            byMouse.current = false;
            onKeyDown(e);
          }}
        />
      </div>
      <div ref={list} className="palette-list" id={LIST_ID} role="listbox" aria-label="Resultados">
        {groups.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`palette-group-${group.id}`}>
            <div className="palette-group-title" id={`palette-group-${group.id}`}>
              {group.title}
            </div>
            {group.items.map((item) => {
              const at = items.indexOf(item);
              return (
                <div
                  key={item.key}
                  id={optionId(at)}
                  className="palette-item"
                  role="option"
                  aria-selected={at === active}
                  onMouseMove={() => {
                    byMouse.current = true;
                    onHover(at);
                  }}
                  onClick={() => onPick(item)}
                >
                  <Art item={item} theme={theme} />
                  <span className="palette-text">
                    <span className="palette-label">{item.label}</span>
                    {"sub" in item && <span className="palette-sub">{item.sub}</span>}
                  </span>
                  {at === active && item.kind === "song" && <span className="kbd">Enter toca</span>}
                  {at === active && item.kind === "filter" && <span className="kbd">Enter filtra</span>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {/* sempre montado: o leitor de tela só anuncia o que muda num `status` que já estava na tela */}
      <p className="palette-empty" role="status">
        {items.length === 0 ? "Nada encontrado." : ""}
      </p>
      {error && (
        <p className="palette-error" role="alert">
          {error}
        </p>
      )}
      {!ANDROID && (
        <div className="palette-foot">
          <span>
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> navegar
          </span>
          <span>
            <span className="kbd">Enter</span> abrir
          </span>
          <span>
            <span className="kbd">Esc</span> fechar
          </span>
        </div>
      )}
    </>
  );
}

interface Props {
  /** a tela de agora: na Biblioteca, "Filtrar a lista" vem antes de tudo */
  view: View;
  local: boolean;
  theme: Theme;
  onNavigate: (v: View) => void;
  onToggleTheme: (origin: HTMLElement | null) => void;
  /** o que veio da área de transferência; "" só pede o campo de link */
  onPaste: (text: string) => void;
}

interface DialogProps extends Props {
  opener: HTMLElement | null;
  /** fecha; `then` roda depois, com a janela já desmontada */
  onClose: (then?: () => void) => void;
}

function PaletteDialog({ opener, onClose, view, local, theme, onNavigate, onToggleTheme, onPaste }: DialogProps) {
  const { data, byId, open, setOpen, songsOf } = useLibrary();
  const { playList } = usePlayer();
  const panel = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  useDialog(panel, () => onClose(), opener);

  // a pasta responde depois: se a busca já fechou, a resposta não mexe em outra que tenha aberto
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const songs = useMemo(() => data?.songs ?? [], [data]);
  const playlists = useMemo<PalettePlaylist[]>(() => {
    if (!data) return [];
    const covers = (ids: string[]) => ids.slice(0, 4).map((id) => coverBackground(id, !!byId.get(id)?.has_cover));
    const folders = data.playlists.map((p) => ({ name: p.name, label: p.name, count: p.songs.length, covers: covers(p.songs) }));
    if (!data.favorites.length) return folders;
    return [{ name: FAVORITES, label: "Favoritas", count: data.favorites.length, covers: covers(data.favorites) }, ...folders];
  }, [data, byId]);
  const folder = local && !ANDROID;
  // a lista que a Biblioteca mostra (de outra tela, ela volta na playlist que estava aberta)
  const filter = useMemo(() => {
    const where = !open ? "Na lista da Biblioteca" : open === FAVORITES ? "Nas Favoritas" : `Na playlist ${open}`;
    return { songs: open ? songsOf(open) : songs, where, first: view === "biblioteca" };
  }, [view, open, songsOf, songs]);
  const groups = useMemo(() => paletteResults(query, { songs, playlists, folder, filter }), [query, songs, playlists, folder, filter]);
  const items = groups.flatMap((g) => g.items);
  // a biblioteca pode ser relida com a busca aberta e a lista encolher
  const index = Math.min(active, Math.max(items.length - 1, 0));

  /** fecha e vai para outro lugar do app, saindo antes do Tocando agora */
  const leave = (go: () => void) =>
    onClose(() => {
      window.dispatchEvent(new Event(CLOSE_FULLSCREEN));
      go();
    });

  function act(action: PaletteAction) {
    if (action === "theme") return onClose(() => onToggleTheme(null));
    if (action === "folder") {
      setError("");
      return void api.openLibrary().then(
        () => shown.current && onClose(),
        (e) => setError(e instanceof Error ? e.message : String(e)),
      );
    }
    // a área de transferência é lida ainda no gesto; o texto chega depois
    const got = pasteFromClipboard(() => navigator.clipboard.readText());
    leave(() => void got.then((t) => onPaste(t && startsDownload(t) ? t : "")));
  }

  function run(item: PaletteItem) {
    switch (item.kind) {
      case "filter":
        // a lista da Biblioteca fica só com o que a busca acha (na playlist aberta, se houver)
        return leave(() => {
          requestLibraryQuery(item.query);
          onNavigate("biblioteca");
        });
      case "song":
        // no próprio gesto, que é o que libera o áudio
        playList(songs, songs.findIndex((s) => s.id === item.song.id), "Todas as músicas");
        return onClose();
      case "playlist":
        return leave(() => {
          setOpen(item.name);
          onNavigate("biblioteca");
        });
      case "screen":
        return leave(() => onNavigate(item.view));
      case "action":
        return act(item.action);
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (!e.repeat) onClose(); // segurar o atalho não fecha o que acabou de abrir
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      setActive(stepActive(index, e.key === "ArrowDown" ? 1 : -1, items.length));
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing && items[index]) {
      e.preventDefault();
      if (!e.repeat) run(items[index]);
    }
  }

  return createPortal(
    // no `mousedown`: selecionar o texto do campo e soltar fora da janela não a fecha
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      {/* clicar na lista ou no rodapé não tira o foco do campo, que é quem ouve as setas e o Enter */}
      <div
        ref={panel}
        className="palette glass"
        role="dialog"
        aria-modal="true"
        aria-label="Busca"
        onMouseDown={(e) => {
          if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
        }}
      >
        <PaletteView
          query={query}
          groups={groups}
          active={index}
          error={error}
          theme={theme}
          onQuery={(q) => {
            setQuery(q);
            setActive(0);
            setError("");
          }}
          onKeyDown={onKeyDown}
          onPick={run}
          onHover={setActive}
        />
      </div>
    </div>,
    document.body,
  );
}

/** Ouve o pedido de abrir (`OPEN_PALETTE`) e roda o que a escolha deixou para depois de a janela sair. */
export function CommandPalette(props: Props) {
  const [from, setFrom] = useState<{ opener: HTMLElement | null } | null>(null);
  const open = useRef(false);
  const after = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      e.preventDefault(); // mesmo sem abrir, o atalho é do app e não vai para o navegador
      if (open.current || layerOpen()) return; // já aberta, ou há janela ou menu por cima
      open.current = true;
      const el = document.activeElement;
      setFrom({ opener: el instanceof HTMLElement && el !== document.body ? el : null });
    };
    window.addEventListener(OPEN_PALETTE, onOpen);
    return () => window.removeEventListener(OPEN_PALETTE, onOpen);
  }, []);

  // os efeitos de saída da janela rodam antes deste: o foco já voltou e a página já não está inerte
  useEffect(() => {
    if (from) return;
    const then = after.current;
    after.current = null;
    then?.();
  }, [from]);

  const close = useCallback((then?: () => void) => {
    open.current = false;
    after.current = then ?? null;
    setFrom(null);
  }, []);

  return from && <PaletteDialog {...props} opener={from.opener} onClose={close} />;
}
