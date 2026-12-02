// Lógica pura do "Atualizar tudo": seleção das playlists, rótulo do botão, agrupamento do resumo e o que
// fazer com a resposta do download (inclusive `changed`). Sem React: testada em logic.test.ts.
import { plural } from "../format";
import type { Suspect } from "../types";

/** Uma faixa da conferência (nova ou que falhou antes). */
export interface RefreshSong {
  title: string;
  artist: string;
}

/** Playlist com link: o que a leitura achou (campos vazios enquanto ela espera ou lê). */
export interface LinkPlaylist {
  name: string;
  kind: "link";
  state: "waiting" | "reading" | "ok" | "error";
  added: RefreshSong[];
  retry: RefreshSong[];
  /** nomes dos arquivos que saíram da origem: só informação */
  removed: string[];
  /** faixas que esperam a escolha do áudio */
  review: { id: string; title: string; artist: string }[];
  suspects: Suspect[];
  truncated: boolean;
  limit: number;
  /** já há um download dessa playlist rodando */
  busy: boolean;
  /** o download desta playlist já começou: o resumo antigo foi descartado */
  started: boolean;
  code: string;
  message: string;
}

/** Sem link guardado, ou feita com lista colada: nunca são lidas. */
export type OtherPlaylist =
  | { name: string; kind: "no_link" }
  | { name: string; kind: "pasted_list" }
  /** o arquivo da playlist existe e não deu para ler: não é o mesmo que sem link guardado */
  | { name: string; kind: "unreadable" };

export type RefreshPlaylist = LinkPlaylist | OtherPlaylist;

export interface RefreshState {
  state: "idle" | "reading" | "done" | "cancelled";
  done: number;
  total: number;
  playlists: RefreshPlaylist[];
  /** número do estado no servidor: só cresce, e quem chegou atrasado tem número menor */
  seq: number;
}

export const IDLE_REFRESH: RefreshState = { state: "idle", done: 0, total: 0, playlists: [], seq: 0 };

/** O estado que vale: um que chegou atrasado (número menor) nunca troca o mais novo. */
export function newerState(current: RefreshState, incoming: RefreshState): RefreshState {
  return incoming.seq >= current.seq ? incoming : current;
}

export interface DownloadResult {
  name: string;
  status: "started" | "busy" | "changed" | "skipped" | "error";
  reason: "" | "not_found" | "not_link" | "not_read" | "nothing" | "folder_name" | "unreadable";
  job_id: string;
  changed: boolean;
  playlist: LinkPlaylist | null;
  code: string;
  message: string;
}

export interface DownloadResponse {
  changed: boolean;
  results: DownloadResult[];
}

export const isLink = (p: RefreshPlaylist): p is LinkPlaylist => p.kind === "link";

/** Novas mais as que falharam antes: o que o download de hoje tentaria. */
export const wantedCount = (p: LinkPlaylist) => p.added.length + p.retry.length;

/** Só dá para marcar a playlist lida, sem download rodando e com algo para baixar. */
export const isSelectable = (p: RefreshPlaylist): p is LinkPlaylist => isLink(p) && p.state === "ok" && !p.busy && wantedCount(p) > 0;

// ───────────── seleção ─────────────
// Guardamos o que a pessoa desmarcou, não o que está marcado: assim uma playlist que passa a ter novas
// (leitura nova, Tentar de novo, resumo atualizado) já vem marcada, como pede o desenho.

export const defaultDeselected = (): Set<string> => new Set();

export function selectedNames(playlists: RefreshPlaylist[], deselected: ReadonlySet<string>): string[] {
  return playlists.filter((p) => isSelectable(p) && !deselected.has(p.name)).map((p) => p.name);
}

export function toggleName(deselected: ReadonlySet<string>, name: string): Set<string> {
  const next = new Set(deselected);
  if (!next.delete(name)) next.add(name);
  return next;
}

export interface Totals {
  playlists: number;
  added: number;
  retry: number;
  total: number;
}

/** N do botão: novas mais falhas das playlists marcadas (as que não dá para marcar não contam). */
export function totalsOf(playlists: RefreshPlaylist[], names: string[]): Totals {
  const chosen = new Set(names);
  let count = 0;
  let added = 0;
  let retry = 0;
  for (const p of playlists) {
    if (!isSelectable(p) || !chosen.has(p.name)) continue;
    count++;
    added += p.added.length;
    retry += p.retry.length;
  }
  return { playlists: count, added, retry, total: added + retry };
}

export function buttonLabel(t: Totals): string {
  if (t.total === 0) return "Baixar músicas novas";
  if (t.added === 0) return `Tentar ${t.total} de novo`;
  return `Baixar ${plural(t.total, "música nova", "músicas novas")}`;
}

// ───────────── progresso ─────────────

export function progressLabel(state: RefreshState["state"], done: number, total: number): string {
  if (state === "reading") return `Conferindo ${Math.min(done + 1, total)} de ${total}`;
  if (state === "cancelled") return `Cancelado: ${done} de ${total} ${done === 1 ? "conferida" : "conferidas"}`;
  return `${done} de ${total} ${total === 1 ? "conferida" : "conferidas"}`;
}

// ───────────── agrupamento do resumo ─────────────

/** Tem algo a mostrar além de "já está em dia". */
const needsAttention = (p: LinkPlaylist) =>
  wantedCount(p) > 0 || p.state === "error" || p.busy || p.started || p.removed.length > 0 || p.review.length > 0 || p.suspects.length > 0 || p.truncated || p.limit === 100;

export interface Groups {
  /** lidas (ou com erro) e com algo a mostrar */
  attention: LinkPlaylist[];
  /** lidas e sem nada a fazer */
  upToDate: LinkPlaylist[];
  /** ainda esperam a vez ou estão sendo lidas */
  unread: LinkPlaylist[];
  noLink: OtherPlaylist[];
  pasted: OtherPlaylist[];
  unreadable: OtherPlaylist[];
}

export function groupPlaylists(playlists: RefreshPlaylist[]): Groups {
  const g: Groups = { attention: [], upToDate: [], unread: [], noLink: [], pasted: [], unreadable: [] };
  for (const p of playlists) {
    if (p.kind === "no_link") g.noLink.push(p);
    else if (p.kind === "pasted_list") g.pasted.push(p);
    else if (p.kind === "unreadable") g.unreadable.push(p);
    else if (p.state === "waiting" || p.state === "reading") g.unread.push(p);
    else if (needsAttention(p)) g.attention.push(p);
    else g.upToDate.push(p);
  }
  return g;
}

// ───────────── resposta do download ─────────────

const SKIP_TEXT: Record<string, string> = {
  not_found: "A playlist não está mais na biblioteca.",
  not_link: "Esta playlist não tem link guardado.",
  not_read: "Esta playlist não foi conferida.",
  nothing: "Não há nada para baixar nesta playlist.",
  unreadable: "Não consegui ler o arquivo desta playlist. Confira se ele está em uso ou sem permissão.",
  folder_name: "O nome desta pasta não pode ser usado para baixar. Atualize pela própria playlist.",
};

export interface AfterDownload {
  /** resumo com os resumos novos (`changed`) e as playlists que já estavam atualizando (`busy`) */
  playlists: RefreshPlaylist[];
  /** o que a pessoa desmarcou, mais as que acabaram de começar */
  deselected: Set<string>;
  deselect: string[];
  started: number;
  jobIds: string[];
  /** playlists cujo resumo mudou: a tela mostra o resumo novo e pede nova confirmação */
  changed: string[];
  busy: string[];
  problems: { name: string; text: string }[];
  needsConfirm: boolean;
}

export function afterDownload(playlists: RefreshPlaylist[], deselected: ReadonlySet<string>, response: DownloadResponse): AfterDownload {
  const fresh = new Map<string, LinkPlaylist>();
  const busy: string[] = [];
  const changed: string[] = [];
  const deselect: string[] = [];
  const jobIds: string[] = [];
  const problems: { name: string; text: string }[] = [];
  for (const r of response.results) {
    if (r.status === "started") {
      deselect.push(r.name);
      if (r.job_id) jobIds.push(r.job_id);
    } else if (r.status === "changed") {
      changed.push(r.name);
      if (r.playlist) fresh.set(r.name, r.playlist);
    } else if (r.status === "busy") {
      busy.push(r.name);
    } else if (r.status === "error") {
      problems.push({ name: r.name, text: r.message || "Não consegui começar este download." });
    } else {
      problems.push({ name: r.name, text: SKIP_TEXT[r.reason] ?? "Esta playlist ficou de fora." });
    }
  }
  const next = playlists.map((p) => {
    if (!isLink(p)) return p;
    const f = fresh.get(p.name);
    if (f) return f;
    return busy.includes(p.name) ? { ...p, busy: true } : p;
  });
  return {
    playlists: next,
    deselected: new Set([...deselected, ...deselect]),
    deselect,
    started: deselect.length,
    jobIds,
    changed,
    busy,
    problems,
    needsConfirm: changed.length > 0,
  };
}

/** Frase do resultado do download (vazia se nada começou nem mudou). */
export function resultNote(started: number, changed: number): string {
  const parts: string[] = [];
  if (started > 0) parts.push(`${plural(started, "playlist começou", "playlists começaram")} a baixar.`);
  if (changed > 0) parts.push(`${plural(changed, "playlist mudou", "playlists mudaram")} desde a leitura. Confira o resumo novo e confirme de novo.`);
  return parts.join(" ");
}

// ───────────── o que a pessoa fez, guardado fora da Biblioteca ─────────────
// O estado do servidor volta pelo GET ao reabrir a Biblioteca; o que só existe na tela (as marcas
// desfeitas, o resultado do último download e o resumo fechado) fica aqui, no módulo.

export interface DownloadOutcome {
  note: string;
  problems: { name: string; text: string }[];
  /** começou pelo menos um download: oferecer o atalho para Downloads */
  started: number;
  needsConfirm: boolean;
}

export interface RefreshMemory {
  deselected: Set<string>;
  outcome: DownloadOutcome | null;
  hidden: boolean;
}

let memory: RefreshMemory = { deselected: defaultDeselected(), outcome: null, hidden: false };

export function rememberRefresh(next: RefreshMemory): void {
  memory = { ...next, deselected: new Set(next.deselected) };
}

export function recallRefresh(): RefreshMemory {
  return { ...memory, deselected: new Set(memory.deselected) };
}

export function resetRefreshMemory(): void {
  memory = { deselected: defaultDeselected(), outcome: null, hidden: false };
}
