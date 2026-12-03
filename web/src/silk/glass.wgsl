// Vidro líquido dos painéis da interface, desenhado por cima da seda (silk.wgsl), que chega
// pronta numa textura: o vidro só lê essa textura em pontos desviados, o que deixa o shader
// pequeno (compila rápido) e barato. A lente segue a do liquidGL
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
  pointer: vec4f,             // interação fluida: ponteiro (xy) e deslocamento do vidro (zw), em px
  panes: array<vec4f, 12>,    // x, y, largura, altura em px de CSS (origem no topo); MAX_PANES em scene.ts
  style: array<vec4f, 12>,    // x = raio do canto, y = opacidade, z = índice do painel pai (-1: nenhum), w = nível
  clip: array<vec4f, 12>,     // esquerda, topo, direita e base da área que rola em que o painel está (px de CSS)
  fade: array<vec4f, 12>,     // x = o topo da área esmaece, y = a base esmaece (0 ou 1)
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var bg: texture_2d<f32>;
@group(0) @binding(2) var bg_sampler: sampler;

// Meia largura da rampa de antialias da borda, em px de CSS. O canvas tem 2 px de CSS por pixel, então
// a rampa tem 2 * EDGE de largura: cobertura do pixel por área, que o navegador reconstrói com pouca
// variação ao esticar o canvas. O painel que contém o pixel (d + INSET < EDGE), o corte do vidro em
// outer_glass (d + INSET > EDGE) e a rampa precisam combinar, senão a borda salta de pixel em pixel.
const EDGE: f32 = 1.0;
// Quanto a rampa vai para dentro do card, em px de CSS. Centrada na borda, ela deixa vidro fora da linha
// do card: 0,38 px em média, em 80 painéis medidos. Com 0,5 px, a média cai para 0,19 px, a borda fica
// de 0,33 a 0,70 px para dentro e o serrilhado do canto não muda.
const INSET: f32 = 0.5;

// a seda no ponto px (px de CSS, origem no topo); fora da tela, repete a borda
fn back(px: vec2f) -> vec3f {
  return textureSampleLevel(bg, bg_sampler, px / params.size, 0.0).rgb;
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

// Lente: para o pixel px dentro do painel, devolve onde ele enxerga (xy, já ampliado) e o desvio
// da borda (zw). inner = painel dentro de outro (lente menor, mais rasa).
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

// camada de leitura (escurece a seda refratada pelo `veil`, antes da tinta e dos brilhos: a borda
// holográfica continua clara), tinta leve (multiplicada no escuro, leitosa no claro, só o bastante
// para o texto ler) e os dois brilhos que passeiam pelo vidro, bem fracos. O painel de dentro lê o
// vidro do de fora, que já foi escurecido: ele não escurece de novo.
fn finish(seen: vec3f, px: vec2f, rect: vec4f, inner: bool) -> vec3f {
  let l = params.light;
  let c0 = seen * (1.0 - select(params.veil, 0.0, inner));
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
  if (pane_sd(px, rect, style.x) + INSET > EDGE) {
    return back(px);
  }
  return glass_at(px, rect, style, aberration);
}

// o vidro de primeiro nível em px, sem o corte da borda: o painel de dentro lê o de fora por aqui, e o
// que ele lê junto da borda do de fora continua no mesmo vidro em vez de saltar para a seda
fn glass_at(px: vec2f, rect: vec4f, style: vec4f, aberration: bool) -> vec3f {
  let o = lens(px, rect, style.x, false);
  let start = still(px, rect, false);
  let space = room(rect, vec4f(vec2f(0.0), params.size), false);
  let s = o.xy + o.zw;
  var c: vec3f;
  // sem fosco: o vidro mostra a seda com todo o detalhe; a separação de cores (aberration
  // 0.75) é proporcional ao desvio, então só aparece na borda, e cresce aos poucos
  if (aberration && dot(o.zw, o.zw) > 0.25) {
    let ch = o.zw * 0.75 * smoothstep(0.5, 1.0, length(o.zw));
    c = vec3f(back(reach(start, s - ch, space)).r, back(reach(start, s, space)).g, back(reach(start, s + ch, space)).b);
  } else {
    c = back(reach(start, s, space));
  }
  return finish(c, px, rect, false);
}

// vidro de um painel dentro de outro: refrata o vidro de fora, sem ler além da parte dele que está na tela
fn inner_glass(px: vec2f, rect: vec4f, style: vec4f, prect: vec4f, pstyle: vec4f) -> vec3f {
  let o = lens(px, rect, style.x, true);
  let start = still(px, rect, true);
  let space = room(rect, visible(prect), true);
  let s = o.xy + o.zw;
  var c: vec3f;
  if (dot(o.zw, o.zw) > 0.25) {
    let ch = o.zw * 0.24 * smoothstep(0.5, 1.0, length(o.zw));
    c = vec3f(
      glass_at(reach(start, s - ch, space), prect, pstyle, false).r,
      glass_at(reach(start, s, space), prect, pstyle, false).g,
      glass_at(reach(start, s + ch, space), prect, pstyle, false).b,
    );
  } else {
    c = glass_at(reach(start, s, space), prect, pstyle, false);
  }
  return finish(c, px, rect, true);
}

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  let px = uv0 * params.size;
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
    let di = pane_sd(px, r, m.x);
    // um painel cortado neste pixel não o toma de outro: senão abre um buraco no vidro de quem está atrás
    if (di + INSET < EDGE && clip_fade(px, params.clip[i], params.fade[i].xy) > 0.0 && (m.w > level || (m.w == level && di < d_in))) {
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
    if (abs(m.z - f32(inner)) < 0.5) {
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

  let coverage = clamp(0.5 - (d_in + INSET) / (2.0 * EDGE), 0.0, 1.0) * style.y * clip_fade(px, clip, fl);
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
