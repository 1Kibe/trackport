// Lógica pura da escolha e da troca de áudio: contagens, rótulos, opções, navegação entre músicas,
// textos dos avisos e checagem de endereços. Sem React: testada em logic.test.ts.
import { clock } from "../format";
import type { AudioDetail, AudioSummary, Job, ReviewItem, ReviewOption, ReviewProgress, Service, Summary } from "../types";

// ───────────── quem espera e quem é troca ─────────────

export const isSwap = (i: ReviewItem) => i.type === "swap";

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

const REASONS: Record<string, string> = {
  title: "Palavras diferentes no título",
  number: "Números diferentes",
  version: "Versão diferente",
  artist: "Artista não aparece",
  channel: "Outro canal",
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

/** Endereço do "Ouvir": só montado a partir de um id de 11 caracteres válidos. */
export function videoUrl(id: string): string | null {
  return isVideoId(id) ? `https://music.youtube.com/watch?v=${id}` : null;
}

const HOSTS = new Set(["open.spotify.com", "www.deezer.com", "music.youtube.com"]);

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

/** "Áudio: YouTube Music · canal" (Downloads); null sem registro. */
export function audioLine(audio: AudioSummary | null | undefined): string | null {
  if (!audio) return null;
  return audio.channel ? `Áudio: YouTube Music · ${audio.channel}` : "Áudio: YouTube Music";
}

/** "Canal do artista", "Outro canal" e, se foi a pessoa, ", escolhido por você". */
export function detailsAudioLabel(audio: AudioDetail | AudioSummary): string {
  const base = audio.artist_channel ? "Canal do artista" : "Outro canal";
  return audio.chosen ? `${base}, escolhido por você` : base;
}

// ───────────── erros ─────────────

/** Texto curto em português para a pessoa: o do servidor quando é confiável, nunca o erro cru. */
export function errorText(e: { status: number; code: string; message: string }): string {
  if (e.status === 429 || e.code === "busy") return "Muitas buscas ao mesmo tempo. Espere um instante e tente de novo.";
  if (e.status === 0) return "Não consegui falar com o TrackPort.";
  if (e.code === "search_failed") return "A busca no YouTube Music não respondeu. Tente de novo daqui a pouco.";
  if (e.code === "in_use") return e.message || "A música está em uso. Pare a música e tente de novo.";
  if (e.code === "invalid_video_id") return "Esse vídeo não é válido. Escolha outra opção.";
  if (e.status === 422) return "Confira o texto digitado e tente de novo.";
  if (e.status === 403) return "Isso só funciona no computador onde o TrackPort está aberto.";
  if (e.code && e.message && !/^Erro \d+$/.test(e.message)) return e.message;
  if (e.status === 404) return "Não encontrei isso. Talvez já tenha sido resolvido.";
  return "Algo deu errado. Tente de novo.";
}
