import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLibrary } from "../library";
import { usePlayer } from "../player";
import type { LibrarySong } from "../types";
import { Icon } from "./Icon";

interface MenuState {
  song: LibrarySong;
  x: number;
  y: number;
}

/**
 * Menu de uma música: clique direito na linha, ou o botão "⋯" (no celular, onde não há clique
 * direito). Tocar a seguir, adicionar à fila e favoritar.
 */
export function useSongMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const p = usePlayer();
  const lib = useLibrary();

  const openAt = useCallback((song: LibrarySong, x: number, y: number) => setMenu({ song, x, y }), []);
  const close = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [menu, close]);

  const fav = menu ? lib.favorites.has(menu.song.id) : false;
  const items = menu
    ? [
        { icon: "play" as const, label: "Tocar a seguir", run: () => p.playNext(menu.song) },
        { icon: "queue" as const, label: "Adicionar à fila", run: () => p.addToQueue(menu.song) },
        {
          icon: fav ? ("heartFill" as const) : ("heart" as const),
          label: fav ? "Tirar das favoritas" : "Adicionar às favoritas",
          run: () => void lib.toggleFavorite(menu.song.id),
        },
      ]
    : [];

  // fica dentro da tela
  const left = menu ? Math.min(menu.x, window.innerWidth - 236) : 0;
  const top = menu ? Math.min(menu.y, window.innerHeight - 170) : 0;

  const element = createPortal(
    <AnimatePresence>
      {menu && (
        <motion.div className="song-menu-backdrop" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}>
          <motion.div
            className="song-menu glass"
            role="menu"
            aria-label={`Opções de ${menu.song.title}`}
            style={{ left, top }}
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <span className="song-menu-title small muted">{menu.song.title}</span>
            {items.map((it, i) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className="song-menu-item"
                autoFocus={i === 0}
                onClick={() => {
                  it.run();
                  close();
                }}
              >
                <Icon name={it.icon} size={15} /> {it.label}
              </button>
            ))}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );

  return { openAt, element };
}
