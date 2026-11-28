import type {
  Health,
  Job,
  Library,
  LibraryStats,
  LoudnessStatus,
  Lyrics,
  PlaylistCheck,
  Settings,
  SpotifyStatus,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    let detail = `Erro ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch {
      /* resposta sem JSON */
    }
    throw new ApiError(detail, res.status);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
  health: () => request<Health>("/api/health"),
  settings: () => request<Settings>("/api/settings"),
  createJob: (link: string, removeMissing = false) =>
    request<Job>("/api/jobs", { method: "POST", body: JSON.stringify({ link, remove_missing: removeMissing }) }),
  checkPlaylist: (target: { link: string } | { playlist: string }) =>
    request<PlaylistCheck>("/api/playlists/check", { method: "POST", body: JSON.stringify(target) }),
  pause: (id: string) => request<Job>(`/api/jobs/${id}/pause`, { method: "POST" }),
  resume: (id: string) => request<Job>(`/api/jobs/${id}/resume`, { method: "POST" }),
  cancel: (id: string) => request<{ ok: boolean }>(`/api/jobs/${id}/cancel`, { method: "POST" }),
  remove: (id: string) => request<void>(`/api/jobs/${id}`, { method: "DELETE" }),
  openFolder: (id: string) => request<{ ok: boolean }>(`/api/jobs/${id}/open-folder`, { method: "POST" }),
  setOutputDir: (path: string | null) =>
    request<Settings>("/api/settings/output-dir", { method: "PUT", body: JSON.stringify({ path }) }),
  setYouTubeBrowser: (browser: string | null) =>
    request<Settings>("/api/settings/youtube", { method: "PUT", body: JSON.stringify({ browser }) }),
  pickFolder: () => request<{ path: string | null }>("/api/settings/pick-folder", { method: "POST" }),
  library: () => request<Library>("/api/library"),
  played: (id: string) => request<{ ok: boolean }>("/api/library/played", { method: "POST", body: JSON.stringify({ id }) }),
  stats: () => request<LibraryStats>("/api/library/stats"),
  favorite: (id: string, on: boolean) =>
    request<{ favorites: string[] }>(`/api/library/favorites/${id}`, { method: on ? "PUT" : "DELETE" }),
  lyrics: (id: string) => request<Lyrics>(`/api/library/lyrics/${id}`),
  loudness: () => request<LoudnessStatus>("/api/library/loudness"),
  analyzeLoudness: () => request<LoudnessStatus>("/api/library/loudness", { method: "POST" }),
  openLibrary: (playlist?: string) =>
    request<{ ok: boolean }>("/api/library/open", { method: "POST", body: JSON.stringify({ playlist: playlist ?? null }) }),
  spotify: () => request<SpotifyStatus>("/api/spotify"),
  saveSpotify: (client_id: string, client_secret: string) =>
    request<SpotifyStatus>("/api/spotify/credentials", { method: "PUT", body: JSON.stringify({ client_id, client_secret }) }),
  clearSpotify: () => request<SpotifyStatus>("/api/spotify/credentials", { method: "DELETE" }),
  spotifyLogin: () => request<{ url: string }>("/api/spotify/login", { method: "POST" }),
  spotifyLogout: () => request<SpotifyStatus>("/api/spotify/login", { method: "DELETE" }),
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
  if (host === "open.spotify.com") return { name: "Spotify", color: "#1ED760" };
  if (host.endsWith("deezer.com") || host === "deezer.page.link") return { name: "Deezer", color: "#A238FF" };
  if (host.endsWith("youtube.com") || host === "youtu.be") return { name: "YouTube Music", color: "#FF3B30" };
  return null;
}
