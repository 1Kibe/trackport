import { background } from "./background/store";
import { createLatestSender, titleBarBase } from "./background/windowBar";
import type { Theme } from "./theme";

/**
 * Rodando na janela do app (trackport --app, ou o instalador do Windows), não no navegador. A
 * janela abre com ?desktop=1; a navegação usa só o hash, então o parâmetro continua na URL.
 */
export const DESKTOP = new URLSearchParams(location.search).get("desktop") === "1";

type ThemeApi = { theme?: (name: string, base?: string | null) => Promise<boolean> };

/** Uma chamada por vez, com a escolha mais nova vencendo (ver createLatestSender). */
const sendBar = createLatestSender(async (theme, base) => {
  const api = (window as { pywebview?: { api?: ThemeApi } }).pywebview?.api;
  return (await api?.theme?.(theme, base)) === true;
});

/**
 * Na janela do app: a barra de título acompanha o tema. No escuro ela segue a cor Base das cores do
 * fundo (a Original continua como sempre); no claro continua branca.
 */
export function syncWindowTheme(theme: Theme) {
  if (!DESKTOP) return () => {};
  const apply = () => sendBar(theme, titleBarBase(theme, background.get()));
  apply();
  // a ponte do pywebview pode chegar depois do primeiro desenho
  window.addEventListener("pywebviewready", apply);
  // a troca de cor não redesenha o App: quem mexe nas cores só avisa quem assina
  const stop = background.subscribe(apply);
  return () => {
    window.removeEventListener("pywebviewready", apply);
    stop();
  };
}
