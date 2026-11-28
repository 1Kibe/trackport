// Seda em movimento lento: ruído fractal deformado (domain warping) mapeado na paleta do TrackPort.
// light = 0 → azul-marinho, violeta e dourado; light = 1 → lavanda, lilás e creme.
//
// Por cima dela, o vidro líquido dos painéis da interface. A lente segue a do liquidGL
// (https://github.com/naughtyduk/liquidGL, MIT © NaughtyDuk): o miolo amplia o que está atrás,
// a faixa da borda desvia a amostra para fora (forte só no fio da borda, edge^10), com separação
// de cores proporcional ao desvio, tinta leve e dois brilhos fracos que passeiam.
// Como a seda é uma função da posição, o vidro não precisa de foto do fundo: ele calcula a seda
// no ponto desviado, com todo o detalhe (sem fosco). Painéis dentro de painéis empilham: a lente
// de dentro refrata o vidro de fora. A mesma conta existe em GLSL em webgl.ts.

struct Params {
  time: f32,
  light: f32,
  count: f32,
  size: vec2f,                // tamanho do canvas em px de CSS
  pointer: vec4f,             // interação fluida: ponteiro (xy) e deslocamento do vidro (zw), em px
  panes: array<vec4f, 12>,    // x, y, largura, altura em px de CSS (origem no topo); MAX_PANES em scene.ts
  style: array<vec4f, 12>,    // x = raio do canto, y = opacidade, z = índice do painel pai (-1: nenhum), w = nível
}
@group(0) @binding(0) var<uniform> params: Params;

fn hash2(p: vec2f) -> vec2f {
  let q = vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)));
  return -1.0 + 2.0 * fract(sin(q) * 43758.5453);
}

fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = dot(hash2(i), f);
  let b = dot(hash2(i + vec2f(1.0, 0.0)), f - vec2f(1.0, 0.0));
  let c = dot(hash2(i + vec2f(0.0, 1.0)), f - vec2f(0.0, 1.0));
  let d = dot(hash2(i + vec2f(1.0, 1.0)), f - vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm(p0: vec2f, octaves: i32) -> f32 {
  var p = p0;
  var v = 0.0;
  var amp = 0.5;
  let m = mat2x2f(1.6, 1.2, -1.2, 1.6);
  for (var i = 0; i < octaves; i++) {
    v += amp * noise(p);
    p = m * p;
    amp *= 0.5;
  }
  return v;
}

// px em px de CSS (origem no topo) → cor da seda. Menos oitavas = seda mais lisa (vidro fosco).
fn silk(px: vec2f, octaves: i32) -> vec3f {
  let uv = vec2f(px.x / params.size.x, 1.0 - px.y / params.size.y);
  let p = uv * vec2f(params.size.x / params.size.y, 1.0) * 1.25;
  let s = params.time * 0.03;
  let q = vec2f(fbm(p + vec2f(0.0, s), octaves), fbm(p + vec2f(5.2, 1.3) - s, octaves));
  let w = vec2f(
    fbm(p + 1.7 * q + vec2f(1.7, 9.2) + 0.5 * s, octaves),
    fbm(p + 1.7 * q + vec2f(8.3, 2.8) - 0.4 * s, octaves),
  );
  let f = fbm(p + 1.6 * w, octaves);
  let b = clamp(0.48 + 1.3 * f + 0.8 * (uv.y - 0.45) + 0.35 * (uv.x - 0.5), 0.0, 1.0);

  let l = params.light;
  let c0 = mix(vec3f(0.008, 0.01, 0.06), vec3f(0.74, 0.77, 0.97), l);
  let c1 = mix(vec3f(0.05, 0.06, 0.31), vec3f(0.85, 0.81, 0.99), l);
  let c2 = mix(vec3f(0.36, 0.15, 0.54), vec3f(0.91, 0.84, 0.96), l);
  let c3 = mix(vec3f(0.92, 0.70, 0.22), vec3f(1.0, 0.89, 0.58), l);
  var c = mix(c0, c1, smoothstep(0.04, 0.4, b));
  c = mix(c, c2, smoothstep(0.38, 0.72, b));
  c = mix(c, c3, smoothstep(0.68, 0.98, b));
  let k = smoothstep(0.45, 0.95, length(w));
  c += 0.05 * (1.0 - l) * vec3f(0.9, 0.7, 0.35) * k;
  c = mix(c, vec3f(1.0), l * 0.62 * k);
  c = mix(c, c * vec3f(0.86, 0.85, 0.98), l * (1.0 - smoothstep(0.0, 0.3, b)));
  return c;
}

// distância até a borda de um retângulo arredondado centrado na origem (negativa dentro)
fn rounded_sd(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn pane_sd(px: vec2f, rect: vec4f, radius: f32) -> f32 {
  let b = rect.zw * 0.5;
  return rounded_sd(px - rect.xy - b, b, radius);
}

// direção do desvio: radial nos lados, normal à curva perto dos cantos (cornerNormal do liquidGL)
fn corner_normal(p: vec2f, b: vec2f, r: f32, fallback: vec2f) -> vec2f {
  let q = abs(p) - b + vec2f(r);
  let m = max(q, vec2f(0.0));
  let len = length(m);
  if (len <= 0.0) {
    return fallback;
  }
  let w = smoothstep(0.0, max(r * 0.5, 1.0), min(m.x, m.y));
  if (w <= 0.0) {
    return fallback;
  }
  let s = select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
  return normalize(mix(fallback, s * (m / len), w));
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
  let influence = 1.0 - smoothstep(0.0, 0.35 * short, length(px - f.xy));
  let p = px - f.zw * influence - center;
  let depth = -rounded_sd(p, b, radius);
  // valores da demo chromatic-aberration do liquidGL: modo "sport" nos painéis (refraction
  // 0.022, bevelDepth 0.13, bevelWidth 0.22, magnify 1.12) e "eco" nas lentes de dentro
  // (0.022, 0.07, 0.137); o desvio é medido em fração da largura da tela
  let bevel = select(0.22, 0.137, inner) * short;
  let edge = 1.0 - smoothstep(0.0, bevel, depth);
  let amount = (edge * 0.022 + pow(edge, 10.0) * select(0.13, 0.07, inner)) * params.size.x;
  let centre_blend = smoothstep(0.15, 0.45, length(p / short));
  let dir = corner_normal(p, b, radius, normalize(p / short + vec2f(1e-6)));
  return vec4f(center + p / select(1.12, 1.05, inner), dir * amount * centre_blend);
}

// tinta leve (multiplicada no escuro, leitosa no claro, só o bastante para o texto ler) e os
// dois brilhos que passeiam pelo vidro, bem fracos
fn finish(c0: vec3f, px: vec2f, rect: vec4f, inner: bool) -> vec3f {
  let l = params.light;
  let dye = select(vec4f(0.1, 0.11, 0.26, 0.3), vec4f(0.0, 0.0, 0.0, 0.2), inner);
  var c = mix(c0, c0 * dye.rgb, dye.a * (1.0 - l));
  c = mix(c, vec3f(1.0), select(0.12, 0.18, inner) * l);
  let uv = (px - rect.xy) / rect.zw;
  let t = params.time;
  let lp1 = vec2f(sin(t * 0.2), cos(t * 0.3)) * 0.6 + 0.5;
  let lp2 = vec2f(sin(-t * 0.4 + 1.5), cos(t * 0.25 - 0.5)) * 0.6 + 0.5;
  let h = smoothstep(0.4, 0.0, distance(uv, lp1)) * 0.05 + smoothstep(0.5, 0.0, distance(uv, lp2)) * 0.04;
  return c + vec3f(h);
}

// vidro de um painel de primeiro nível; fora dele, a seda pura
fn outer_glass(px: vec2f, rect: vec4f, style: vec4f, aberration: bool) -> vec3f {
  if (pane_sd(px, rect, style.x) > 0.0) {
    return silk(px, 5);
  }
  let o = lens(px, rect, style.x, false);
  let s = o.xy + o.zw;
  var c: vec3f;
  // sem fosco: o vidro mostra a seda com todo o detalhe; a separação de cores (aberration
  // 0.75) é proporcional ao desvio, então só aparece na borda
  if (aberration && dot(o.zw, o.zw) > 0.25) {
    let ch = o.zw * 0.75;
    c = vec3f(silk(s - ch, 5).r, silk(s, 5).g, silk(s + ch, 5).b);
  } else {
    c = silk(s, 5);
  }
  return finish(c, px, rect, false);
}

// vidro de um painel dentro de outro: refrata o vidro de fora
fn inner_glass(px: vec2f, rect: vec4f, style: vec4f, prect: vec4f, pstyle: vec4f) -> vec3f {
  let o = lens(px, rect, style.x, true);
  let s = o.xy + o.zw;
  var c: vec3f;
  if (dot(o.zw, o.zw) > 0.25) {
    let ch = o.zw * 0.24;
    c = vec3f(
      outer_glass(s - ch, prect, pstyle, false).r,
      outer_glass(s, prect, pstyle, false).g,
      outer_glass(s + ch, prect, pstyle, false).b,
    );
  } else {
    c = outer_glass(s, prect, pstyle, false);
  }
  return finish(c, px, rect, true);
}

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  let px = uv0 * params.size;
  let l = params.light;
  let n = i32(params.count);
  let shadow_k = mix(0.24, 0.09, l);

  // painel mais interno que contém o pixel (com 1 px de folga para o antisserrilhado da borda)
  // e a sombra dos painéis de primeiro nível sobre a seda
  var inner = -1;
  var d_in = 1e6;
  var level = -1.0;
  var rect = vec4f(0.0);
  var style = vec4f(0.0);
  var shade_top = 0.0;
  for (var i = 0; i < 12; i++) {
    if (i >= n) {
      break;
    }
    let r = params.panes[i];
    let m = params.style[i];
    let di = pane_sd(px, r, m.x);
    if (di < 1.0 && (m.w > level || (m.w == level && di < d_in))) {
      inner = i;
      d_in = di;
      level = m.w;
      rect = r;
      style = m;
    }
    if (m.w < 0.5) {
      shade_top = max(shade_top, m.y * exp(-max(pane_sd(px - vec2f(0.0, 8.0), r, m.x), 0.0) / 16.0));
    }
  }
  if (inner < 0) {
    return vec4f(silk(px, 5) * (1.0 - shade_top * shadow_k), 1.0);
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
      shade_kids = max(shade_kids, m.y * exp(-max(pane_sd(px - vec2f(0.0, 5.0), r, m.x), 0.0) / 10.0));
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

  let coverage = (1.0 - smoothstep(-1.0, 1.0, d_in)) * style.y;
  if (coverage >= 0.999) {
    return vec4f(glass, 1.0);
  }
  var base: vec3f;
  if (nested) {
    let own = style.y * exp(-max(pane_sd(px - vec2f(0.0, 5.0), rect, style.x), 0.0) / 10.0);
    base = outer_glass(px, prect, pstyle, false) * (1.0 - own * shadow_k);
  } else {
    base = silk(px, 5) * (1.0 - shade_top * shadow_k);
  }
  return vec4f(mix(base, glass, coverage), 1.0);
}
