import { AnimatePresence, motion } from "motion/react";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../library";
import { EASE_OUT, reducedMotion } from "../motion/tokens";
import { coverUrl, usePlayer } from "../player";
import { useReview } from "../review/context";
import type { LibrarySong } from "../types";
import { Icon, type IconName } from "./Icon";
import { PlaylistPicker } from "./PlaylistPicker";
import { usePhone } from "./phone";
import { usePlaylistEdit } from "./playlistEdit";
import { Sheet } from "./Sheet";
import { showTopNotice } from "./topNotice";
import { COVERS } from "./TrackList";

interface MenuState {
  song: LibrarySong;
  x: number;
  y: number;
  /** o botão que abriu o menu: o foco volta a ele quando a janela de Trocar áudio ou Detalhes fecha */
  opener: HTMLElement | null;
}

export interface SongMenuItem {
  icon: IconName;
  label: string;
  run: () => void;
  /** abre outra tela dentro do próprio menu, que continua aberto */
  more?: boolean;
}

interface ItemDeps {
  song: LibrarySong;
  fav: boolean;
  canSwap: boolean;
  playNext: (song: LibrarySong) => void;
  addToQueue: (song: LibrarySong) => void;
  toggleFavorite: (id: string) => void;
  openPlaylists: () => void;
  /** só na playlist aberta, para a música que a pessoa pôs nela */
  removeFromPlaylist?: () => void;
  openSwap: (song: { id: string; title: string; artist: string }) => void;
  openDetails: (id: string) => void;
}

/** As ações do menu de uma música (as mesmas no menu flutuante do desktop e na folha do celular). */
export function songMenuItems(d: ItemDeps): SongMenuItem[] {
  const { song } = d;
  return [
    { icon: "play", label: "Tocar a seguir", run: () => d.playNext(song) },
    { icon: "queue", label: "Adicionar à fila", run: () => d.addToQueue(song) },
    {
      icon: d.fav ? "heartFill" : "heart",
      label: d.fav ? "Tirar das favoritas" : "Adicionar às favoritas",
      run: () => d.toggleFavorite(song.id),
    },
    { icon: "plus", label: "Adicionar a uma playlist", run: d.openPlaylists, more: true },
    ...(d.removeFromPlaylist ? [{ icon: "close" as const, label: "Tirar desta playlist", run: d.removeFromPlaylist }] : []),
    ...(d.canSwap ? [{ icon: "repeat" as const, label: "Trocar áudio", run: () => d.openSwap({ id: song.id, title: song.title, artist: song.artist }) }] : []),
    { icon: "info", label: "Detalhes", run: () => d.openDetails(song.id) },
  ];
}

/**
 * Onde o menu do desktop abre: no ponto pedido, sem passar das bordas da janela. As medidas são as do
 * desk.css: 260 px de largura, o nome em cima e linhas de 38 px.
 */
export function menuSpot(x: number, y: number, rows: number, view = { w: window.innerWidth, h: window.innerHeight }) {
  return {
    left: Math.max(8, Math.min(x, view.w - 260 - 8)),
    top: Math.max(8, Math.min(y, view.h - (48 + rows * 38) - 8)),
  };
}

/** As ações em linhas de 52 px, dentro da folha. */
export function SongMenuList({ items, onPick }: { items: SongMenuItem[]; onPick: (it: SongMenuItem) => void }) {
  return (
    <div role="menu">
      {items.map((it, i) => (
        <button key={it.label} type="button" role="menuitem" className="sheet-op" data-autofocus={i === 0 ? "" : undefined} onClick={() => onPick(it)}>
          <Icon name={it.icon} size={22} /> {it.label}
          {it.more && <Icon name="chevronRight" size={18} className="item-more" />}
        </button>
      ))}
    </div>
  );
}

/** As duas telas do menu (as opções e as playlists): a nova entra do lado para onde se foi. */
function MenuScreen({ screen, children }: { screen: "menu" | "playlists"; children: ReactNode }) {
  const [start] = useState(screen);
  const moved = useRef(false);
  if (screen !== start) moved.current = true;
  const from = reducedMotion() ? 0 : screen === "playlists" ? 18 : -18;
  return (
    <motion.div
      key={screen}
      className="menu-screen"
      initial={moved.current ? { opacity: 0, x: from } : false}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.22, ease: EASE_OUT } }}
    >
      {children}
    </motion.div>
  );
}

function SheetCover({ song }: { song: LibrarySong }) {
  const [broken, setBroken] = useState(false);
  if (song.has_cover && !broken) return <img className="sheet-cover" src={coverUrl(song.id)} alt="" onError={() => setBroken(true)} />;
  const [a, b] = COVERS[parseInt(song.id.slice(0, 4), 16) % COVERS.length];
  return <span className="sheet-cover" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} aria-hidden="true" />;
}

/**
 * Menu de uma música: clique direito na linha, ou o botão "⋯" (no celular, onde não há clique
 * direito). Tocar a seguir, adicionar à fila, favoritar e pôr numa playlist. `playlist`: a que está aberta
 * na tela.
 */
export function useSongMenu(playlist?: string) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [picking, setPicking] = useState(false); // a lista de playlists no lugar das opções
  const p = usePlayer();
  const lib = useLibrary();
  const review = useReview();
  const edit = usePlaylistEdit();
  const phone = usePhone();
  // a música do último menu: a folha ainda a mostra enquanto desce
  const last = useRef<MenuState | null>(null);
  if (menu) last.current = menu;

  const openAt = useCallback(
    (song: LibrarySong, x: number, y: number) => {
      setPicking(false);
      setMenu({ song, x, y, opener: document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null });
    },
    [],
  );
  const close = useCallback(() => setMenu(null), []);

  useEffect(() => {
    // no celular o Esc é da folha (useDialog), e a barra de endereço dispara resize ao rolar: a folha não fecha por isso
    if (!menu || phone) return;
    // ouvido na captura e consumido: o que está por baixo (Tocando agora) não fecha junto
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
    };
  }, [menu, close, phone]);

  const shown = menu ?? last.current;
  const mine = !!shown && !!playlist && !!lib.playlist(playlist)?.mine?.includes(shown.song.id);
  const items = shown
    ? songMenuItems({
        song: shown.song,
        fav: lib.favorites.has(shown.song.id),
        canSwap: review.canSwap,
        // no celular o menu fecha na hora: o aviso no topo confirma (o mesmo do arraste para a direita)
        playNext: (song) => {
          p.playNext(song);
          showTopNotice(`A seguir: ${song.title}`);
        },
        addToQueue: (song) => {
          p.addToQueue(song);
          showTopNotice(`Na fila: ${song.title}`);
        },
        toggleFavorite: (id) => void lib.toggleFavorite(id),
        openPlaylists: () => setPicking(true),
        removeFromPlaylist: mine && playlist ? () => void edit.remove(shown.song, playlist) : undefined,
        openSwap: (song) => review.openSwap(song, shown.opener),
        openDetails: (id) => review.openDetails(id, shown.opener),
      })
    : [];

  // fica dentro da tela (no celular é a folha, sem posição)
  const spot = menu && !phone ? menuSpot(menu.x, menu.y, items.length) : { left: 0, top: 0 };

  const run = (it: SongMenuItem) => {
    it.run();
    if (!it.more) close();
  };
  const picker = shown && (
    <PlaylistPicker
      song={shown.song}
      onBack={phone ? undefined : () => setPicking(false)}
      onPick={(name) => {
        close();
        void edit.addOrWarn(shown.song, { playlist: name });
      }}
      onCreate={async (name) => {
        const error = await edit.add(shown.song, { new_playlist: name });
        if (!error) close();
        return error;
      }}
    />
  );

  const sheet = (
    <Sheet
      id="song-menu"
      open={!!menu}
      onClose={close}
      title={picking ? "Adicionar a uma playlist" : shown?.song.title}
      sub={picking ? shown?.song.title : undefined}
      opener={shown?.opener}
      art={shown && <SheetCover song={shown.song} />}
    >
      <MenuScreen screen={picking ? "playlists" : "menu"}>{picking ? picker : <SongMenuList items={items} onPick={run} />}</MenuScreen>
    </Sheet>
  );
  const element = phone ? sheet : createPortal(
    <AnimatePresence>
      {menu && (
        <motion.div className="song-menu-backdrop" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
          <motion.div
            className="song-menu glass"
            role={picking ? "dialog" : "menu"}
            aria-label={picking ? `Adicionar ${menu.song.title} a uma playlist` : `Opções de ${menu.song.title}`}
            style={{ ...spot, "--rows": items.length } as CSSProperties}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <MenuScreen screen={picking ? "playlists" : "menu"}>
              {picking ? (
                picker
              ) : (
                <>
                  <span className="song-menu-title small muted">{menu.song.title}</span>
                  {items.map((it, i) => (
                    <button key={it.label} type="button" role="menuitem" className="song-menu-item" autoFocus={i === 0} aria-haspopup={it.more ? "dialog" : undefined} onClick={() => run(it)}>
                      <Icon name={it.icon} size={15} /> {it.label}
                      {it.more && <Icon name="chevronRight" size={15} className="item-more" />}
                    </button>
                  ))}
                </>
              )}
            </MenuScreen>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );

  return { openAt, element };
}
