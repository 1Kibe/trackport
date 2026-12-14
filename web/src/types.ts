// Formato dos dados que a API local do TrackPort devolve (src/trackport/jobs.py e web/app.py).

export type TrackStatus =
  | "queued"
  | "searching"
  | "downloading"
  | "converting"
  | "tagging"
  | "done"
  | "skipped"
  | "not_found"
  | "review"
  | "failed"
  | "cancelled"
  /** a pessoa mandou ignorar: não é procurada nem baixada */
  | "ignored";

export type JobStatus = "resolving" | "running" | "paused" | "done" | "failed" | "cancelled";

export interface TrackState {
  index: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover_url: string;
  status: TrackStatus;
  progress: number;
  speed: number | null;
  error: string;
  file: string;
  /** a pendência de escolha que a faixa espera (vazio se não espera nenhuma) */
  review_id: string;
  /** resumo do áudio gravado no arquivo; null/ausente: sem registro (arquivo antigo) */
  audio?: AudioSummary | null;
}

/** De onde veio o áudio baixado. */
export type AudioService = "youtube_music" | "soundcloud";

export interface AudioSummary {
  service: AudioService;
  /** id do áudio: o vídeo do YouTube ou `artista/faixa` do SoundCloud */
  video_id: string;
  url: string;
  title: string;
  channel: string;
  /** o canal é o do artista */
  artist_channel: boolean;
  /** foi escolha da pessoa */
  chosen: boolean;
}

export interface Summary {
  total: number;
  done: number;
  not_found: number;
  /** não baixadas: esperam a escolha da pessoa */
  review: number;
  /** a pessoa mandou ignorar */
  ignored?: number;
  failed: number;
  cancelled: number;
  active: number;
  queued: number;
  progress: number;
  elapsed: number;
  eta: number | null;
  speed: number;
  size: number;
}

export interface Job {
  id: string;
  link: string;
  status: JobStatus;
  name: string;
  outdir: string;
  error: string;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  summary: Summary;
  /** faixas tiradas da pasta da playlist porque saíram dela na origem */
  removed?: number;
  tracks?: TrackState[];
  /** código estável do erro (vazio se não houver): a interface escolhe o guia por ele */
  error_code?: string;
  /** aviso de um job que terminou bem, mas sem salvar a playlist (`playlist_not_saved`) */
  warning?: string;
  warning_code?: string;
  /** "list": lista colada; "link": todo o resto */
  kind?: "link" | "list";
  /** lista colada lendo as músicas; `waiting`: esperando outra lista terminar de ser lida */
  reading?: { done: number; total: number; waiting: boolean } | null;
  /** músicas da lista que não deu para ler (links públicos, montados só com o id) */
  unread?: { id: string; link: string }[];
  /** linhas que a leitura ignorou */
  ignored?: { duplicates: number; invalid: number };
  /** músicas que estão na playlist e não na lista colada: só saem se a pessoa confirmar */
  missing?: string[];
  /** link de uma música com o lugar escolhido: a playlist, ou "" se fica só em Todas as músicas */
  dest?: string | null;
}

/** Uma música que a pessoa mandou ignorar; `id` é o que volta atrás. */
export interface IgnoredSong {
  id: string;
  title: string;
  artist: string;
}

/** Onde guardar a música de um link de uma música só. */
export type SaveDest = { loose: true } | { playlist: string } | { new_playlist: string };

export interface Health {
  status: string;
  version: string;
  local: boolean;
  dependencies: { ffmpeg: boolean; js_runtime: string | null };
  /** excluir playlist: só neste computador e com uma Lixeira que o TrackPort sabe usar */
  trash?: boolean;
}

export interface Settings {
  output_dir: string;
  /** a pasta veio do -o da linha de comando e não pode ser trocada pela interface */
  output_locked: boolean;
  output_editable: boolean;
  default_output_dir: string;
  all_songs_dir: string;
  can_pick_folder: boolean;
  bitrate: string;
  workers: number;
}

/** GET /api/library: músicas de "Todas as músicas" (e das pastas de playlist) e as playlists. */
export interface LibrarySong {
  id: string;
  file: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  size: number;
  added: number;
  has_cover: boolean;
  /** volume igualado (ReplayGain), em dB; null se a música ainda não foi medida */
  gain?: number | null;
  peak?: number | null;
}

export interface LibraryPlaylist {
  name: string;
  songs: string[];
  /** link de origem guardado na pasta (vazio em pastas de antes disso) */
  source: string;
  /** o link de antes, quando uma lista colada tomou o lugar dele; só um registro, nada é lido dele */
  previous_source?: string;
  updated_at: number | null;
  /** faixas que falharam no último download e ainda não estão na pasta */
  failed: {
    title: string;
    artist: string;
    status?: "not_found" | "failed" | string;
    /** nome planejado da faixa (sem caminho): "Escolher o áudio" acha a falha por ele */
    file?: string;
  }[];
  /** ids das músicas que a pessoa pôs à mão e pode tirar (as da origem voltariam na próxima atualização) */
  mine?: string[];
  ignored?: IgnoredSong[];
}

/** POST /api/playlists/check: o que mudou entre a lista na origem e a pasta. */
export interface PlaylistCheck {
  link: string;
  name: string;
  exists: boolean;
  total: number;
  added: { title: string; artist: string }[];
  retry: { title: string; artist: string }[];
  /** nomes dos arquivos (Artista - Título) que saíram da playlist na origem */
  removed: string[];
  kept: number;
  truncated: boolean;
  /** faixas que esperam a escolha do áudio (não são "novas"); `id` é o da pendência */
  review?: { id: string; title: string; artist: string }[];
  /** as que a pessoa mandou ignorar: também não são "novas" */
  ignored?: IgnoredSong[];
  /** link de uma música só: a pessoa escolhe onde guardar antes de baixar; os quatro de baixo são dela */
  single?: boolean;
  title?: string;
  artist?: string;
  duration?: number;
  cover_url?: string;
  /** já baixadas, com duração diferente da origem em mais de 3 s */
  suspects?: Suspect[];
  /** 100 quando a página pública do Spotify chegou ao limite (a playlist pode ter mais); senão 0 */
  limit?: number;
}

export interface Suspect {
  song_id: string;
  title: string;
  artist: string;
  source_duration: number;
  file_duration: number;
}

export interface Library {
  root: string;
  all_songs_dir: string;
  songs: LibrarySong[];
  playlists: LibraryPlaylist[];
  /** ids das músicas favoritas, da mais recente para a mais antiga */
  favorites: string[];
  /** só neste computador: o que a abertura fez com as sobras de uma exclusão interrompida */
  trash_notice?: TrashNotice | null;
}

export interface TrashNotice {
  restored: number;
  kept: number;
}

export type DeleteMode = "playlist" | "songs";

/** POST /api/playlists/delete/preview: o que a exclusão faria (sem caminhos) */
export interface DeletePlan {
  name: string;
  songs: number;
  others: number;
  /** músicas com outro áudio com o mesmo nome em Todas as músicas */
  different: number;
  /** só a playlist: as que só estão nela e entram em Todas as músicas antes */
  to_library: number;
  stamp: string;
  trash: { ok: boolean; code: string; message: string };
  with_songs: {
    available: boolean;
    reason: string;
    /** saem de Todas as músicas */
    go: { name: string }[];
    /** só existem na playlist: vão com a pasta */
    with_folder: { name: string }[];
    stay: { name: string; reason: string }[];
    trash: number;
    lyrics: number;
    to_library: number;
  };
}

/** POST /api/playlists/delete */
export interface DeleteResult {
  name: string;
  mode: DeleteMode;
  trashed: string[];
  left: string[];
  lyrics: number;
  to_library: number;
  safety_kept: number;
  pending_gone: string[];
}

/** GET /api/library/stats */
export interface LibraryStats {
  recent: string[];
  top: { id: string; count: number }[];
}

export type LyricsSource = "lrclib" | "youtube_music";

/** GET /api/library/lyrics/{id} e POST /api/library/lyrics/{id}/source */
export interface Lyrics {
  synced: boolean;
  instrumental: boolean;
  source: "arquivo" | LyricsSource; // de onde veio agora
  origin: LyricsSource | null; // de que serviço veio a letra (null: .lrc antigo ou feito à mão)
  other: LyricsSource | null; // a fonte que "Buscar na outra fonte" oferece
  lines: { time: number | null; text: string }[];
}

/** GET /api/library/loudness e evento "loudness" */
export interface LoudnessStatus {
  running: boolean;
  done: number;
  total: number;
}

/** Opção de áudio de uma pendência ou de uma troca (GET /api/review, rotas de troca). */
export interface ReviewOption {
  /** de onde é o áudio (ausente: YouTube Music) */
  service?: AudioService;
  /** id do áudio: o vídeo do YouTube ou `artista/faixa` do SoundCloud */
  video_id: string;
  title: string;
  channel: string;
  /** segundos; 0: desconhecida */
  duration: number;
  /** duração do resultado menos a da faixa (negativo: mais curto); null: desconhecida */
  diff: number | null;
  /** veio de "músicas" do YouTube Music (no SoundCloud, nunca) */
  official: boolean;
  verdict: "sure" | "review" | "rejected";
  reasons: string[];
  /** troca de áudio: é o áudio que o arquivo já tem */
  current?: boolean;
}

export type Service = "spotify" | "deezer" | "youtube";

export interface OriginInfo {
  service: Service;
  id: string;
  url: string;
}

export type ReviewState = "pending" | "queued" | "downloading" | "error" | "done" | "cancelled";

/** Totais do evento `review`, certos mesmo quando concluídas saíram da lista. */
export interface ReviewTotals {
  queued: number;
  downloading: number;
  done: number;
  cancelled: number;
  error: number;
}

/** Item de /api/review: pendência de escolha ("review") ou troca de áudio ("swap"). */
export interface ReviewItem {
  type?: "review" | "swap";
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover_url: string;
  origin: OriginInfo | null;
  /** nomes das pastas das playlists */
  playlists: string[];
  options: ReviewOption[];
  state: ReviewState;
  progress: number;
  error: string;
  /** troca: código do erro (in_use, download_failed...) */
  code?: string;
  /** troca: cópias que ficaram com outro arquivo */
  kept?: { playlist: string; reason: string }[];
  backup_kept?: boolean;
  message?: string;
}

export interface ReviewProgress {
  type?: "review" | "swap";
  id: string;
  state: ReviewState;
  progress: number;
  error: string;
}

/** Áudio realmente baixado, como a API de detalhes devolve. */
export interface AudioDetail extends AudioSummary {
  duration: number;
}

/** GET /api/library/song/{id} */
export interface SongDetails {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  origin: OriginInfo | null;
  audio: AudioDetail | null;
}

/** GET /api/library/song/{id}/audio */
export interface SwapOptions {
  song: { id: string; title: string; artist: string; album: string; duration: number; source_duration: number };
  current: AudioDetail | null;
  options: ReviewOption[];
}

export type ServerEvent =
  | { type: "snapshot"; data: { jobs: Job[] } }
  | { type: "job"; data: Job }
  | { type: "track"; data: { job_id: string; track: TrackState; summary: Summary; status: JobStatus } }
  | { type: "removed"; data: { id: string } };

export const ACTIVE_JOB: JobStatus[] = ["resolving", "running", "paused"];
export const ACTIVE_TRACK: TrackStatus[] = ["searching", "downloading", "converting", "tagging"];
