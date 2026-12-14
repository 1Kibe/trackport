// Biblioteca compartilhada entre as telas: a tela Biblioteca, a barra lateral (playlists e
// favoritas), o menu de cada música e os Downloads (tocar a faixa recém-baixada).
import { createContext, type Dispatch, type ReactNode, type SetStateAction, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Library, LibraryPlaylist, LibraryStats, LibrarySong } from "./types";

/** Playlist virtual com as músicas favoritas (não é uma pasta). */
export const FAVORITES = "__favoritas__";

/** As mesmas favoritas, na mesma ordem: a resposta do servidor que só confirma o que já está na tela. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

interface LibraryState {
  data: Library | null;
  error: string;
  byId: Map<string, LibrarySong>;
  favorites: Set<string>;
  stats: LibraryStats | null;
  /** playlist aberta na tela Biblioteca (nome da pasta ou FAVORITES) */
  open: string | null;
  setOpen: Dispatch<SetStateAction<string | null>>;
  reload: () => Promise<void>;
  reloadStats: () => Promise<void>;
  toggleFavorite: (id: string) => Promise<void>;
  songsOf: (name: string) => LibrarySong[];
  playlist: (name: string) => LibraryPlaylist | undefined;
  /** música da biblioteca pelo nome do arquivo (os Downloads só sabem o arquivo) */
  byFile: (file: string) => LibrarySong | undefined;
}

const Ctx = createContext<LibraryState | null>(null);

export function LibraryProvider({ finished, children }: { finished: number; children: ReactNode }) {
  const [data, setData] = useState<Library | null>(null);
  const [error, setError] = useState("");
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await api.library());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui ler a pasta das músicas.");
    }
  }, []);

  const reloadStats = useCallback(async () => {
    try {
      setStats(await api.stats());
    } catch {
      /* sem estatísticas: as abas ficam vazias */
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, finished]);

  // favoritar troca só `data.favorites`: os índices das músicas continuam os mesmos (sem remontar a cada coração)
  const songs = data?.songs;
  const byId = useMemo(() => new Map((songs ?? []).map((s) => [s.id, s])), [songs]);
  const fileIndex = useMemo(() => new Map((songs ?? []).map((s) => [s.file, s])), [songs]);
  const favoriteIds = data?.favorites;
  const favorites = useMemo(() => new Set(favoriteIds ?? []), [favoriteIds]);

  const toggleFavorite = useCallback(
    async (id: string) => {
      const on = !favorites.has(id);
      // atualiza na hora e confirma com o servidor
      setData((d) => (d ? { ...d, favorites: on ? [id, ...d.favorites] : d.favorites.filter((f) => f !== id) } : d));
      try {
        const res = await api.favorite(id, on);
        // a confirmação igual ao que já está na tela não redesenha a biblioteca de novo
        setData((d) => (d && !sameIds(d.favorites, res.favorites) ? { ...d, favorites: res.favorites } : d));
      } catch {
        void reload();
      }
    },
    [favorites, reload],
  );

  const songsOf = useCallback(
    (name: string) => {
      const ids = name === FAVORITES ? (data?.favorites ?? []) : (data?.playlists.find((p) => p.name === name)?.songs ?? []);
      return ids.map((id) => byId.get(id)).filter((s): s is LibrarySong => !!s);
    },
    [data, byId],
  );

  const playlist = useCallback((name: string) => data?.playlists.find((p) => p.name === name), [data]);
  const byFile = useCallback((file: string) => fileIndex.get(file.split(/[\\/]/).pop() ?? file), [fileIndex]);

  const value = useMemo<LibraryState>(
    () => ({ data, error, byId, favorites, stats, open, setOpen, reload, reloadStats, toggleFavorite, songsOf, playlist, byFile }),
    [data, error, byId, favorites, stats, open, reload, reloadStats, toggleFavorite, songsOf, playlist, byFile],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLibrary(): LibraryState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useLibrary fora do LibraryProvider");
  return c;
}
