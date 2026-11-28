// CD holográfico da tela "Tocando agora". Um disco num plano inclinado (segue o ponteiro), com a
// capa impressa no lado do rótulo e o espelho de dados do outro lado. O arco-íris vem do modelo de
// rede de difração (Jos Stam, GPU Gems cap. 8), com os sulcos concêntricos do CD: a direção
// perpendicular a eles é radial, o que dá os "raios" coloridos de um CD de verdade. Medidas do
// padrão (Red Book), com o raio do disco = 1: furo 7,5/60, área gravada de 25/60 a 58/60.
// Baseado no exemplo holographic-card do vgpu.

struct Params {
  resolution: vec2f,
  tilt: vec2f,
  pointer: vec2f,
  hover: f32,
  spin: f32,
  flip: f32,
  time: f32,
  progress: f32,
  playing: f32,
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var cover: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;

const PI = 3.14159265;
const HOLE = 0.125;
const HUB = 0.19;
const STACK = 0.285;
const LABEL_IN = 0.40;
const PROGRAM_IN = 0.4167;
const PROGRAM_OUT = 0.9667;
const LABEL_OUT = 0.985;

fn band(r: f32, a: f32, b: f32, aa: f32) -> f32 {
  return smoothstep(a - aa, a + aa, r) * (1.0 - smoothstep(b - aa, b + aa, r));
}

fn stroke(d: f32, width: f32, aa: f32) -> f32 {
  return 1.0 - smoothstep(width, width + aa, abs(d));
}

// cores dos comprimentos de onda visíveis (micrômetros)
fn wavelengthColor(w: f32) -> vec3f {
  let response = (vec3f(w) - vec3f(0.610, 0.545, 0.460)) / vec3f(0.045, 0.038, 0.032);
  let visible = smoothstep(0.380, 0.410, w) * (1.0 - smoothstep(0.700, 0.780, w));
  return exp(-0.5 * response * response) * visible;
}

// rede de reflexão: m * λ = d * (L + V)·across, com across perpendicular aos sulcos
fn diffraction(across: vec2f, lightAndView: vec2f, spacing: f32) -> vec3f {
  let pathDifference = spacing * abs(dot(lightAndView, across));
  let along = dot(lightAndView, vec2f(-across.y, across.x));
  let envelope = exp(-along * along / 0.5);
  var reflected = vec3f(0);
  for (var order = 1; order <= 3; order++) {
    let m = f32(order);
    reflected += wavelengthColor(pathDifference / m) / (m * m);
  }
  return reflected * envelope;
}

fn pearl(phase: f32) -> vec3f {
  return vec3f(0.55, 0.52, 0.64) + vec3f(0.43, 0.40, 0.34) * cos(6.2831853 * (phase + vec3f(0.05, 0.38, 0.63)));
}

fn grain(point: vec2f) -> f32 {
  let p = vec2u(abs(point + 4.0) * 2400.0);
  var n = (p.x * 1597334677u) ^ (p.y * 3812015801u);
  n = (n ^ (n >> 16u)) * 2246822519u;
  return f32(n & 1023u) / 1023.0 - 0.5;
}

fn rotate(p: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y);
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let resolution = max(params.resolution, vec2f(1));
  let scale = min(resolution.x, resolution.y);
  let screen = (uv - 0.5) * resolution / scale * 2.5;

  // plano do disco: inclinado pelo ponteiro e virado pelo clique (flip 0..1 = meia volta)
  let yaw = params.tilt.x + params.flip * PI;
  let sx = sin(params.tilt.y);
  let cx = cos(params.tilt.y);
  let sy = sin(yaw);
  let cy = cos(yaw);
  let right = vec3f(cy, 0.0, -sy);
  let down = vec3f(sy * sx, cx, cy * sx);
  let normal = cross(right, down);
  let eye = vec3f(0.0, 0.0, 4.5);
  let ray = normalize(vec3f(screen, -4.5));
  let hit = eye - ray * (dot(eye, normal) / dot(ray, normal));
  var p = vec2f(dot(hit, right), dot(hit, down));
  let view = normalize(eye - hit);
  let back = dot(normal, view) < 0.0; // vendo o lado de dados
  if (back) {
    p.x = -p.x;
  }
  let r = length(p);
  let aa = max(length(fwidth(p)) * 1.2, 0.0012);
  let coverage = (1.0 - smoothstep(1.0 - aa, 1.0 + aa, r)) * smoothstep(HOLE - aa, HOLE + aa, r);

  // sombra macia no "chão", fora do disco
  let shadowDist = length(screen - vec2f(0.05, 0.09)) - 0.98;
  let shadow = exp(-max(shadowDist, 0.0) * 7.0) * 0.32 * smoothstep(-0.2, 0.02, shadowDist);

  // luz: segue o ponteiro; parada, fica no alto à esquerda e passeia devagar enquanto toca
  let drift = vec2f(sin(params.time * 0.37), cos(params.time * 0.29)) * 0.22 * params.playing;
  let lightCenter = mix(vec2f(-0.45, -0.55) + drift, params.pointer, params.hover);
  // luz afastada (quase paralela): o arco-íris sai em "raios", como num CD de verdade
  let lightDir = normalize(vec3f(lightCenter * 2.4, 3.4) - hit);
  let lv3 = lightDir + view;
  var lightAndView = vec2f(dot(lv3, right), dot(lv3, down));
  if (back) {
    lightAndView.x = -lightAndView.x;
  }
  let illumination = abs(dot(normal, lightDir)) * abs(dot(normal, view));
  let delta = p - lightCenter;
  let spotlight = exp(-dot(delta, delta) * 1.6);
  let sweep = (delta.x * 0.72 + delta.y * 0.52) / 0.34;
  let lightBand = exp(-sweep * sweep);
  let across = p / max(r, 1e-4); // sulcos concêntricos: perpendicular = radial
  let rainbow = diffraction(across, lightAndView, 1.6) * illumination;
  let pl = rotate(p, params.spin); // o que gira com o disco (rótulo, granulado)
  let noise = grain(pl);
  let silver = vec3f(0.60, 0.62, 0.67) + noise * 0.035;

  // anéis do miolo: policarbonato transparente, anel de empilhamento e o espelho
  let hub = band(r, HOLE, HUB, aa);
  let stack = stroke(r - STACK, 0.004, aa);
  var color = vec3f(0.0);
  var alpha = 0.0;
  let clearTint = vec3f(0.86, 0.89, 0.93);

  if (back) {
    // lado de dados: espelho com a difração forte
    let mirror = band(r, HUB, 1.0, aa);
    let program = band(r, PROGRAM_IN, PROGRAM_OUT, aa);
    // espelho: reflete um "estúdio" claro em cima e escuro embaixo, com o arco-íris por cima
    let refl = reflect(-view, normal);
    let studio = 0.42 + 0.5 * smoothstep(-0.35, 0.55, -dot(refl, down)) + 0.08 * dot(refl, right);
    var data = silver * studio * (0.8 + 0.25 * lightBand * spotlight) * (1.0 - 0.06 * program);
    data += rainbow * (0.75 + 0.35 * program);
    data += pearl(dot(lightAndView, vec2f(0.4, -0.3)) + r * 0.5) * lightBand * spotlight * 0.08;
    // onde o "laser" está na música (do centro para fora)
    let laserR = PROGRAM_IN + (PROGRAM_OUT - PROGRAM_IN) * params.progress;
    data += vec3f(1.0, 0.35, 0.45) * stroke(r - laserR, 0.0025, aa) * 0.55 * params.playing;
    color = data * mirror + clearTint * (hub * 0.35 + stack * 0.4);
    alpha = mirror + hub * 0.4;
  } else {
    // lado do rótulo: a capa impressa na área gravada, com foil holográfico que acende com a luz
    let label = band(r, LABEL_IN, LABEL_OUT, aa);
    let mirror = band(r, HUB, LABEL_IN, aa);
    let rim = band(r, LABEL_OUT, 1.0, aa);
    let coverUv = pl / (2.0 * LABEL_OUT) + 0.5;
    let art = textureSampleLevel(cover, linear, coverUv, 0.0).rgb;
    let reveal = params.hover * (0.15 + 0.85 * spotlight) + 0.12 * params.playing;
    let foil = pearl(dot(lightAndView, vec2f(0.48, -0.32)) + r * 0.6 + sin(atan2(pl.y, pl.x) * 3.0) * 0.05);
    var printed = art * (0.9 + 0.12 * lightBand * spotlight);
    printed += (foil * 0.22 + rainbow * 0.5) * lightBand * reveal;
    printed += vec3f(pow(max(noise + 0.5, 0.0), 22.0)) * lightBand * spotlight * params.hover * 0.6;
    // filetes de acabamento nas bordas da impressão
    printed = mix(printed, vec3f(0.92), stroke(r - LABEL_IN, 0.0018, aa) * 0.6);
    printed = mix(printed, vec3f(0.92), stroke(r - LABEL_OUT, 0.0015, aa) * 0.5);
    let innerMirror = silver * (0.7 + 0.3 * lightBand) + rainbow * 0.9;
    color = printed * label + innerMirror * mirror + (clearTint + rainbow * 0.4) * (rim * 0.55 + hub * 0.35 + stack * 0.4);
    alpha = label + mirror + rim * 0.6 + hub * 0.4;
  }

  // brilho especular largo (o verniz do disco)
  let gloss = pow(max(0.0, 1.0 - length(delta) * 0.75), 5.0) * (0.1 + 0.25 * params.hover);
  color += vec3f(gloss) * alpha;

  alpha = clamp(alpha, 0.0, 1.0) * coverage;
  color *= coverage;
  // pré-multiplicado: o disco por cima da sombra
  let outA = alpha + shadow * (1.0 - alpha);
  return vec4f(color, outA);
}
