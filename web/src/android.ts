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
  /** Busca de versão que trava a página até responder (até 8 s): só sem `startUpdateCheck`. */
  checkUpdate(): string;
  /** Começa a busca de versão sem travar a página; o app avisa com o evento "trackport-update". Ausente em versões antigas do app. */
  startUpdateCheck?(): void;
  /** A resposta da última busca (uma vez só); "" se não há. Ausente em versões antigas do app. */
  takeUpdateAnswer?(): string;
  installUpdate(): void;
  openExternal(url: string): void;
  takeSharedText(): string;
  /** Esconde (true) ou mostra (false) as barras do sistema. Ausente em versões antigas do app. */
  immersive?(on: boolean): void;
}

export function bridge(): AndroidBridge | null {
  if (typeof window === "undefined") return null;
  return (window as { TrackPortAndroid?: AndroidBridge }).TrackPortAndroid ?? null;
}

/** Pede tela cheia ao app. Falha da ponte (ou ponte antiga, sem o método) nunca pode quebrar a interface. */
export function setImmersive(on: boolean): void {
  try {
    bridge()?.immersive?.(on);
  } catch {
    // a tela cheia é só um enfeite: se a ponte falhar, segue sem ela
  }
}

/** Como a interface chama o aparelho onde o TrackPort roda. */
export function deviceWord(): "aparelho" | "computador" {
  return ANDROID ? "aparelho" : "computador";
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
