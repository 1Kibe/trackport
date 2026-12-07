/**
 * Rodando dentro do app Android: a mesma interface aparece numa WebView aberta com ?android=1, e o
 * app expõe a ponte window.TrackPortAndroid. Aqui somem os recursos que só fazem sentido no PC.
 */
export function isAndroid(search: string): boolean {
  return new URLSearchParams(search).get("android") === "1";
}

export const ANDROID = typeof location !== "undefined" && isAndroid(location.search);

/** Ponte nativa (Kotlin → JavaScript); os métodos recebem e devolvem só texto. */
export interface AndroidBridge {
  theme(name: string): void;
  media(json: string): void;
  checkUpdate(): string;
  installUpdate(): void;
  openExternal(url: string): void;
  takeSharedText(): string;
}

export function bridge(): AndroidBridge | null {
  if (typeof window === "undefined") return null;
  return (window as { TrackPortAndroid?: AndroidBridge }).TrackPortAndroid ?? null;
}

/** Como a interface chama o aparelho onde o TrackPort roda. */
export function deviceWord(): "celular" | "computador" {
  return ANDROID ? "celular" : "computador";
}

const LINK_HOSTS = ["spotify.com", "spotify.link", "deezer.com", "deezer.page.link", "youtube.com", "youtu.be"];

/** Primeiro link https de Spotify, Deezer ou YouTube/YouTube Music dentro de um texto compartilhado. */
export function extractLink(text: string): string | null {
  for (const raw of text.match(/https:\/\/[^\s<>"']+/g) ?? []) {
    const url = raw.replace(/[.,;:!?)\]]+$/, "");
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (LINK_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return url;
  }
  return null;
}

/** Resposta de checkUpdate(): versão mais nova (ou null se já está em dia). */
export function parseUpdate(json: string): { latest: string | null } | null {
  try {
    const data = JSON.parse(json) as { latest?: unknown };
    if (data.latest === null) return { latest: null };
    if (typeof data.latest === "string" && data.latest) return { latest: data.latest };
  } catch {
    /* JSON inválido */
  }
  return null;
}
