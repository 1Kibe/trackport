/**
 * Lógica das telas da lista colada (Início, guia e avisos do Spotify), sem React, para testar.
 * Textos de plans: telas 0 a 6 do desenho aprovado.
 */
import { plural } from "../format";
import { ListTooLong, looksLikePageText, MAX_TRACKS, type ParsedList, parseList, trackId, trackUrl } from "./parse";

/** Onde copiar a lista: só o app instalado entrega os links das músicas; o Spotify no navegador não. */
export const COPY_FROM = "app do Spotify instalado no computador";

/** Subtítulo do guia: só o caminho "Só o celular" (link da playlist) tem o limite de 100 músicas. */
export function guideSub(phoneOnly: boolean): string {
  return phoneOnly ? "Sem login e sem Premium." : "Sem login, sem Premium e sem o limite de 100.";
}

/** Atalho escrito do jeito de cada sistema: "Ctrl+A" ou "⌘A". */
export function combo(key: string, letter: string): string {
  return key === "⌘" ? `⌘${letter}` : `${key}+${letter}`;
}

/**
 * O aviso do guia: o Spotify aberto no navegador não serve para copiar a lista. Sem `key`, o texto vale para
 * qualquer sistema ("Ctrl+A (⌘A no Mac)").
 */
export function browserWarning(key?: string): string {
  const select = key ? combo(key, "A") : "Ctrl+A (⌘A no Mac)";
  return `Pelo navegador (open.spotify.com) não funciona: ${select} copia o texto da página inteira, sem os links das músicas, e Shift+clique também não traz a lista.`;
}

/** O aviso para o texto da página do Spotify, que não tem nenhum link de música. */
export function pageTextMessage(key = "Ctrl"): string {
  return `Isso parece o texto da página do Spotify, não os links das músicas. Abra a playlist no ${COPY_FROM}, use ${combo(key, "A")} e ${combo(key, "C")} e cole aqui.`;
}

export type Paste =
  | { kind: "empty" }
  /** um link (ou uma música só): segue como hoje */
  | { kind: "link"; link: string }
  /** duas ou mais músicas do Spotify */
  | { kind: "tracks"; parsed: ParsedList }
  /** playlist junto com músicas, ou vários links de playlist: uma playlist por vez */
  | { kind: "mixed" }
  /** o texto da página do Spotify (Ctrl+A no navegador), sem nenhum link de música */
  | { kind: "page_text" }
  | { kind: "too_long" };

const TOKENS = /\s+/;

/** Um link inteiro que não é de música (playlist, álbum, perfil...). Links grudados não contam. */
function otherLink(token: string): boolean {
  return /^https?:\/\/\S+$/i.test(token) && token.indexOf("://") === token.lastIndexOf("://") && !trackId(token);
}

function parseOrNull(text: string): ParsedList | null {
  try {
    return parseList(text, MAX_TRACKS);
  } catch (e) {
    if (e instanceof ListTooLong) return null;
    throw e;
  }
}

/** O que foi colado no campo do Início. */
export function classifyPaste(text: string): Paste {
  const trimmed = text.trim();
  if (!trimmed) return { kind: "empty" };
  const parsed = parseOrNull(text);
  if (!parsed) return { kind: "too_long" };
  // O texto da página (Ctrl+A no navegador) traz links do rodapé, até de playlist: sem música nenhuma, só avisa,
  // antes de qualquer link virar download.
  if (parsed.ids.length === 0 && looksLikePageText(text)) return { kind: "page_text" };
  const others = trimmed.split(TOKENS).filter(otherLink);
  if (others.length > 1 || (others.length === 1 && parsed.ids.length > 0)) return { kind: "mixed" };
  if (parsed.ids.length >= 2) return { kind: "tracks", parsed };
  if (parsed.ids.length === 1) {
    // a música colada sozinha segue como link; com repetidas ou texto em volta, só pelo id
    return { kind: "link", link: trackId(trimmed) ? trimmed : trackUrl(parsed.ids[0]) };
  }
  return { kind: "link", link: others[0] ?? trimmed };
}

export interface PasteAnswer {
  kind: "empty" | "ok" | "one" | "playlist" | "page" | "none" | "too_long";
  message: string;
  parsed: ParsedList | null;
  /** o link da playlist colado no lugar da lista */
  link?: string;
}

const TOO_LONG = "A lista é grande demais: o limite é de 10.000 músicas e 1 MB de texto.";
const SPOTIFY_PLAYLIST = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?playlist\/([A-Za-z0-9]{22})(?:[?#]\S*)?$/;

/** A resposta do guia logo depois de colar. `key`: a tecla do sistema (Ctrl ou ⌘). */
export function pasteAnswer(text: string, key = "Ctrl"): PasteAnswer {
  if (!text.trim()) return { kind: "empty", message: "", parsed: null };
  const parsed = parseOrNull(text);
  if (!parsed) return { kind: "too_long", message: TOO_LONG, parsed: null };
  const n = parsed.ids.length;
  if (n >= 2) {
    return { kind: "ok", message: `${n} músicas encontradas. Confira se esse número bate com o do Spotify.`, parsed };
  }
  if (n === 1) {
    return {
      kind: "one",
      message: `Só veio 1 música. Clique em um espaço vazio da linha, aperte ${combo(key, "A")} e só depois ${combo(key, "C")}.`,
      parsed,
    };
  }
  const link = text.trim();
  if (SPOTIFY_PLAYLIST.test(link)) {
    return {
      kind: "playlist",
      message: "Esse é o link da playlist. Ele traz até 100 músicas. Para trazer todas, copie a lista como mostramos acima.",
      parsed,
      link,
    };
  }
  if (looksLikePageText(text)) return { kind: "page", message: pageTextMessage(key), parsed };
  return {
    kind: "none",
    message: `Não encontramos músicas do Spotify. Copie de novo no ${COPY_FROM}, seguindo os passos acima.`,
    parsed,
  };
}

const CUT_PREFIXES = ["https://open.spotify.com/track/", "spotify:track:"];

/** A última linha é um link de música pela metade: a cópia pode ter sido cortada. */
export function looksCut(text: string): boolean {
  const last = text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1);
  if (!last || last.length < 8 || trackId(last)) return false;
  const low = last.toLowerCase();
  return CUT_PREFIXES.some((p) => p.startsWith(low) || low.startsWith(p));
}

/** Quanto deve levar a leitura: 0,7 s por música, arredondado para cima. */
export function readEstimate(count: number): string {
  const seconds = Math.ceil((count * 7) / 10); // em inteiros: 0,7 × 10 dá 7, e não 7,000…1
  if (seconds < 60) return seconds === 1 ? "1 segundo" : `uns ${seconds} segundos`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? "1 minuto" : `uns ${minutes} minutos`;
}

export type Device = "computer" | "phone";

/** O guia abre na aba do aparelho em uso: toque é celular. */
export function defaultDevice(coarsePointer: boolean): Device {
  return coarsePointer ? "phone" : "computer";
}

/** A tecla do sistema em uso (⌘ no Mac e no iPhone/iPad) e a outra, em segundo plano. */
export function modKeys(platform: string): { main: "Ctrl" | "⌘"; other: "Ctrl" | "⌘" } {
  return /mac|iphone|ipad|ipod/i.test(platform) ? { main: "⌘", other: "Ctrl" } : { main: "Ctrl", other: "⌘" };
}

export type Guide = "private" | "liked" | "paste_again";

/** Qual guia um código de erro abre (a interface nunca lê o texto do erro). */
export function guideFor(code: string): Guide | null {
  if (code === "private_playlist") return "private";
  if (code === "liked_needs_list") return "liked";
  if (code === "paste_list_again") return "paste_again";
  return null;
}

// ───────────── lembrete de voltar a playlist para privada (tela 2) ─────────────

const PLAYLIST_ID = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?playlist\/([A-Za-z0-9]{22})(?:[/?#]|$)/;
const ONLY_ID = /^[A-Za-z0-9]{22}$/;
const KEY = "trackport.private-reminders";
const MAX_REMINDERS = 50;

/** Só o id da playlist do Spotify (nunca o link, que pode ter o código `pt=`). */
export function spotifyPlaylistId(link: string): string | null {
  const m = link.trim().match(PLAYLIST_ID);
  return m ? m[1] : null;
}

interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface Mark {
  id: string;
  /** quando a pessoa passou pelo aviso (ms) */
  at: number;
}

/**
 * As playlists que passaram pelo aviso de privada: o id e quando (sobrevive a recarregar a página).
 * Nada mais é guardado: nem o link, nem o `pt=`.
 */
export function reminders(storage: KeyValue | null) {
  const read = (): Mark[] => {
    try {
      const value = JSON.parse(storage?.getItem(KEY) ?? "[]");
      if (!Array.isArray(value)) return [];
      return value.filter((v): v is Mark => typeof v?.id === "string" && ONLY_ID.test(v.id) && Number.isFinite(v.at));
    } catch {
      return [];
    }
  };
  const write = (marks: Mark[]) => {
    try {
      storage?.setItem(KEY, JSON.stringify(marks.slice(-MAX_REMINDERS).map(({ id, at }) => ({ id, at }))));
    } catch {
      /* sem espaço ou bloqueado: o lembrete só não sobrevive a recarregar */
    }
  };
  return {
    has: (id: string) => read().some((m) => m.id === id),
    /** quando a pessoa passou pelo aviso desta playlist (ms), ou null */
    since: (id: string) => read().find((m) => m.id === id)?.at ?? null,
    add: (id: string, at = Date.now()) => {
      if (!ONLY_ID.test(id)) return;
      write([...read().filter((m) => m.id !== id), { id, at }]);
    },
    remove: (id: string) => write(read().filter((m) => m.id !== id)),
  };
}

// o download começa um pouco antes ou depois do clique, e os relógios do celular e do computador podem diferir
const CLOCK_SLACK = 120_000;

/**
 * O lembrete aparece no download desta playlist que começou depois do aviso de privada e terminou sem
 * falhar, com músicas: nunca no próprio job que falhou por ela estar privada, nem num download de antes.
 */
export function remindsFor(
  job: { link: string; status: string; created_at: number; summary: { total: number } },
  marks: ReturnType<typeof reminders>,
): boolean {
  if ((job.status !== "done" && job.status !== "cancelled") || job.summary.total === 0) return false;
  const id = spotifyPlaylistId(job.link);
  const at = id ? marks.since(id) : null;
  return at !== null && job.created_at * 1000 >= at - CLOCK_SLACK;
}

/** O lembrete no fim do download, só para quem passou pelo aviso de playlist privada. */
export function reminderText(summary: { total: number; done: number }): string {
  const left = Math.max(0, summary.total - summary.done);
  if (left === 0) return "Tudo baixado! Você já pode deixar a playlist privada de novo.";
  const what = left === 1 ? "Faltou 1 música" : `Faltaram ${plural(left, "música", "músicas")}`;
  return `${what}. Tente de novo antes de deixar a playlist privada.`;
}
