// Lógica pura da janela Conferir (trocar o áudio de várias músicas): quais músicas entram, as escolhas
// de cada uma, o contador, a navegação e o que carregar. Sem React: testada em batch.test.ts.
import type { ReviewOption, Suspect } from "../types";

/** A conferência da playlist entrega no máximo 50 músicas de cada vez. */
export const BATCH_MAX = 50;

/** Uma música da janela, com a duração da origem que veio da conferência (nunca outra). */
export interface BatchSong {
  id: string;
  title: string;
  artist: string;
  sourceDuration: number;
  fileDuration: number;
}

/** O áudio novo escolhido para uma música: o que o resumo mostra antes de confirmar. */
export interface Pick {
  videoId: string;
  title: string;
  channel: string;
  duration: number;
  diff: number | null;
}
export type Picks = Record<string, Pick>;

export function songsFromSuspects(suspects: Suspect[]): BatchSong[] {
  const seen = new Set<string>();
  const out: BatchSong[] = [];
  for (const s of suspects) {
    if (seen.has(s.song_id)) continue;
    seen.add(s.song_id);
    out.push({ id: s.song_id, title: s.title, artist: s.artist, sourceDuration: s.source_duration, fileDuration: s.file_duration });
    if (out.length === BATCH_MAX) break;
  }
  return out;
}

/** Com o limite cheio, pode haver mais músicas do que as mostradas. */
export const moreMayExist = (count: number) => count >= BATCH_MAX;

// ───────────── escolhas ─────────────

export const pickFromOption = (o: ReviewOption): Pick => ({
  videoId: o.video_id,
  title: o.title,
  channel: o.channel,
  duration: o.duration,
  diff: o.diff,
});

/** Guarda (ou, com null, tira) a escolha de uma música, sem mexer nas outras nem no objeto antigo. */
export function setPick(picks: Picks, songId: string, pick: Pick | null): Picks {
  const { [songId]: _old, ...rest } = picks;
  return pick ? { ...rest, [songId]: pick } : rest;
}

/** As músicas que ainda estão na janela (as que saíram, por "Está certa", ficam de fora). */
export const withoutSongs = (songs: BatchSong[], gone: ReadonlySet<string>) => songs.filter((s) => !gone.has(s.id));

/** Quantas das músicas que sobram têm escolha. */
export const pickCount = (picks: Picks, songs: BatchSong[]) => songs.filter((s) => picks[s.id]).length;

/** "3 escolhidas de 13". */
export const counterLabel = (picked: number, total: number) => `${picked} ${picked === 1 ? "escolhida" : "escolhidas"} de ${total}`;

/** O resumo da revisão: só as escolhidas, na ordem da lista. */
export function reviewList(songs: BatchSong[], picks: Picks): { song: BatchSong; pick: Pick }[] {
  return songs.flatMap((song) => (picks[song.id] ? [{ song, pick: picks[song.id] }] : []));
}

/** Fechar a janela pergunta antes de descartar, mas só se há escolhas que ainda não foram confirmadas. */
export const needsConfirmClose = (picks: Picks, songs: BatchSong[]) => pickCount(picks, songs) > 0;

// ───────────── navegação ─────────────

/** A música vizinha (dir: 1 próxima, -1 anterior); null nas pontas. */
export function stepTarget(order: string[], activeId: string | null, dir: 1 | -1): string | null {
  const at = activeId ? order.indexOf(activeId) : -1;
  if (at < 0) return null;
  return order[at + dir] ?? null;
}

export function edges(order: string[], activeId: string | null): { first: boolean; last: boolean } {
  const at = activeId ? order.indexOf(activeId) : -1;
  return { first: at <= 0, last: at < 0 || at === order.length - 1 };
}

/** Quem fica ativa quando `id` sai da lista: a que ocupa o lugar dela; na última, a anterior. */
export function afterRemoval(order: string[], id: string): string | null {
  const at = order.indexOf(id);
  if (at < 0) return order[0] ?? null;
  return order[at + 1] ?? order[at - 1] ?? null;
}

// ───────────── opções carregadas aos poucos ─────────────

export type LoadState = "loading" | "ok" | "error";

/** O que carregar agora: a música aberta e só a próxima. O que já carregou, carrega ou falhou não volta
 * sozinho (a falha mostra "Tentar de novo" só naquela música). */
export function idsToLoad(order: string[], activeId: string | null, state: Record<string, LoadState | undefined>): string[] {
  const at = activeId ? order.indexOf(activeId) : -1;
  if (at < 0) return [];
  return order.slice(at, at + 2).filter((id) => state[id] === undefined);
}

/** O servidor perdeu a duração da origem (reiniciou) se a que ele devolve não é a que a conferência trouxe. */
export function needsRecheck(saved: number, server: number): boolean {
  return !(server > 0) || Math.abs(server - saved) > 1;
}
