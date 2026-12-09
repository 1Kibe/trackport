/* ícones, músicas e capas: compartilhado pelos mockups */
const P = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z", download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  settings: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  arrowRight: "M5 12h14M13 6l6 6-6 6", check: "M5 12.5 10 17l9-10", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  loader: "M12 3a9 9 0 1 0 9 9", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", pause: "M8 5v14M16 5v14",
  shuffle: "M4 7h3c2.2 0 3.6 1 4.8 3l.4.8c1.2 2.2 2.6 3.2 4.8 3.2h3M17 4l3 3-3 3M4 17h3c1.3 0 2.3-.4 3.1-1.1M13.8 8.1C14.6 7.4 15.6 7 17 7h3M17 14l3 3-3 3",
  repeat: "M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3", queue: "M4 6h12M4 11h12M4 16h7M15 15.5v-1.5a2 2 0 1 1-2 2M20 14v6",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z", timer: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 1.5M10 3h4",
  lyrics: "M4 6h16M4 10h10M4 14h16M4 18h8", more: "M6 12h.01M12 12h.01M18 12h.01", moreV: "M12 6h.01M12 12h.01M12 18h.01",
  play: "M8 5.5v13l11-6.5z", close: "M6 6l12 12M18 6 6 18", moon: "M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  music: "M9 18V5.5l11-2V16M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 9.5l11-2",
  chevronRight: "M9 6l6 6-6 6", chevronDown: "M6 9l6 6 6-6", skipBack: "M5 5h2.5v14H5zM19.5 5.5l-10 6.5 10 6.5z", skipForward: "M16.5 5H19v14h-2.5zM4.5 5.5l10 6.5-10 6.5z",
  headphones: "M4 15v-3a8 8 0 0 1 16 0v3M4 15h3v5H5a1 1 0 0 1-1-1zM20 15h-3v5h2a1 1 0 0 0 1-1z", info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01", alert: "M12 9v4M12 16.5h.01M10.3 4 2.7 17.4A2 2 0 0 0 4.4 20.4h15.2a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z",
  history: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2", chart: "M5 20V10M12 20V4M19 20v-7", copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
  sort: "M7 4v16M4 17l3 3 3-3M14 6h7M14 12h5M14 18h3", trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  nback: "M16 5v14L6 12z", nhome: "M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z", nrec: "M7 7h10v10H7z", plus: "M12 5v14M5 12h14",
};
const CHEIO = new Set(["play", "skipBack", "skipForward"]);
const ic = (n, s = 22, sw = 1.9, fill) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="${fill || (CHEIO.has(n) ? "currentColor" : "none")}" stroke="currentColor" stroke-width="${["more", "moreV"].includes(n) ? 3.2 : sw}" stroke-linecap="round" stroke-linejoin="round"><path d="${P[n]}"/></svg>`;
const S = [["cb8f7aac4b30ea73", "Manhã Vermelha", "Kaio Nami"], ["7fa5866462871fea", "Noite Sem Fim", "Aurora Vesper"], ["85ee5f403f00bdb2", "Mesa Para Dois", "Os Lampiões"],
  ["1de0636f340c7e09", "Céu de Março", "Lina Arvoredo"], ["b09dfd43e3a51214", "Ilha Quieta", "Cipreste"], ["d265703b4ef58b28", "Órbita Lenta", "Orquestra Nebulosa"],
  ["2c12ebe47212c2b0", "Doze Casas", "Íris Valente"], ["b067795485f79b4c", "Vapor e Luar", "Os Trilhos"]];
const cv = (i) => `background-image:url(assets/c-${S[i][0]}.jpg)`;
const mos = (...ix) => ix.map((i) => `<i style="${cv(i)}"></i>`).join("");
const eq = `<div class="eqico"><b style="height:9px"></b><b style="height:16px"></b><b style="height:12px"></b></div>`;
const linha = (i, toca) => `<div class="arr" data-i="${i}"><div class="acao-fundo">${ic("queue", 20)} Tocar a seguir</div><div class="row ${toca ? "toca" : ""}"><div class="capa ${toca ? "eq" : ""}" style="${cv(i)}">${toca ? eq : ""}</div>
  <div class="txt"><div class="t1">${S[i][1]}</div><div class="t2">${S[i][2]}</div></div><div class="mais">${ic("moreV", 22)}</div></div></div>`;
