// Vidro líquido dos painéis da interface, desenhado por cima da seda. A seda chega como um campo em
// baixa resolução (silk.wgsl: b, k e a dobra D); aqui, em resolução maior, ela vira cor (paleta, tons do
// tema e a capa da música) em cada ponto que o vidro lê, desviado pela lente. A lente segue a do liquidGL
// (https://github.com/naughtyduk/liquidGL, MIT © NaughtyDuk): o miolo amplia o que está atrás, a
// faixa da borda desvia a leitura para fora (forte só no fio da borda, edge^10), com separação
// de cores proporcional ao desvio, tinta leve e dois brilhos fracos que passeiam. Painéis dentro
// de painéis empilham: a lente de dentro refrata o vidro de fora. A mesma conta existe em GLSL em
// webgl.ts.

struct Params {
  time: f32,
  light: f32,
  count: f32,
  veil: f32,                  // camada de leitura do fundo conforme a música (0 a 1): escurece a seda sob o texto
  size: vec2f,                // tamanho da tela em px de CSS
  silk_light: f32,            // tema da seda (light é o do vidro): com o fundo conforme a música, 0 em qualquer tema
  pointer: vec4f,             // interação fluida: ponteiro (xy) e deslocamento do vidro (zw), em px
  panes: array<vec4f, 12>,    // x, y, largura, altura em px de CSS (origem no topo); MAX_PANES em scene.ts
  style: array<vec4f, 12>,    // x = raio do canto, y = opacidade, z = índice do painel pai (-1: nenhum), w = nível
  clip: array<vec4f, 12>,     // esquerda, topo, direita e base da área que rola em que o painel está (px de CSS)
  fade: array<vec4f, 12>,     // x = o topo da área esmaece, y = a base esmaece (0 ou 1)
  dark_colors: array<vec4f, 4>,  // base, onda, transição e brilho do tema escuro (rgb)
  light_colors: array<vec4f, 4>, // as mesmas do tema claro
  tint: vec2f,                   // [escuro, claro]: 1 mantém os tons extras da Original
  edge: vec2f,                   // meia rampa da borda e quanto ela entra no card, em px de CSS (edgeOf em field.ts)
  // Fundo conforme a música: quanto da capa A e da capa B aparece (0 a 1) e o peso da B na mistura.
  cover: vec4f,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var bg: texture_2d<f32>;
@group(0) @binding(2) var bg_sampler: sampler;
@group(0) @binding(3) var cover_a: texture_2d<f32>;
@group(0) @binding(4) var cover_b: texture_2d<f32>;
@group(0) @binding(5) var cover_sampler: sampler;

// Espelha a coordenada fora de 0 a 1: a capa não acaba na borda, ela reflete.
fn mirror(t: vec2f) -> vec2f {
  return abs(t - 2.0 * floor(t / 2.0) - vec2f(1.0));
}
// Capa quase pura: de 80% da intensidade da capa para cima, a seda pesa cada vez menos nela. `f` vai
// de 0 (até 80%, o visual aprovado) a 1 (100%): as dobras deformam menos a imagem (de 1 para 0,35) e a
// sombra da seda cai de 0,22 + 1,25 * shade para 0,85 + 0,3 * shade (a capa fica entre 0,85 e 1,15).
fn pureness(q: f32) -> f32 {
  return smoothstep(0.8, 1.0, q);
}
fn cover_light(shade: f32, f: f32) -> f32 {
  return mix(0.22 + 1.25 * shade, 0.85 + 0.3 * shade, f);
}
fn cover_uv(base: vec2f, d: vec2f, f: f32) -> vec2f {
  return mirror(base + (1.0 - 0.65 * f) * d);
}
// a capa sem a dobra: proporção da tela, escala e deslocamento do mockup aprovado
fn cover_base(px: vec2f) -> vec2f {
  let uv = vec2f(px.x / params.size.x, 1.0 - px.y / params.size.y);
  return vec2f(uv.x * params.size.x / params.size.y, uv.y) * 0.55 + vec2f(0.13, 0.27);
}
// nível de mip das capas no ponto que o pixel lê (sem a lente, calculado no topo de fs_main; na faixa da
// borda do vidro, pela leitura desviada: ver lens_lod)
var<private> lod_a: f32;
var<private> lod_b: f32;
// variação da coordenada das capas A e B (sem a lente) de um pixel do vidro para o vizinho: x em xy, y em zw
var<private> grad_a: vec4f;
var<private> grad_b: vec4f;

// Nível de mip de uma capa: g é a variação da coordenada dela por pixel do vidro (x em xy, y em zw); jx e
// jy, quanto o ponto lido anda, em pixels do vidro, quando o pixel anda um pixel em x e em y.
fn cover_mip(g: vec4f, jx: vec2f, jy: vec2f) -> f32 {
  return max(0.0, log2(max(length(g.xy * jx.x + g.zw * jx.y), length(g.xy * jy.x + g.zw * jy.y)) * 512.0));
}

// a cor da seda no ponto px (px de CSS, origem no topo). Capa na seda: a mesma dobra deforma as
// coordenadas da capa, e a luz e a sombra da seda (a luminância dela, de 0 sombra a 1 crista) iluminam a
// capa. Uma capa que sai e outra que entra se misturam pelo peso de B. Conta do mockup aprovado.
fn silk_at(px: vec2f) -> vec3f {
  let fld = textureSampleLevel(bg, bg_sampler, px / params.size, 0.0);
  let b = fld.x;
  let k = fld.y;
  let l = params.silk_light;
  let c0 = mix(params.dark_colors[0].rgb, params.light_colors[0].rgb, l);
  let c1 = mix(params.dark_colors[1].rgb, params.light_colors[1].rgb, l);
  let c2 = mix(params.dark_colors[2].rgb, params.light_colors[2].rgb, l);
  let c3 = mix(params.dark_colors[3].rgb, params.light_colors[3].rgb, l);
  var c = mix(c0, c1, smoothstep(0.04, 0.4, b));
  c = mix(c, c2, smoothstep(0.38, 0.72, b));
  c = mix(c, c3, smoothstep(0.68, 0.98, b));
  // tons extras só da Original: dourado no escuro e lilás no claro; o branco vale para todas
  c += 0.05 * (1.0 - l) * params.tint.x * vec3f(0.9, 0.7, 0.35) * k;
  c = mix(c, vec3f(1.0), l * 0.62 * k);
  c = mix(c, c * vec3f(0.86, 0.85, 0.98), l * params.tint.y * (1.0 - smoothstep(0.0, 0.3, b)));
  let qa = params.cover.x;
  let qb = params.cover.y;
  if (qa > 0.0 || qb > 0.0) {
    let lum = vec3f(0.299, 0.587, 0.114);
    let shade = clamp(dot(c, lum) / max(dot(c3, lum), 0.001), 0.0, 1.0);
    let base = cover_base(px);
    var ca = c;
    var cb = c;
    if (qa > 0.0) {
      let fa = pureness(qa);
      ca = mix(c, textureSampleLevel(cover_a, cover_sampler, cover_uv(base, fld.zw, fa), lod_a).rgb * cover_light(shade, fa) + 0.10 * k * (1.0 - fa), qa);
    }
    if (qb > 0.0) {
      let fb = pureness(qb);
      cb = mix(c, textureSampleLevel(cover_b, cover_sampler, cover_uv(base, fld.zw, fb), lod_b).rgb * cover_light(shade, fb) + 0.10 * k * (1.0 - fb), qb);
    }
    c = mix(ca, cb, params.cover.z);
  }
  return c;
}

// params.edge.x: meia largura da rampa de antialias da borda, em px de CSS: meio pixel do vidro, então a
// rampa tem um pixel de largura (cobertura do pixel por área, que o navegador reconstrói com pouca
// variação ao esticar o canvas). O painel que contém o pixel (d + edge.y < edge.x), o corte do vidro em
// outer_glass (d + edge.y > edge.x) e a rampa precisam combinar, senão a borda salta de pixel em pixel.
// params.edge.y: quanto a rampa vai para dentro do card (um quarto de pixel do vidro). Centrada na borda,
// ela deixaria vidro fora da linha do card.

// Painéis longe do pixel ficam fora da conta, em px de CSS: além da margem, a sombra deles é menor que
// meio degrau de cor (ver glass-cull.test.ts). Primeiro nível (sombra 8 px abaixo, queda de 16 px) e filhos.
const CULL_TOP: f32 = 96.0;
const CULL_KIDS: f32 = 64.0;

// a seda no ponto px (px de CSS, origem no topo); fora da tela, repete a borda
fn back(px: vec2f) -> vec3f {
  return silk_at(px);
}

// distância até a borda de um retângulo arredondado centrado na origem (negativa dentro)
fn rounded_sd(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

// Largura, em px de CSS, em que o vidro some perto do topo e da base da área que rola. É a mesma
// distância da máscara do DOM (--scroll-fade em styles.css) e de FADE em scene.ts.
const FADE: f32 = 28.0;

// Quanto do vidro de um painel aparece neste pixel: fora do retângulo da área que rola vale 0 (corte seco,
// sombras incluídas); perto do topo e da base some em rampa linear, mas só do lado com mais conteúdo, como a
// máscara dos cards. A conta é separável (vertical x horizontal), sem iso-linhas diagonais nos cantos; nas
// laterais o corte é seco. Sem área que rola, o recorte é enorme e vale 1.
fn clip_fade(px: vec2f, clip: vec4f, fl: vec2f) -> f32 {
  let top = select(clamp(px.y - clip.y + 0.5, 0.0, 1.0), clamp((px.y - clip.y) / FADE, 0.0, 1.0), fl.x > 0.5);
  let bottom = select(clamp(clip.w - px.y + 0.5, 0.0, 1.0), clamp((clip.w - px.y) / FADE, 0.0, 1.0), fl.y > 0.5);
  let h = clamp(px.x - clip.x + 0.5, 0.0, 1.0) * clamp(clip.z - px.x + 0.5, 0.0, 1.0);
  return top * bottom * h;
}

fn pane_sd(px: vec2f, rect: vec4f, radius: f32) -> f32 {
  let b = rect.zw * 0.5;
  return rounded_sd(px - rect.xy - b, b, radius);
}

// Meia largura da faixa em que a lente faz a curva de cada canto, em fração da largura da lente (bevel).
const FAN: f32 = 0.35;

// Canto da lente: direção do desvio (xy) e distância até a borda (z). Nos lados retos, o desvio é
// perpendicular à borda (a direção radial do liquidGL fica quase paralela à borda em painéis altos e
// esticaria o fundo em listras). Trocar de lado de uma vez na diagonal do canto marca uma linha no vidro.
// Por isso, numa faixa de k px para cada lado da diagonal, a direção gira aos poucos e a quina da
// distância fica redonda; fora da faixa, vale só o lado mais próximo.
fn corner(p: vec2f, b: vec2f, r: f32, bevel: f32) -> vec3f {
  let q = abs(p) - b + vec2f(r);
  // pelo menos o raio do canto, sem encostar na faixa do canto vizinho
  let k = max(min(max(r, FAN * bevel), min(b.x, b.y) - bevel), 0.001);
  let t = clamp((q.x - q.y) / k, -1.0, 1.0);
  // na borda vale a curva do painel (len = r), que passa para a quina arredondada até o centro da curva
  let len = length(max(q, vec2f(0.0)));
  let side = max(q.x, q.y) + 0.25 * k * (1.0 - abs(t)) * (1.0 - abs(t));
  let depth = r - mix(side, len, smoothstep(0.0, max(r, 0.001), len));
  // normal de um arco de raio k, que começa e termina sem quina junto dos lados retos
  let h = sqrt(2.0 - t * t);
  let n = 0.5 * vec2f(h + t, h - t);
  return vec3f(sign(p) * normalize(n * smoothstep(vec2f(0.0), vec2f(0.5), n)), depth);
}

// a parte do painel que está na tela (um painel pode ser bem mais alto que ela, como a lista
// de faixas); devolve x, y, largura e altura
fn visible(rect: vec4f) -> vec4f {
  let lo = max(rect.xy, vec2f(0.0));
  let hi = max(min(rect.xy + rect.zw, params.size), lo + vec2f(1.0));
  return vec4f(lo, hi - lo);
}

// onde o pixel px do painel lê sem desvio: a ampliação é em volta do centro da parte visível (em volta
// do centro do painel inteiro, um painel mais alto que a tela arrastaria o fundo ao rolar)
fn still(px: vec2f, rect: vec4f, inner: bool) -> vec2f {
  let vis = visible(rect);
  let focus = vis.xy + vis.zw * 0.5;
  return focus + (px - focus) / select(1.12, 1.05, inner);
}

// Quanto o desvio da última lente calculada cresce, por px de CSS, em direção à borda (a derivada dele pela
// profundidade): na faixa da borda, a leitura anda isso a mais por px nessa direção (ver lens_lod).
var<private> squeeze: f32;

// Lente: para o pixel px dentro do painel, devolve onde ele enxerga (xy, já ampliado) e o desvio
// da borda (zw). inner = painel dentro de outro (lente menor, mais rasa). Guarda também squeeze.
fn lens(px: vec2f, rect: vec4f, radius: f32, inner: bool) -> vec4f {
  let b = rect.zw * 0.5;
  let center = rect.xy + b;
  let short = min(rect.z, rect.w);
  // interação fluida (deformPoint do liquidGL): perto do ponteiro o vidro escorrega na direção
  // do movimento; só a lente se deforma, a borda do painel continua no lugar
  let f = params.pointer;
  let influence = 1.0 - smoothstep(0.0, 0.45 * short, length(px - f.xy));
  let pd = px - f.zw * influence;
  let p = pd - center;
  // valores da demo chromatic-aberration do liquidGL: modo "sport" nos painéis (refraction
  // 0.022, bevelDepth 0.13, bevelWidth 0.22, magnify 1.12) e "eco" nas lentes de dentro
  // (0.022, 0.07, 0.137); o desvio é medido em fração da largura da tela
  let bevel = select(0.22, 0.137, inner) * short;
  let c = corner(p, b, radius, bevel);
  let edge = 1.0 - smoothstep(0.0, bevel, c.z);
  let amount = (edge * 0.022 + pow(edge, 10.0) * select(0.13, 0.07, inner)) * params.size.x;
  let centre_blend = smoothstep(0.15, 0.45, length(p / short));
  let u = clamp(c.z / bevel, 0.0, 1.0);
  squeeze = (0.022 + 10.0 * pow(edge, 9.0) * select(0.13, 0.07, inner)) * params.size.x * 6.0 * u * (1.0 - u) / bevel * centre_blend;
  return vec4f(still(pd, rect, inner), c.xy * amount * centre_blend);
}

// Folga de cada lado do painel até a borda da área em que ele pode ler (x e y: esquerda e cima; z e w:
// direita e baixo), contada de onde a borda do painel lê sem desvio. É a mesma ao longo de todo o lado.
fn room(rect: vec4f, area: vec4f, inner: bool) -> vec4f {
  let vis = visible(rect);
  let slack = vis.zw * 0.5 * (1.0 - 1.0 / select(1.12, 1.05, inner));
  return max(vec4f(vis.xy - area.xy, area.xy + area.zw - vis.xy - vis.zw) + slack.xyxy, vec4f(1.0));
}

// Leva a leitura de start (sem desvio) até to: o desvio fica igual até metade da folga daquele lado e,
// dali em diante, encolhe sem chegar à borda. Assim a leitura não sai da área nem volta de uma vez para a
// leitura sem desvio, o que marcava uma linha paralela à borda dos painéis perto da borda da tela.
fn reach(start: vec2f, to: vec2f, space: vec4f) -> vec2f {
  let d = to - start;
  let knee = 0.5 * select(space.xy, space.zw, d > vec2f(0.0));
  let over = max(abs(d) - knee, vec2f(0.0));
  return start + sign(d) * (min(abs(d), knee) + over * knee / (over + knee));
}

// A derivada de reach em cada eixo: perto da borda da tela, onde o desvio é contido, a leitura anda menos.
fn reach_slope(start: vec2f, to: vec2f, space: vec4f) -> vec2f {
  let d = to - start;
  let knee = 0.5 * select(space.xy, space.zw, d > vec2f(0.0));
  let r = knee / (max(abs(d) - knee, vec2f(0.0)) + knee);
  return r * r;
}

// Perto da borda, a lente espreme o fundo: o desvio para fora cresce em direção à borda, então um pixel do
// vidro chega a ler vários px de CSS nessa direção. A capa é lida no nível de mip dessa leitura; com o nível
// sem a lente, a faixa colorida da refração saía em degraus. n é a direção do desvio e g, quanto a leitura
// anda a mais em cada eixo por px na direção n (squeeze × reach_slope). Devolve os níveis de A e de B.
fn lens_lod(n: vec2f, g: vec2f) -> vec2f {
  let jx = vec2f(1.0, 0.0) + g * n * n.x;
  let jy = vec2f(0.0, 1.0) + g * n * n.y;
  return vec2f(cover_mip(grad_a, jx, jy), cover_mip(grad_b, jx, jy));
}

// camada de leitura (escurece a seda refratada pelo `veil`, antes da tinta e dos brilhos: a borda
// holográfica continua clara), tinta leve (multiplicada no escuro, leitosa no claro, só o bastante
// para o texto ler) e os dois brilhos que passeiam pelo vidro, bem fracos. O painel de dentro lê o
// vidro do de fora, que já foi escurecido: ele não escurece de novo.
fn finish(seen: vec3f, px: vec2f, rect: vec4f, inner: bool) -> vec3f {
  let l = params.light;
  // a camada de leitura escurece no tema escuro e clareia (leite) no claro
  let v = select(params.veil, 0.0, inner);
  let c0 = mix(seen * (1.0 - v), mix(seen, vec3f(1.0), v), l);
  let dye = select(vec4f(0.1, 0.11, 0.26, 0.3), vec4f(0.0, 0.0, 0.0, 0.2), inner);
  var c = mix(c0, c0 * dye.rgb, dye.a * (1.0 - l));
  c = mix(c, vec3f(1.0), select(0.12, 0.18, inner) * l);
  let vis = visible(rect);
  let uv = (px - vis.xy) / vis.zw;
  let t = params.time;
  let lp1 = vec2f(sin(t * 0.2), cos(t * 0.3)) * 0.6 + 0.5;
  let lp2 = vec2f(sin(-t * 0.4 + 1.5), cos(t * 0.25 - 0.5)) * 0.6 + 0.5;
  let h = smoothstep(0.4, 0.0, distance(uv, lp1)) * 0.05 + smoothstep(0.5, 0.0, distance(uv, lp2)) * 0.04;
  return c + vec3f(h);
}

// vidro de um painel de primeiro nível; fora dele, a seda pura (o vidro vai até EDGE - INSET além da borda,
// onde a rampa de antialias termina)
fn outer_glass(px: vec2f, rect: vec4f, style: vec4f, aberration: bool) -> vec3f {
  if (pane_sd(px, rect, style.x) + params.edge.y > params.edge.x) {
    return back(px);
  }
  return glass_at(px, rect, style, aberration);
}

// o vidro de primeiro nível em px, sem o corte da borda: o painel de dentro lê o de fora por aqui, e o
// que ele lê junto da borda do de fora continua no mesmo vidro em vez de saltar para a seda
fn glass_at(px: vec2f, rect: vec4f, style: vec4f, aberration: bool) -> vec3f {
  let o = lens(px, rect, style.x, false);
  let sq = squeeze;
  let start = still(px, rect, false);
  let space = room(rect, vec4f(vec2f(0.0), params.size), false);
  let s = o.xy + o.zw;
  var c: vec3f;
  // sem fosco: o vidro mostra a seda com todo o detalhe; a separação de cores (aberration
  // 0.75) é proporcional ao desvio, então só aparece na borda, e cresce aos poucos
  if (aberration && dot(o.zw, o.zw) > 0.25) {
    let q = reach(start, s, space);
    let lods = lens_lod(normalize(o.zw), sq * reach_slope(start, s, space));
    lod_a = lods.x;
    lod_b = lods.y;
    let ch = o.zw * 0.75 * smoothstep(0.5, 1.0, length(o.zw));
    c = vec3f(back(reach(start, s - ch, space)).r, back(q).g, back(reach(start, s + ch, space)).b);
  } else {
    c = back(reach(start, s, space));
  }
  return finish(c, px, rect, false);
}

// vidro de um painel dentro de outro: refrata o vidro de fora, sem ler além da parte dele que está na tela
fn inner_glass(px: vec2f, rect: vec4f, style: vec4f, prect: vec4f, pstyle: vec4f) -> vec3f {
  let o = lens(px, rect, style.x, true);
  let sq = squeeze;
  let start = still(px, rect, true);
  let space = room(rect, visible(prect), true);
  let s = o.xy + o.zw;
  var c: vec3f;
  if (dot(o.zw, o.zw) > 0.25) {
    // só a lente deste painel: a do vidro de fora, onde ele lê, fica de fora da conta
    let q = reach(start, s, space);
    let lods = lens_lod(normalize(o.zw), sq * reach_slope(start, s, space));
    lod_a = lods.x;
    lod_b = lods.y;
    let ch = o.zw * 0.24 * smoothstep(0.5, 1.0, length(o.zw));
    c = vec3f(
      glass_at(reach(start, s - ch, space), prect, pstyle, false).r,
      glass_at(q, prect, pstyle, false).g,
      glass_at(reach(start, s + ch, space), prect, pstyle, false).b,
    );
  } else {
    c = glass_at(reach(start, s, space), prect, pstyle, false);
  }
  return finish(c, px, rect, true);
}

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  let px = uv0 * params.size;
  // nível de mip das capas: pela variação da coordenada da capa (sem a lente) de um pixel do vidro para o
  // outro. Derivada só vale em fluxo uniforme: por isso aqui, antes de qualquer if.
  let d0 = textureSampleLevel(bg, bg_sampler, px / params.size, 0.0).zw;
  let base0 = cover_base(px);
  let ta = base0 + (1.0 - 0.65 * pureness(params.cover.x)) * d0;
  let tb = base0 + (1.0 - 0.65 * pureness(params.cover.y)) * d0;
  grad_a = vec4f(dpdx(ta), dpdy(ta));
  grad_b = vec4f(dpdx(tb), dpdy(tb));
  lod_a = cover_mip(grad_a, vec2f(1.0, 0.0), vec2f(0.0, 1.0));
  lod_b = cover_mip(grad_b, vec2f(1.0, 0.0), vec2f(0.0, 1.0));
  let lod_a0 = lod_a;
  let lod_b0 = lod_b;
  let l = params.light;
  let n = i32(params.count);
  let shadow_k = mix(0.24, 0.09, l);

  // painel mais interno que contém o pixel (com EDGE - INSET de folga para o antisserrilhado da borda)
  // e a sombra dos painéis de primeiro nível sobre a seda
  var inner = -1;
  var d_in = 1e6;
  var level = -1.0;
  var rect = vec4f(0.0);
  var style = vec4f(0.0);
  var clip = vec4f(0.0);
  var fl = vec2f(0.0);
  var shade_top = 0.0;
  for (var i = 0; i < 12; i++) {
    if (i >= n) {
      break;
    }
    let r = params.panes[i];
    let m = params.style[i];
    if (any(px < r.xy - vec2f(CULL_TOP)) || any(px > r.xy + r.zw + vec2f(CULL_TOP))) {
      continue;
    }
    let di = pane_sd(px, r, m.x);
    // um painel cortado neste pixel não o toma de outro: senão abre um buraco no vidro de quem está atrás
    if (di + params.edge.y < params.edge.x && clip_fade(px, params.clip[i], params.fade[i].xy) > 0.0 && (m.w > level || (m.w == level && di < d_in))) {
      inner = i;
      d_in = di;
      level = m.w;
      rect = r;
      style = m;
      clip = params.clip[i];
      fl = params.fade[i].xy;
    }
    if (m.w < 0.5) {
      shade_top = max(shade_top, m.y * clip_fade(px, params.clip[i], params.fade[i].xy) * exp(-max(pane_sd(px - vec2f(0.0, 8.0), r, m.x), 0.0) / 16.0));
    }
  }
  if (inner < 0) {
    return vec4f(back(px) * (1.0 - shade_top * shadow_k), 1.0);
  }

  // painel pai e sombra dos painéis filhos sobre este vidro
  var prect = vec4f(0.0);
  var pstyle = vec4f(0.0);
  var shade_kids = 0.0;
  for (var k = 0; k < 12; k++) {
    if (k >= n) {
      break;
    }
    let r = params.panes[k];
    let m = params.style[k];
    if (abs(style.z - f32(k)) < 0.5) {
      prect = r;
      pstyle = m;
    }
    if (abs(m.z - f32(inner)) < 0.5 && all(px > r.xy - vec2f(CULL_KIDS)) && all(px < r.xy + r.zw + vec2f(CULL_KIDS))) {
      shade_kids = max(shade_kids, m.y * clip_fade(px, params.clip[k], params.fade[k].xy) * exp(-max(pane_sd(px - vec2f(0.0, 5.0), r, m.x), 0.0) / 10.0));
    }
  }
  let nested = style.z > -0.5;

  var glass: vec3f;
  if (nested) {
    glass = inner_glass(px, rect, style, prect, pstyle);
  } else {
    glass = outer_glass(px, rect, style, true);
  }
  glass *= 1.0 - shade_kids * shadow_k;
  // o que fica atrás da borda do vidro é lido sem a lente
  lod_a = lod_a0;
  lod_b = lod_b0;

  let coverage = clamp(0.5 - (d_in + params.edge.y) / (2.0 * params.edge.x), 0.0, 1.0) * style.y * clip_fade(px, clip, fl);
  if (coverage >= 0.999) {
    return vec4f(glass, 1.0);
  }
  var base: vec3f;
  if (nested) {
    let own = style.y * clip_fade(px, clip, fl) * exp(-max(pane_sd(px - vec2f(0.0, 5.0), rect, style.x), 0.0) / 10.0);
    base = outer_glass(px, prect, pstyle, false) * (1.0 - own * shadow_k);
  } else {
    base = back(px) * (1.0 - shade_top * shadow_k);
  }
  return vec4f(mix(base, glass, coverage), 1.0);
}
