/* telas de áudio (conferir, qual é o áudio certo, trocar áudio, avisos e cartão de trocas):
   dados e blocos compartilhados pelo celular e pelo desktop. Usa ic, S e cv dos mockups. */
const ICONES_AUDIO = { chevronLeft: "M15 6l-6 6 6 6" };
const seg = (t) => { const [m, s] = t.split(":").map(Number); return m * 60 + s; };
const rel = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
/* músicas do "Conferir": i = índice em S, o = duração na origem, f = duração do arquivo */
const CONF = [{ i: 2, o: "3:07", f: "3:22" }, { i: 3, o: "4:03", f: "4:18" }, { i: 4, o: "4:22", f: "3:58" }, { i: 5, o: "4:36", f: "5:12" }, { i: 6, o: "3:25", f: "3:41" }];
const slug = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "-");
const dtxt = (d) => d === 0 ? "Mesma duração" : `${Math.abs(d) >= 60 ? rel(Math.abs(d)) : Math.abs(d) + " s"} ${d < 0 ? "a menos" : "a mais"}`;

/* as opções de uma música (mesmo texto do app): a do áudio atual só existe na troca */
function oaOpcoes(i, durOrig, atualDur) {
  const [, t, a] = S[i], o = seg(durOrig), c = (d) => rel(o + d);
  return [
    ...(atualDur ? [{ id: "atual", t, s: `YouTube Music · Canal: ${a} - Topic`, dur: atualDur, atual: true }] : []),
    { id: "a", t: `${t} (Áudio oficial)`, s: `YouTube Music · Canal: ${a}`, dur: c(0), d: 0, chips: [["ok", "Parece ser o certo"], ["", "Faixa do catálogo"]] },
    { id: "b", t: `${t} (ao vivo)`, s: `YouTube Music · Canal: ${a}`, dur: c(38), d: 38, chips: [["warn", "Versão diferente"]] },
    { id: "c", t: `${a} - ${t}`, s: `SoundCloud · Perfil: ${slug(a)}`, dur: c(2), d: 2, chips: [["ok", "Parece ser o certo"]] },
    { id: "d", t: `${t} (cover)`, s: "YouTube Music · Canal: Violão Caseiro", dur: c(-51), d: -51, chips: [["danger", "Outro canal"], ["danger", "Artista não aparece"]], rej: true },
  ];
}
const oaRow = (o, sel) => `<div class="oa ${sel === o.id ? "sel" : ""} ${o.atual ? "atual" : ""} ${o.rej ? "rej" : ""}" data-oa="${o.id}">
  <span class="oa-mark">${o.atual ? ic("headphones", 15, 2) : ic("check", 14, 3)}</span>
  <div class="oa-txt"><div class="oa-t">${o.t}</div><div class="oa-s">${o.s}</div>
    <div class="oa-l3"><div class="oa-d"><span class="num">${o.dur}</span>${o.atual ? "" : ` · <span class="dif ${Math.abs(o.d) >= 10 ? "warn" : ""}">${dtxt(o.d)}</span>`}</div>
    <div class="oa-chips">${o.atual ? `<span class="oa-chip acc">Áudio atual</span>` : ""}${(o.chips || []).map(([k, x]) => `<span class="oa-chip ${k}">${x}</span>`).join("")}</div></div>
    ${o.rej ? `<div class="oa-rej">${ic("alert", 14, 2)} Não combina com a sua música.</div>` : ""}</div>
  <span class="oa-ouvir">${ic("play", 13)} Ouvir</span></div>`;
const oaFinder = (aberto) => `<div class="oa-finder"><div class="oa-links"><span class="oa-link">Buscar com outras palavras</span><span class="oa-link">Colar outro link</span></div>
  ${aberto ? `<div class="oa-form"><div class="oa-input">Kaio Nami Manhã Vermelha</div><span class="oa-btn">${ic("search", 16, 2.2)} Buscar</span></div>
  <div class="oa-form"><div class="oa-input ph">Link do YouTube Music ou do SoundCloud</div><span class="oa-btn">${ic("link", 16, 2.2)} Adicionar</span></div>` : ""}</div>`;
const oaSkel = `<div class="oa-skel"><i></i><div><b></b><b style="width:55%"></b><b style="width:36%"></b></div></div>`.repeat(3);

/* o miolo da escolha: c = { i, dur, modo: "fila" | "troca" | "conferir", estado, sel, atualDur, erroItem } */
function oaCorpo(c) {
  if (c.estado === "carregando") return `<div class="oa-estado" role="status">${ic("loader", 20, 2.4)} Procurando opções de áudio…</div>${oaSkel}`;
  if (c.estado === "erro") return `<div class="oa-erro">${ic("alert", 18, 2)} Não consegui falar com o TrackPort.</div><div class="oa-dica">Confira se o TrackPort continua aberto e tente de novo.</div>`;
  const erro = c.erroItem ? `<div class="oa-erro">${ic("alert", 16, 2)} Não consegui baixar essa música. Tente de novo.</div>` : "";
  if (c.estado === "nenhuma") return `${erro}<div class="oa-sub">Não achei opções para escolher</div><div class="oa-dica">Tente buscar com outras palavras ou cole o link de um vídeo do YouTube ou de uma faixa do SoundCloud.</div>${oaFinder(true)}`;
  const ops = oaOpcoes(c.i, c.dur, c.modo === "troca" ? c.atualDur : "");
  return `${erro}<div class="oa-sub">${c.modo === "fila" ? "Escolha o áudio certo" : "Escolha o novo áudio"}</div>${ops.map((o) => oaRow(o, c.sel)).join("")}${oaFinder(false)}`;
}
const AVISO_SUBST = "O áudio atual será apagado quando o novo estiver pronto. Não será possível recuperá-lo.";
const oaAviso = () => `<div class="oa-aviso">${ic("alert", 16, 2)}<span>${AVISO_SUBST}</span></div>`;

/* cartão "Escolhas e trocas de áudio": linhas e totais (texto do app) */
const SW_LINHAS = [[2, "downloading", "Baixando 62%", 62], [3, "queued", "Na fila"], [5, "queued", "Na fila"], [1, "done", "Concluída"], [4, "error", "Erro: a música estava tocando"]];
const SW_TOTAIS = "2 na fila · 1 baixando · 6 concluídas · 1 com erro";
const SW_NOTA = "3 concluídas mais antigas saíram da lista para ela não crescer sem limite. Os totais continuam certos.";
const swIcone = (s) => s === "done" ? ic("check", 14, 2.4) : s === "error" ? ic("alert", 14, 2.2) : s === "downloading" ? ic("download", 14, 2.2) : ic("clock", 14, 2);
const swTom = { done: "ok", error: "mal", downloading: "vai", queued: "" };
const swLinha = ([i, s, txt, p]) => `<div class="sw-row"><div class="capa" style="${cv(i)}"></div><div class="txt"><div class="t1">${S[i][1]}</div>
  <div class="t2 sw-st ${swTom[s]}"><span class="sw-i">${swIcone(s)}</span><span class="num">${txt}</span></div></div>
  ${s === "error" ? `<span class="sw-chip">Tentar de novo</span>` : ""}${p ? `<div class="sw-bar"><i style="width:${p}%"></i></div>` : ""}</div>`;

/* avisos de troca (os mesmos do celular e do desktop) */
const AV = {
  andamento: (t, p) => `<div class="av vidro run"><span class="ic">${ic("loader", 20, 2.4)}</span><div class="tx">Trocando o áudio de ${t}</div><span class="pc num">${p}%</span><span class="ab">Ver</span><div class="av-bar"><i style="width:${p}%"></i></div></div>`,
  pronto: (t) => `<div class="av vidro ok"><span class="ic">${ic("check", 20, 2.4)}</span><div class="tx">Áudio trocado: ${t}</div><span class="ab">Ver</span><span class="ab x">${ic("close", 18, 2.2)}</span></div>`,
  falhou: (t) => `<div class="av vidro mal"><span class="ic">${ic("alert", 20, 2.2)}</span><div class="tx">Não consegui trocar o áudio de ${t}</div><span class="ab">Ver</span><span class="ab x">${ic("close", 18, 2.2)}</span></div>`,
  lote: () => `<div class="av vidro"><span class="ic" style="color:var(--ok)">${ic("check", 20, 2.4)}</span><div class="tx">3 trocas de áudio: 1 em andamento, 2 concluídas</div><span class="ab" style="text-align:right;line-height:1.2;width:100px;padding:0 6px 0 0">Ver em Downloads</span></div>`,
};
