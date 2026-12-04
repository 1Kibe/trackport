// Seda em movimento lento: ruído fractal deformado (domain warping). Esta é a parte cara e suave, então
// fica num campo em baixa resolução (field.ts), refeito só no compasso da seda:
// r = b (posição na rampa de 4 cores), g = k (brilho das cristas), ba = D (quanto a dobra desloca a capa).
// A cor, os tons do tema e a capa são compostos no vidro (glass.wgsl), em resolução maior.

struct Params {
  time: f32,
  size: vec2f,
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

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  let px = uv0 * params.size;
  let uv = vec2f(px.x / params.size.x, 1.0 - px.y / params.size.y);
  let p = uv * vec2f(params.size.x / params.size.y, 1.0) * 1.25;
  let s = params.time * 0.03;
  let q = vec2f(fbm(p + vec2f(0.0, s), 5), fbm(p + vec2f(5.2, 1.3) - s, 5));
  let w = vec2f(
    fbm(p + 1.7 * q + vec2f(1.7, 9.2) + 0.5 * s, 5),
    fbm(p + 1.7 * q + vec2f(8.3, 2.8) - 0.4 * s, 5),
  );
  let f = fbm(p + 1.6 * w, 5);
  let b = clamp(0.48 + 1.3 * f + 0.8 * (uv.y - 0.45) + 0.35 * (uv.x - 0.5), 0.0, 1.0);
  let k = smoothstep(0.45, 0.95, length(w));
  return vec4f(b, k, 0.95 * w + 0.35 * q);
}
