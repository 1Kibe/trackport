// Seda em movimento lento: ruído fractal deformado (domain warping) mapeado em 4 cores.
// light = 0 → cores do tema escuro; light = 1 → do tema claro (a Original é azul-marinho, violeta
// e dourado no escuro; lavanda, lilás e creme no claro). As cores vêm de background/palette.ts.
// É desenhada numa textura a cada quadro; o vidro dos painéis (glass.wgsl) lê dela.

struct Params {
  time: f32,
  light: f32,
  size: vec2f,                   // tamanho da tela em px de CSS
  dark_colors: array<vec4f, 4>,  // base, onda, transição e brilho do tema escuro (rgb)
  light_colors: array<vec4f, 4>, // as mesmas do tema claro
  tint: vec2f,                   // [escuro, claro]: 1 mantém os tons extras da Original
  // Fundo conforme a música: quanto da capa A e da capa B aparece (0 a 1) e o peso da B na mistura.
  // A camada de leitura não escurece mais a seda: ela vive no vidro dos painéis (glass.wgsl).
  cover: vec4f,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var cover_a: texture_2d<f32>;
@group(0) @binding(2) var cover_b: texture_2d<f32>;
@group(0) @binding(3) var cover_sampler: sampler;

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

fn cover_uv(uv: vec2f, w: vec2f, q: vec2f, f: f32) -> vec2f {
  return mirror(vec2f(uv.x * params.size.x / params.size.y, uv.y) * 0.55 + (1.0 - 0.65 * f) * (0.95 * w + 0.35 * q) + vec2f(0.13, 0.27));
}

fn cover_light(shade: f32, f: f32) -> f32 {
  return mix(0.22 + 1.25 * shade, 0.85 + 0.3 * shade, f);
}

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
  let c0 = mix(params.dark_colors[0].rgb, params.light_colors[0].rgb, l);
  let c1 = mix(params.dark_colors[1].rgb, params.light_colors[1].rgb, l);
  let c2 = mix(params.dark_colors[2].rgb, params.light_colors[2].rgb, l);
  let c3 = mix(params.dark_colors[3].rgb, params.light_colors[3].rgb, l);
  var c = mix(c0, c1, smoothstep(0.04, 0.4, b));
  c = mix(c, c2, smoothstep(0.38, 0.72, b));
  c = mix(c, c3, smoothstep(0.68, 0.98, b));
  let k = smoothstep(0.45, 0.95, length(w));
  // tons extras só da Original: dourado no escuro e lilás no claro; o branco vale para todas
  c += 0.05 * (1.0 - l) * params.tint.x * vec3f(0.9, 0.7, 0.35) * k;
  c = mix(c, vec3f(1.0), l * 0.62 * k);
  c = mix(c, c * vec3f(0.86, 0.85, 0.98), l * params.tint.y * (1.0 - smoothstep(0.0, 0.3, b)));

  // Capa na seda: a mesma dobra (q, w) deforma as coordenadas da capa, e a luz e a sombra da seda
  // (a luminância dela, de 0 sombra a 1 crista) iluminam a capa. Uma capa que sai e outra que entra
  // se misturam pelo peso de B. Conta do mockup aprovado; glass.wgsl lê daqui.
  let qa = params.cover.x;
  let qb = params.cover.y;
  if (qa > 0.0 || qb > 0.0) {
    let shade = clamp(dot(c, vec3f(0.299, 0.587, 0.114)) / max(dot(c3, vec3f(0.299, 0.587, 0.114)), 0.001), 0.0, 1.0);
    var ca = c;
    var cb = c;
    if (qa > 0.0) {
      let fa = pureness(qa);
      ca = mix(c, textureSampleLevel(cover_a, cover_sampler, cover_uv(uv, w, q, fa), 0.0).rgb * cover_light(shade, fa) + 0.10 * k * (1.0 - fa), qa);
    }
    if (qb > 0.0) {
      let fb = pureness(qb);
      cb = mix(c, textureSampleLevel(cover_b, cover_sampler, cover_uv(uv, w, q, fb), 0.0).rgb * cover_light(shade, fb) + 0.10 * k * (1.0 - fb), qb);
    }
    c = mix(ca, cb, params.cover.z);
  }
  return c;
}

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  return vec4f(silk(uv0 * params.size, 5), 1.0);
}