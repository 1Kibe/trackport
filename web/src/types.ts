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
  | "failed"
  | "cancelled";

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
}

export interface Summary {
  total: number;
  done: number;
  not_found: number;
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
  tracks?: TrackState[];
}

export interface Health {
  status: string;
  version: string;
  local: boolean;
  dependencies: { ffmpeg: boolean; js_runtime: string | null };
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
  spotify: { api: boolean; user_login: boolean };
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
}

export interface LibraryPlaylist {
  name: string;
  songs: string[];
}

export interface Library {
  root: string;
  all_songs_dir: string;
  songs: LibrarySong[];
  playlists: LibraryPlaylist[];
}

/** GET /api/spotify. O Client Secret nunca vem; o Client ID vem mascarado. */
export interface SpotifyStatus {
  configured: boolean;
  source: "interface" | "ambiente" | "";
  client_id: string;
  has_secret: boolean;
  logged_in: boolean;
  login_pending: boolean;
  login_error: string;
  redirect_uri: string;
}

export type ServerEvent =
  | { type: "snapshot"; data: { jobs: Job[] } }
  | { type: "job"; data: Job }
  | { type: "track"; data: { job_id: string; track: TrackState; summary: Summary; status: JobStatus } }
  | { type: "removed"; data: { id: string } };

export const ACTIVE_JOB: JobStatus[] = ["resolving", "running", "paused"];
export const ACTIVE_TRACK: TrackStatus[] = ["searching", "downloading", "converting", "tagging"];
