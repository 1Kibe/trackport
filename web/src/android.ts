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
