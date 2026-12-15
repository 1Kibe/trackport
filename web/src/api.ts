import type {
  DeleteMode,
  DeletePlan,
  DeleteResult,
  Health,
  Job,
  Library,
  LibraryStats,
  LoudnessStatus,
  Lyrics,
  LyricsSource,
  PlaylistCheck,
  ReviewItem,
  ReviewOption,
  SaveDest,
  Settings,
  SongDetails,
  SwapOptions,
} from "./types";
import type { PreviewSnap } from "./preview/controller";
import { audioService } from "./review/logic";
import type { DownloadResponse, RefreshState } from "./refresh/logic";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** código estável da resposta (private_playlist, liked_needs_list, invalid_link, busy...); vazio sem código */
    readonly code = "",
    /** o corpo da resposta de erro (excluir playlist: o plano novo, quando a playlist mudou) */
    readonly data?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError("Não consegui falar com o TrackPort.", 0);
  }
  if (!res.ok) {
    // 422 sem texto: a validação padrão do servidor (campo longo demais, por exemplo) devolve uma lista
    let detail = res.status === 422 ? "Pedido inválido" : `Erro ${res.status}`;
    let code = "";
    let data: unknown;
    try {
      const body = await res.json();
      data = body;
      if (typeof body?.detail === "string") detail = body.detail;
      if (typeof body?.code === "string") code = body.code;
    } catch {
      /* resposta sem JSON */
    }
    throw new ApiError(detail, res.status, code, data);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
  health: () => request<Health>("/api/health"),
  settings: () => request<Settings>("/api/settings"),
  /** `dest`: onde guardar, só para link de uma música */
  createJob: (link: string, removeMissing = false, dest?: SaveDest) =>
    request<Job>("/api/jobs", { method: "POST", body: JSON.stringify({ link, remove_missing: removeMissing, ...dest }) }),
  /** põe uma música da biblioteca numa playlist que existe ou numa nova; `added` falso: já estava lá */
  playlistAdd: (song_id: string, dest: { playlist: string } | { new_playlist: string }) =>
    request<{ playlist: string; added: boolean; created: boolean }>("/api/playlists/add", { method: "POST", body: JSON.stringify({ song_id, ...dest }) }),
  /** tira uma música posta à mão; `gone`: era a única, e a playlist feita à mão deixou de existir */
  playlistRemove: (song_id: string, playlist: string) =>
    request<{ ok: boolean; gone: boolean }>("/api/playlists/remove", { method: "POST", body: JSON.stringify({ song_id, playlist }) }),
  checkPlaylist: (target: { link: string } | { playlist: string }) =>
    request<PlaylistCheck>("/api/playlists/check", { method: "POST", body: JSON.stringify(target) }),
  /** lista colada: o servidor lê só os ids das músicas e nunca devolve o texto */
  createList: (name: string, text: string, update = false) =>
    request<Job>("/api/lists", { method: "POST", body: JSON.stringify({ name, text, update }) }),
  /** outro job com a mesma lista, para as músicas que não deu para ler */
  retryList: (id: string) => request<Job>(`/api/jobs/${id}/retry`, { method: "POST" }),
  /** tira da playlist as músicas que saíram da lista (continuam em Todas as músicas) */
  removeMissing: (id: string) => request<{ removed: number; job: Job }>(`/api/jobs/${id}/remove-missing`, { method: "POST" }),
  pause: (id: string) => request<Job>(`/api/jobs/${id}/pause`, { method: "POST" }),
  resume: (id: string) => request<Job>(`/api/jobs/${id}/resume`, { method: "POST" }),
  cancel: (id: string) => request<{ ok: boolean }>(`/api/jobs/${id}/cancel`, { method: "POST" }),
  remove: (id: string) => request<void>(`/api/jobs/${id}`, { method: "DELETE" }),
  openFolder: (id: string) => request<{ ok: boolean }>(`/api/jobs/${id}/open-folder`, { method: "POST" }),
  setOutputDir: (path: string | null) =>
    request<Settings>("/api/settings/output-dir", { method: "PUT", body: JSON.stringify({ path }) }),
  pickFolder: () => request<{ path: string | null }>("/api/settings/pick-folder", { method: "POST" }),
  library: () => request<Library>("/api/library"),
  played: (id: string) => request<{ ok: boolean }>("/api/library/played", { method: "POST", body: JSON.stringify({ id }) }),
  stats: () => request<LibraryStats>("/api/library/stats"),
  favorite: (id: string, on: boolean) =>
    request<{ favorites: string[] }>(`/api/library/favorites/${id}`, { method: on ? "PUT" : "DELETE" }),
  lyrics: (id: string) => request<Lyrics>(`/api/library/lyrics/${id}`),
  switchLyrics: (id: string, source: LyricsSource, replace = false) =>
    request<Lyrics>(`/api/library/lyrics/${id}/source`, { method: "POST", body: JSON.stringify({ source, replace }) }),
  loudness: () => request<LoudnessStatus>("/api/library/loudness"),
  analyzeLoudness: () => request<LoudnessStatus>("/api/library/loudness", { method: "POST" }),
  openLibrary: (playlist?: string) =>
    request<{ ok: boolean }>("/api/library/open", { method: "POST", body: JSON.stringify({ playlist: playlist ?? null }) }),
  review: () => request<{ items: ReviewItem[] }>("/api/review"),
  /** o serviço vai junto, pelo formato do id (o servidor confere os dois) */
  reviewChoose: (id: string, video_id: string) =>
    request<{ id: string; state: string }>(`/api/review/${id}/choose`, {
      method: "POST",
      body: JSON.stringify({ video_id, service: audioService(video_id) }),
    }),
  reviewSearch: (id: string, query: string) =>
    request<{ candidates: ReviewOption[] }>(`/api/review/${id}/search`, { method: "POST", body: JSON.stringify({ query }) }),
  reviewLink: (id: string, link: string) =>
    request<{ candidate: ReviewOption }>(`/api/review/${id}/link`, { method: "POST", body: JSON.stringify({ link }) }),
  /** tira o resultado de uma troca (e a pendência só se a pessoa desistir); nunca apaga música */
  reviewDiscard: (id: string) => request<void>(`/api/review/${id}`, { method: "DELETE" }),
  /** a pessoa desistiu desta música: nenhum download pergunta por ela de novo */
  reviewIgnore: (id: string) => request<{ id: string }>(`/api/review/${id}/ignore`, { method: "POST" }),
  /** volta atrás: ela espera a escolha do áudio de novo */
  reviewRestore: (id: string) => request<{ id: string }>(`/api/review/${id}/restore`, { method: "POST" }),
  songDetails: (id: string) => request<SongDetails>(`/api/library/song/${id}`),
  /** segundos mudos no começo e no fim da música (null: não deu para medir), para o crossfade */
  songEdges: (id: string) => request<{ head: number | null; tail: number | null }>(`/api/library/edges/${id}`),
  swapOptions: (id: string) => request<SwapOptions>(`/api/library/song/${id}/audio`),
  swapSearch: (id: string, query: string) =>
    request<{ candidates: ReviewOption[] }>(`/api/library/song/${id}/audio/search`, { method: "POST", body: JSON.stringify({ query }) }),
  swapLink: (id: string, link: string) =>
    request<{ candidate: ReviewOption }>(`/api/library/song/${id}/audio/link`, { method: "POST", body: JSON.stringify({ link }) }),
  swapChoose: (id: string, video_id: string) =>
    request<{ id: string; state: string }>(`/api/library/song/${id}/audio/choose`, {
      method: "POST",
      body: JSON.stringify({ video_id, service: audioService(video_id) }),
    }),
  /** "Está certa": guarda que a duração diferente é esperada; nunca troca nada */
  confirmAudio: (id: string) => request<{ ok: boolean }>(`/api/library/song/${id}/audio/confirm`, { method: "POST" }),
  /** Ouvir na janela (só neste computador): prepara uma prévia de uma opção que o servidor já mostrou */
  previewStart: (kind: "swap" | "review", id: string, video_id: string) =>
    request<PreviewSnap>("/api/preview", { method: "POST", body: JSON.stringify({ kind, id, video_id, service: audioService(video_id) }) }),
  previewStatus: (id: string) => request<PreviewSnap>(`/api/preview/${id}`),
  previewCancel: (id: string) => request<{ cancelled: boolean }>(`/api/preview/${id}`, { method: "DELETE" }),
  /** fila de escolhas e trocas (só neste computador) */
  reviewCancelQueued: () => request<{ cancelled: number }>("/api/review/cancel-queued", { method: "POST" }),
  reviewClear: () => request<{ cleared: number }>("/api/review/clear", { method: "POST" }),
  reviewRetry: (id: string) => request<{ id: string; state: string }>(`/api/review/${id}/retry`, { method: "POST" }),
  /** Atualizar tudo (só neste computador): lê uma playlist por vez e não baixa nada até a confirmação */
  refreshState: () => request<RefreshState>("/api/refresh"),
  refreshStart: () => request<RefreshState>("/api/refresh", { method: "POST" }),
  refreshCancel: () => request<RefreshState>("/api/refresh/cancel", { method: "POST" }),
  refreshRetry: (name: string) => request<RefreshState>("/api/refresh/retry", { method: "POST", body: JSON.stringify({ name }) }),
  refreshDownload: (names: string[]) =>
    request<DownloadResponse>("/api/refresh/download", { method: "POST", body: JSON.stringify({ names }) }),
  openOldAudios: () => request<{ ok: boolean }>("/api/library/open-old-audios", { method: "POST" }),
  /** excluir playlist (só neste computador): o que aconteceria, sem mudar nada */
  deletePreview: (playlist: string) =>
    request<DeletePlan>("/api/playlists/delete/preview", { method: "POST", body: JSON.stringify({ playlist }) }),
  /** manda para a Lixeira se o plano ainda é o de `stamp`; se mudou, ApiError plan_changed com o plano novo */
  deletePlaylist: (playlist: string, mode: DeleteMode, stamp: string) =>
    request<DeleteResult>("/api/playlists/delete", { method: "POST", body: JSON.stringify({ playlist, mode, stamp }) }),
  /** "Escolher o áudio" de uma faixa não encontrada do download: vira uma pendência; devolve o id dela */
  jobTrackChoose: (jobId: string, index: number) =>
    request<{ id: string }>(`/api/jobs/${jobId}/tracks/${index}/choose`, { method: "POST" }),
  /** "Escolher o áudio" de uma música não encontrada do aviso da playlist (pelo nome planejado) */
  failedChoose: (playlist: string, file: string) =>
    request<{ id: string }>("/api/library/failed/choose", { method: "POST", body: JSON.stringify({ playlist, file }) }),
  /** fecha, de vez, o aviso das faixas não encontradas da playlist (fica gravado nos dados dela) */
  dismissFailed: (playlist: string) =>
    request<{ ok: boolean }>("/api/library/dismiss-failed", { method: "POST", body: JSON.stringify({ playlist }) }),
  dismissTrashNotice: () => request<{ ok: boolean }>("/api/library/trash-notice", { method: "DELETE" }),
  openTrashSafety: () => request<{ ok: boolean }>("/api/library/open-trash-safety", { method: "POST" }),
};

export type Source = { name: string; color: string } | null;

/** Qual serviço o link parece ser (só para o selo do campo; quem valida é o servidor). */
export function detectSource(link: string): Source {
  let host = "";
  try {
    host = new URL(link.trim()).hostname.toLowerCase();
  } catch {
    return link.trim() === "liked" ? { name: "Spotify · Curtidas", color: "#1ED760" } : null;
  }
  // o próprio domínio ou um subdomínio dele: "naodeezer.com" não é Deezer
  const under = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  if (host === "open.spotify.com") return { name: "Spotify", color: "#1ED760" };
  if (under("deezer.com") || host === "deezer.page.link") return { name: "Deezer", color: "#A238FF" };
  if (under("youtube.com") || host === "youtu.be") return { name: "YouTube Music", color: "#FF3B30" };
  return null;
}
