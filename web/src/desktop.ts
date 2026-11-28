/**
 * Rodando na janela do app (trackport --app, ou o instalador do Windows), não no navegador. A
 * janela abre com ?desktop=1; a navegação usa só o hash, então o parâmetro continua na URL.
 */
export const DESKTOP = new URLSearchParams(location.search).get("desktop") === "1";
