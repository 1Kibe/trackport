// Seda em movimento lento: ruído fractal deformado (domain warping) mapeado na paleta do TrackPort.
// light = 0 → azul-marinho, violeta e dourado; light = 1 → lavanda, lilás e creme.

struct Params { time: f32, light: f32, aspect: f32, pad: f32 }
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

fn fbm(p0: vec2f) -> f32 {
  var p = p0;
  var v = 0.0;
  var amp = 0.5;
  let m = mat2x2f(1.6, 1.2, -1.2, 1.6);
  for (var i = 0; i < 5; i++) {
    v += amp * noise(p);
    p = m * p;
    amp *= 0.5;
  }
  return v;
}

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  let uv = vec2f(uv0.x, 1.0 - uv0.y);
  let p = uv * vec2f(params.aspect, 1.0) * 1.25;
  let s = params.time * 0.03;
  let q = vec2f(fbm(p + vec2f(0.0, s)), fbm(p + vec2f(5.2, 1.3) - s));
  let w = vec2f(fbm(p + 1.7 * q + vec2f(1.7, 9.2) + 0.5 * s), fbm(p + 1.7 * q + vec2f(8.3, 2.8) - 0.4 * s));
  let f = fbm(p + 1.6 * w);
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
  return vec4f(c, 1.0);
}
