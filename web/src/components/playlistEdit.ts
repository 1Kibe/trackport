import { useCallback } from "react";
import { api } from "../api";
import { useLibrary } from "../library";
import type { LibrarySong } from "../types";
import { apiMessage } from "./AudioOptions";
import { showUndo } from "./undo";

type Dest = { playlist: string } | { new_playlist: string };

function warn(e: unknown) {
  showUndo({ text: apiMessage(e), tone: "danger" });
}

/**
 * Pôr e tirar músicas das playlists à mão, com o aviso e o Desfazer. `add` devolve o texto do erro (vazio se
 * deu certo): quem pede o nome da playlist mostra o erro junto do campo; os outros usam `addOrWarn`.
 */
export function usePlaylistEdit() {
  const { reload, setOpen } = useLibrary();

  const remove = useCallback(
    async (song: LibrarySong, playlist: string, undoing = false): Promise<void> => {
      try {
        const { gone } = await api.playlistRemove(song.id, playlist);
        if (gone) setOpen((cur) => (cur === playlist ? null : cur)); // a playlist aberta deixou de existir
        await reload();
        if (undoing) return;
        const back = () => void api.playlistAdd(song.id, gone ? { new_playlist: playlist } : { playlist }).then(reload, warn);
        showUndo({ text: `Tirada de ${playlist}`, undo: back });
      } catch (e) {
        warn(e);
      }
    },
    [reload, setOpen],
  );

  const add = useCallback(
    async (song: LibrarySong, dest: Dest): Promise<string> => {
      try {
        const { added, playlist } = await api.playlistAdd(song.id, dest);
        await reload();
        showUndo(added ? { text: `Adicionada a ${playlist}`, undo: () => void remove(song, playlist, true) } : { text: `Já está em ${playlist}` });
        return "";
      } catch (e) {
        return apiMessage(e);
      }
    },
    [reload, remove],
  );

  const addOrWarn = useCallback(
    async (song: LibrarySong, dest: Dest) => {
      const error = await add(song, dest);
      if (error) showUndo({ text: error, tone: "danger" });
    },
    [add],
  );

  return { add, addOrWarn, remove };
}
