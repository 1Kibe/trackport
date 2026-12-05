// Lógica pura da escolha e da troca de áudio: contagens, rótulos, opções, navegação entre músicas,
// textos dos avisos e checagem de endereços. Sem React: testada em logic.test.ts.
import { clock } from "../format";
import type {
  AudioDetail,
  AudioService,
  AudioSummary,
  Job,
  ReviewItem,
  ReviewOption,
  ReviewProgress,
  Service,
  Summary,
  TrackState,
} from "../types";

// ───────────── quem espera e quem é troca ─────────────

export const isSwap = (i: ReviewItem) => i.type === "swap";

/**
 * Alguma pendência (não troca) terminou ou saiu da lista desde a leitura anterior: a música escolhida
 * pode ter entrado numa playlist, e a Biblioteca precisa reler. Uma escolha rápida pode sair da lista
 * sem passar por "baixando" na tela; por isso conta a saída, venha de onde vier. A troca de áudio tem o
 * seu próprio aviso.
 */
export function choiceEnded(before: ReviewItem[], now: ReviewItem[]): boolean {
  const states = new Map(now.filter((i) => !isSwap(i)).map((i) => [i.id, i.state]));
  return before.some((i) => !isSwap(i) && i.state !== "done" && (states.get(i.id) ?? "done") === "done");
}

/** Pendências que esperam a pessoa escolher (pendentes ou com erro); trocas não contam. */
export function waitingItems(items: ReviewItem[]): ReviewItem[] {
  return items.filter((i) => !isSwap(i) && (i.state === "pending" || i.state === "error"));
}

export const countWaiting = (items: ReviewItem[]) => waitingItems(items).length;

/** Quantas esperam em cada playlist (nome da pasta); uma música em várias playlists conta uma vez em cada. */
export function countsByPlaylist(items: ReviewItem[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const it of waitingItems(items)) {
    for (const name of new Set(it.playlists)) out.set(name, (out.get(name) ?? 0) + 1);
  }
  return out;
}

export function waitingIn(items: ReviewItem[], playlist: string): ReviewItem[] {
  return waitingItems(items).filter((i) => i.playlists.includes(playlist));
}

/** Das pendências que a conferência de uma playlist citou, as que ainda esperam a escolha. */
export function stillWaiting<T extends { id: string }>(items: ReviewItem[], wanted: T[]): T[] {
  const ids = new Set(waitingItems(items).map((i) => i.id));
  return wanted.filter((w) => ids.has(w.id));
}

/** Os ids das pendências que as faixas de um job esperam. */
export function jobReviewIds(job: Job | null | undefined): string[] {
  const ids = (job?.tracks ?? []).filter((t) => t.status === "review" && t.review_id).map((t) => t.review_id);
  return [...new Set(ids)];
}

/** "Escolher o áudio": só nas faixas que a busca não encontrou (as que falharam por outro motivo, não). */
export const canChooseAudio = (t: Pick<TrackState, "status">) => t.status === "not_found";

/** No aviso da playlist: não encontrada e com o nome planejado (avisos gravados antes disso não têm). */
export const canChooseFailed = (f: { status?: string; file?: string }) => f.status === "not_found" && !!f.file;

/** Pendências que nenhum job da lista conhece (sobraram de antes de reiniciar o programa). */
export function orphanPending(items: ReviewItem[], jobs: Job[]): ReviewItem[] {
  const known = new Set(jobs.flatMap(jobReviewIds));
  return waitingItems(items).filter((i) => !known.has(i.id));
}

// ───────────── estado vindo do servidor ─────────────

/** A lista nova do servidor, mantendo o mesmo objeto de cada item que não mudou (menos redesenho). */
export function mergeReviewList(prev: ReviewItem[], next: ReviewItem[]): ReviewItem[] {
  const key = (i: ReviewItem) => `${i.type ?? "review"}:${i.id}`;
  const old = new Map(prev.map((i) => [key(i), i]));
  let same = prev.length === next.length;
  const out = next.map((n, at) => {
    const o = old.get(key(n));
    const keep = o && JSON.stringify(o) === JSON.stringify(n) ? o : n;
    if (keep !== prev[at]) same = false;
    return keep;
  });
  return same ? prev : out;
}

/** O evento leve de progresso: muda só o estado e a barra do item certo. */
export function applyProgress(items: ReviewItem[], p: ReviewProgress): ReviewItem[] {
  const type = p.type ?? "review";
  const at = items.findIndex((i) => i.id === p.id && (i.type ?? "review") === type);
  if (at < 0) return items;
  const cur = items[at];
  if (cur.state === p.state && cur.progress === p.progress && cur.error === p.error) return items;
  const out = items.slice();
  out[at] = { ...cur, state: p.state, progress: p.progress, error: p.error };
  return out;
}

// ───────────── rótulos ─────────────

/** "1 s a menos", "4 s a mais", "Mesma duração", "Duração desconhecida". */
export function diffLabel(diff: number | null | undefined): string {
  if (diff === null || diff === undefined || !Number.isFinite(diff)) return "Duração desconhecida";
  if (diff === 0) return "Mesma duração";
  const abs = Math.abs(diff);
  const amount = abs >= 60 ? clock(abs) : `${abs} s`;
  return `${amount} ${diff < 0 ? "a menos" : "a mais"}`;
}

/**
 * A linha de duração de uma opção: "2:53 · 4 s a mais". Sem a duração da faixa para comparar, só a
 * duração do áudio; no áudio atual, também só a duração (não há o que comparar com ele mesmo).
 */
export function durationLine(duration: number, diff: number | null | undefined, current = false): string {
  const own = duration > 0 ? clock(duration) : "Sem duração";
  const comparable = !current && diff !== null && diff !== undefined && Number.isFinite(diff);
  return comparable ? `${own} · ${diffLabel(diff)}` : own;
}

const REASONS: Record<string, string> = {
  title: "Palavras diferentes no título",
  number: "Números diferentes",
  version: "Versão diferente",
  artist: "Artista não aparece",
  channel: "Outro canal",
  preview: "Só a prévia de 30 s",
};

/** Motivos em texto curto. A duração fica de fora: a diferença já aparece ao lado. */
export function reasonLabels(reasons: string[]): string[] {
  return reasons.map((r) => REASONS[r]).filter((r): r is string => !!r);
}

// ───────────── opções ─────────────

const RANK: Record<ReviewOption["verdict"], number> = { sure: 0, review: 1, rejected: 2 };
export const SHOW_FIRST = 5;
export const SHOW_MAX = 10;

/**
 * As opções da tela, sem repetir o vídeo: os links colados no topo; depois, em cada veredito, o que
 * a pessoa buscou e então o que o TrackPort achou (na ordem do servidor), com as recusadas por
 * último. Se o vídeo já estava na lista do TrackPort, valem os dados de lá. `currentId`: o vídeo do
 * áudio de hoje (troca), que fica marcado venha de onde vier. `manual`: os ids do que a pessoa
 * buscou ou colou.
 */
export function composeOptions(
  base: ReviewOption[],
  searched: ReviewOption[],
  linked: ReviewOption[],
  currentId = "",
): { options: ReviewOption[]; manual: Set<string> } {
  const known = new Map(base.map((o) => [o.video_id, o]));
  const seen = new Set<string>();
  const unique = (list: ReviewOption[]) =>
    list
      .filter((o) => !seen.has(o.video_id) && seen.add(o.video_id))
      .map((o) => known.get(o.video_id) ?? o)
      .map((o) => (currentId && o.video_id === currentId && !o.current ? { ...o, current: true } : o));
  const pinned = unique(linked);
  const found = unique(searched);
  const manual = new Set(seen);
  const rest = [...found, ...unique(base)]
    .map((o, i) => ({ o, i }))
    .sort((a, b) => RANK[a.o.verdict] - RANK[b.o.verdict] || a.i - b.i)
    .map((x) => x.o);
  return { options: [...pinned, ...rest], manual };
}

/**
 * Das opções que o TrackPort achou, mostra 5 e libera até 10. O que a pessoa buscou ou colou
 * (`manual`) aparece sempre e não tira o lugar das outras: a opção marcada nunca some da tela.
 */
export function visibleOptions(
  options: ReviewOption[],
  expanded: boolean,
  manual: ReadonlySet<string> = new Set(),
): { shown: ReviewOption[]; canExpand: boolean } {
  const limit = expanded ? SHOW_MAX : SHOW_FIRST;
  let found = 0;
  const shown = options.filter((o) => manual.has(o.video_id) || found++ < limit);
  return { shown, canExpand: !expanded && found > SHOW_FIRST };
}

/** A escolha só vale se a opção ainda está na lista e não é o áudio que a música já tem. */
export const stillOffered = (options: ReviewOption[], videoId: string) =>
  options.some((o) => o.video_id === videoId && !o.current);

// ───────────── navegação entre músicas ─────────────

/** A ordem de revisão da sessão: mantém a que já havia e acrescenta no fim as que chegaram. */
export function sessionOrder(prev: string[], items: ReviewItem[], scope?: string[]): string[] {
  const waiting = waitingItems(items).map((i) => i.id);
  const wanted = scope ? waiting.filter((id) => scope.includes(id)) : waiting;
  const have = new Set(prev);
  return [...prev, ...wanted.filter((id) => !have.has(id))];
}

/** A próxima música a conferir depois de `activeId`, dando a volta; null quando não sobra nenhuma. */
export function nextToReview(order: string[], activeId: string | null, items: ReviewItem[], handled: ReadonlySet<string>): string | null {
  const waiting = new Set(waitingItems(items).map((i) => i.id));
  const ok = (id: string) => waiting.has(id) && !handled.has(id);
  const start = activeId ? order.indexOf(activeId) : -1;
  for (let k = 1; k <= order.length; k++) {
    const id = order[(start + k + order.length) % order.length];
    if (id !== activeId && ok(id)) return id;
  }
  return null;
}

// ───────────── avisos ─────────────

export const noticeHeadline = (n: number) => (n === 1 ? "1 música espera sua escolha" : `${n} músicas esperam sua escolha`);

type NoticeSummary = Pick<Summary, "review" | "done" | "failed" | "not_found" | "active" | "queued">;

/**
 * Segunda linha do aviso. Só afirma que "as outras já foram baixadas" quando há outras baixadas e
 * nenhuma falhou nem ficou sem ser achada; com o job rodando diz que as outras continuam baixando.
 */
export function noticeDetail(summary: NoticeSummary | null | undefined): string {
  const later = "Você pode escolher agora ou depois.";
  if (!summary) return later;
  if (summary.active + summary.queued > 0) return `As outras continuam baixando. ${later}`;
  if (summary.done > 0 && summary.failed === 0 && summary.not_found === 0) return `As outras já foram baixadas. ${later}`;
  return later;
}

// ───────────── endereços ─────────────

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export const isVideoId = (id: unknown): id is string => typeof id === "string" && VIDEO_ID.test(id);

// SoundCloud: `artista/faixa`, o caminho da página pública da faixa (as mesmas regras do servidor, em
// src/trackport/soundcloud.py). Sempre tem uma barra; o id do YouTube nunca tem.
const SC_USER = /^[A-Za-z0-9_-]{1,100}$/;
const SC_TRACK = /^[A-Za-z0-9_-]{1,255}$/;
const SC_SITE = new Set([
  "charts", "discover", "feed", "imprint", "jobs", "logout", "messages", "mobile", "notifications", "pages", "people",
  "pro", "search", "settings", "signin", "stations", "stream", "tags", "terms-of-use", "upload", "you",
]);
const SC_PROFILE = new Set([
  "albums", "comments", "followers", "following", "likes", "popular-tracks", "reposts", "sets", "spotlight", "toptracks", "tracks",
]);

export function isSoundCloudPath(id: unknown): id is string {
  if (typeof id !== "string" || id.length > 200) return false;
  const parts = id.split("/");
  if (parts.length !== 2) return false;
  const [user, track] = parts;
  return SC_USER.test(user) && SC_TRACK.test(track) && !SC_SITE.has(user.toLowerCase()) && !SC_PROFILE.has(track.toLowerCase());
}

/** O serviço de um id de áudio pelo formato dele; null se não é de nenhum. */
export function audioService(id: unknown): AudioService | null {
  if (isVideoId(id)) return "youtube_music";
  return isSoundCloudPath(id) ? "soundcloud" : null;
}

export const isAudioId = (id: unknown): id is string => audioService(id) !== null;

export const AUDIO_SERVICE_NAME: Record<AudioService, string> = { youtube_music: "YouTube Music", soundcloud: "SoundCloud" };

/** "YouTube Music" ou "SoundCloud" pelo id (ou pelo serviço gravado); sem nenhum dos dois, YouTube Music. */
export function audioServiceName(id: unknown, service?: AudioService | string | null): string {
  const s = service && service in AUDIO_SERVICE_NAME ? (service as AudioService) : audioService(id);
  return AUDIO_SERVICE_NAME[s ?? "youtube_music"];
}

/** Endereço do "Ouvir": só montado a partir de um id válido (o vídeo do YouTube ou `artista/faixa`). */
export function videoUrl(id: string): string | null {
  const service = audioService(id);
  if (service === "youtube_music") return `https://music.youtube.com/watch?v=${id}`;
  return service === "soundcloud" ? `https://soundcloud.com/${id}` : null;
}

const HOSTS = new Set(["open.spotify.com", "www.deezer.com", "music.youtube.com", "soundcloud.com"]);

/** Só abre o que o servidor devolveu se for https de um dos servidores conhecidos, sem login embutido. */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !HOSTS.has(u.hostname)) return null;
  return u.href;
}

// ───────────── textos do áudio e da origem ─────────────

export const SERVICE_NAME: Record<Service, string> = { spotify: "Spotify", deezer: "Deezer", youtube: "YouTube" };

/** "Áudio: YouTube Music · canal" ou "Áudio: SoundCloud · quem publicou" (Downloads); null sem registro. */
export function audioLine(audio: AudioSummary | null | undefined): string | null {
  if (!audio) return null;
  const name = audioServiceName(audio.video_id, audio.service);
  return audio.channel ? `Áudio: ${name} · ${audio.channel}` : `Áudio: ${name}`;
}

/** A origem escrita de uma opção: "YouTube Music · Canal: X" ou "SoundCloud · Perfil: X" (quem publicou). */
export function optionSource(o: Pick<ReviewOption, "video_id" | "service" | "channel">): string {
  const sound = (o.service ?? audioService(o.video_id)) === "soundcloud";
  const who = o.channel || "desconhecido";
  return sound ? `SoundCloud · Perfil: ${who}` : `YouTube Music · Canal: ${who}`;
}

/** O áudio gravado é do SoundCloud (pelo serviço gravado ou, sem ele, pelo formato do id). */
export const isSoundCloudAudio = (audio: Pick<AudioSummary, "service" | "video_id">) =>
  (audio.service ?? audioService(audio.video_id)) === "soundcloud";

/** "Canal do artista", "Outro canal" (no SoundCloud, "Publicado pelo artista", "Publicado por outro perfil")
 * e, se foi a pessoa, ", escolhido por você". */
export function detailsAudioLabel(audio: AudioDetail | AudioSummary): string {
  const sound = isSoundCloudAudio(audio);
  const base = audio.artist_channel
    ? sound
      ? "Publicado pelo artista"
      : "Canal do artista"
    : sound
      ? "Publicado por outro perfil"
      : "Outro canal";
  return audio.chosen ? `${base}, escolhido por você` : base;
}

// ───────────── erros ─────────────

/** Texto curto em português para a pessoa: o do servidor quando é confiável, nunca o erro cru. */
export function errorText(e: { status: number; code: string; message: string }): string {
  if (e.status === 429 || e.code === "busy") return "Muitas buscas ao mesmo tempo. Espere um instante e tente de novo.";
  if (e.status === 0) return "Não consegui falar com o TrackPort.";
  if (e.code === "search_failed") {
    const where = /soundcloud/i.test(e.message) ? "no SoundCloud" : "no YouTube Music";
    return `A busca ${where} não respondeu. Tente de novo daqui a pouco.`;
  }
  if (e.code === "in_use") return e.message || "A música está em uso. Pare a música e tente de novo.";
  if (e.code === "invalid_video_id") return "Esse áudio não é válido. Escolha outra opção.";
  if (e.status === 422) return "Confira o texto digitado e tente de novo.";
  if (e.status === 403) return "Isso só funciona no computador onde o TrackPort está aberto.";
  if (e.code && e.message && !/^Erro \d+$/.test(e.message)) return e.message;
  if (e.status === 404) return "Não encontrei isso. Talvez já tenha sido resolvido.";
  return "Algo deu errado. Tente de novo.";
}
