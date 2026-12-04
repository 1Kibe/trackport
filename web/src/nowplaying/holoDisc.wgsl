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
  fade: f32, // 0: capa anterior, 1: capa atual (troca com fade, movimento reduzido)
}
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var cover: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
@group(0) @binding(3) var coverPrev: texture_2d<f32>;

const PI = 3.14159265;
const HOLE = 0.125; // furo de 15 mm
const HUB = 0.275; // policarbonato transparente até 33 mm
const STACK = 0.288; // anel de empilhamento
const LABEL_IN = 0.36; // impressão a partir de ~43 mm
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

fn hash1(n: f32) -> f32 {
  return fract(sin(n * 127.1) * 43758.5453);
}

// "número de matriz" gravado no miolo transparente: letrinhas em volta do furo
fn engraving(pl: vec2f, r: f32) -> f32 {
  let v = (r - 0.205) / 0.024;
  if (v < 0.0 || v > 1.0) {
    return 0.0;
  }
  let ang = atan2(pl.y, pl.x) / 6.2831853 + 0.5;
  let cellf = ang * 70.0;
  let cell = floor(cellf);
  if (cell > 46.0 || (cell > 18.0 && cell < 22.0)) {
    return 0.0; // trechos sem texto
  }
  let gx = floor(fract(cellf) * 4.0);
  if (gx > 2.0) {
    return 0.0; // espaço entre as letras
  }
  let gy = floor(v * 5.0);
  return step(0.48, hash1(cell * 7.0 + gx * 13.0 + gy * 31.0));
}

// riscos finos: acendem quando a luz cruza na direção perpendicular a eles
fn scratches(pl: vec2f, lightAndView: vec2f, aa: f32) -> f32 {
  var s = 0.0;
  let lv = normalize(lightAndView + vec2f(1e-4));
  for (var i = 0; i < 6; i++) {
    let fi = f32(i);
    let a = hash1(fi * 3.1 + 1.0) * 6.2831853;
    let dir = vec2f(cos(a), sin(a));
    let n = vec2f(-dir.y, dir.x);
    let d = dot(pl, n) - (hash1(fi * 5.7 + 2.0) - 0.5) * 1.3;
    let along = dot(pl, dir) - (hash1(fi * 2.2 + 3.0) - 0.5) * 0.8;
    let len = 0.12 + hash1(fi * 9.3 + 4.0) * 0.32;
    let seg = 1.0 - smoothstep(len, len + 0.03, abs(along));
    let line = 1.0 - smoothstep(0.0, aa + 0.0012, abs(d));
    s += line * seg * pow(abs(dot(lv, n)), 5.0);
  }
  return s;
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
  // com o disco de perfil, há uma linha da tela em que o raio corre paralelo ao plano: a divisão
  // por quase zero dava NaN e pintava um risco; ali (e atrás do olho) não há disco
  let denom = dot(ray, normal);
  let t = -dot(eye, normal) / select(denom, 1e-6, abs(denom) < 1e-6);
  let onPlane = abs(denom) >= 1e-6 && t > 0.0;
  let hit = eye + ray * select(0.0, t, onPlane);
  var p = vec2f(dot(hit, right), dot(hit, down));
  let view = normalize(eye - hit);
  let back = dot(normal, view) < 0.0; // vendo o lado de dados
  if (back) {
    p.x = -p.x;
  }
  let r = length(p);
  let aa = max(length(fwidth(p)) * 1.2, 0.0012);
  // o que gira com o disco (rótulo, granulado) e a coordenada da capa com as derivadas dela: tudo aqui,
  // antes do return da sombra, porque derivada só vale em fluxo uniforme. O nível de mip sai delas.
  let pl = rotate(p, params.spin);
  let coverUv = pl / (2.0 * LABEL_OUT) + 0.5;
  let cdx = dpdx(coverUv);
  let cdy = dpdy(coverUv);
  let coverage = select(0.0, (1.0 - smoothstep(1.0 - aa, 1.0 + aa, r)) * smoothstep(HOLE - aa, HOLE + aa, r), onPlane);

  // sombra macia no "chão", fora do disco: estreita junto com o disco quando ele vira de lado
  // (antes ficava redonda e virava um anel vazio com o disco de perfil)
  let squash = max(abs(cy * cos(params.tilt.y)), 0.04);
  let shadowDist = length((screen - vec2f(0.05, 0.09)) / vec2f(squash, 1.0)) - 0.98;
  // some antes da borda do canvas: com ~7% de escuro sobrando, o quadrado do canvas aparecia
  let edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0;
  let shadow = exp(-max(shadowDist, 0.0) * 9.0) * 0.32 * smoothstep(-0.2, 0.02, shadowDist) * mix(0.35, 1.0, squash)
    * (1.0 - smoothstep(0.78, 0.97, edge));
  // fora do disco e no furo: só a sombra (corta o shader inteiro em ~1/4 dos pixels)
  if (coverage <= 0.0) {
    return vec4f(0.0, 0.0, 0.0, shadow);
  }

  // luz: segue o ponteiro; parada, fica no alto à esquerda e passeia devagar enquanto toca
  let drift = vec2f(sin(params.time * 0.37), cos(params.time * 0.29)) * 0.22 * params.playing;
  let lightCenter = mix(vec2f(-0.45, -0.55) + drift, params.pointer * 0.85 + vec2f(-0.16, -0.22), params.hover);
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
  let noise = grain(pl);
  let silver = vec3f(0.62, 0.64, 0.69) + noise * 0.035;
  let engraved = engraving(pl, r);
  let scratch = scratches(pl, lightAndView, aa) * (0.35 + 0.9 * spotlight);
  let dust = step(0.493, grain(pl * 0.05)) * (0.4 + 0.6 * lightBand);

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
    data += rainbow * (0.5 + 0.22 * program);
    data += vec3f(0.85) * (scratch * 0.5 + dust * 0.35) * mirror;
    data += pearl(dot(lightAndView, vec2f(0.4, -0.3)) + r * 0.5) * lightBand * spotlight * 0.08;
    // onde o "laser" está na música (do centro para fora)
    let laserR = PROGRAM_IN + (PROGRAM_OUT - PROGRAM_IN) * params.progress;
    data += vec3f(1.0, 0.35, 0.45) * stroke(r - laserR, 0.0025, aa) * 0.55 * params.playing;
    color = data * mirror + clearTint * (hub * 0.3 + stack * 0.45) + vec3f(0.9) * engraved * hub * 0.55;
    alpha = mirror + hub * 0.4 + engraved * hub * 0.3;
  } else {
    // lado do rótulo: a capa impressa na área gravada, com foil holográfico que acende com a luz
    let label = band(r, LABEL_IN, LABEL_OUT, aa);
    let mirror = band(r, HUB, LABEL_IN, aa);
    let rim = band(r, LABEL_OUT, 1.0, aa);
    let raw = mix(
      textureSampleGrad(coverPrev, linear, coverUv, cdx, cdy).rgb,
      textureSampleGrad(cover, linear, coverUv, cdx, cdy).rgb,
      params.fade
    );
    // impressão offset sobre verniz: acetinada, um pouco menos saturada e contrastada que a tela
    let luma = dot(raw, vec3f(0.299, 0.587, 0.114));
    let art = mix(vec3f(luma), raw, 0.84) * 0.9 + 0.035;
    let reveal = params.hover * (0.15 + 0.85 * spotlight) + 0.12 * params.playing;
    let foil = pearl(dot(lightAndView, vec2f(0.48, -0.32)) + r * 0.6 + sin(atan2(pl.y, pl.x) * 3.0) * 0.05);
    var printed = art * (0.9 + 0.12 * lightBand * spotlight);
    printed += (foil * 0.22 + rainbow * 0.5) * lightBand * reveal;
    printed += vec3f(pow(max(noise + 0.5, 0.0), 22.0)) * lightBand * spotlight * params.hover * 0.6;
    // filetes de acabamento nas bordas da impressão
    printed = mix(printed, vec3f(0.92), stroke(r - LABEL_IN, 0.0018, aa) * 0.6);
    printed = mix(printed, vec3f(0.92), stroke(r - LABEL_OUT, 0.0015, aa) * 0.5);
    let innerMirror = silver * (0.7 + 0.3 * lightBand) + rainbow * 0.6;
    printed += vec3f(0.9) * scratch * 0.18;
    color = printed * label + innerMirror * mirror + (clearTint + rainbow * 0.3) * (rim * 0.55 + hub * 0.3 + stack * 0.45)
      + vec3f(0.9) * engraved * hub * 0.55;
    alpha = label + mirror + rim * 0.6 + hub * 0.4 + engraved * hub * 0.3;
  }

  // brilho especular largo (o verniz do disco)
  let gloss = pow(max(0.0, 1.0 - length(delta) * 0.75), 5.0) * (0.06 + 0.16 * params.hover);
  color += vec3f(gloss) * alpha;

  alpha = clamp(alpha, 0.0, 1.0) * coverage;
  color *= coverage;
  // pré-multiplicado: o disco por cima da sombra
  let outA = alpha + shadow * (1.0 - alpha);
  return vec4f(color, outA);
}
