/**
 * Rodando na janela do app (trackport --app, ou o instalador do Windows), não no navegador. A
 * janela abre com ?desktop=1; a navegação usa só o hash, então o parâmetro continua na URL.
 */
export const DESKTOP = new URLSearchParams(location.search).get("desktop") === "1";

/** Na janela do app: a barra de título acompanha o tema (preta no escuro, branca no claro). */
export function syncWindowTheme(theme: "dark" | "light") {
  if (!DESKTOP) return () => {};
  const apply = () => {
    const api = (window as { pywebview?: { api?: { theme?: (name: string) => Promise<boolean> } } }).pywebview?.api;
    void api?.theme?.(theme)?.catch(() => undefined);
  };
  apply();
  // a ponte do pywebview pode chegar depois do primeiro desenho
  window.addEventListener("pywebviewready", apply);
  return () => window.removeEventListener("pywebviewready", apply);
}
