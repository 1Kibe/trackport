// CD holográfico da tela "Tocando agora" em GLSL ES 3.00: a mesma conta de holoDisc.wgsl (a
// referência), com os mesmos nomes e as mesmas constantes, para o WebGL2 desenhar a mesma imagem.
// A versão e as precisões vêm de holoDiscGL.ts, na frente deste texto. Diferenças só de linguagem:
// select(a, b, c) vira c ? b : a, textureSampleGrad vira textureGrad, dpdx/dpdy viram dFdx/dFdy e
// atan2 vira atan.

struct Params {
  vec2 resolution;
  vec2 tilt;
  vec2 pointer;
  float hover;
  float spin;
  float flip;
  float time;
  float progress;
  float playing;
  float fade; // 0: capa anterior, 1: capa atual (troca com fade, movimento reduzido)
};
uniform Params params;
uniform sampler2D cover;
uniform sampler2D coverPrev;

in vec2 uv;
out vec4 fragColor;

const float PI = 3.14159265;
const float HOLE = 0.125; // furo de 15 mm
const float HUB = 0.275; // policarbonato transparente até 33 mm
const float STACK = 0.288; // anel de empilhamento
const float LABEL_IN = 0.36; // impressão a partir de ~43 mm
const float PROGRAM_IN = 0.4167;
const float PROGRAM_OUT = 0.9667;
const float LABEL_OUT = 0.985;

float band(float r, float a, float b, float aa) {
  return smoothstep(a - aa, a + aa, r) * (1.0 - smoothstep(b - aa, b + aa, r));
}

float stroke(float d, float width, float aa) {
  return 1.0 - smoothstep(width, width + aa, abs(d));
}

// cores dos comprimentos de onda visíveis (micrômetros)
vec3 wavelengthColor(float w) {
  vec3 response = (vec3(w) - vec3(0.610, 0.545, 0.460)) / vec3(0.045, 0.038, 0.032);
  float visible = smoothstep(0.380, 0.410, w) * (1.0 - smoothstep(0.700, 0.780, w));
  return exp(-0.5 * response * response) * visible;
}

// rede de reflexão: m * λ = d * (L + V)·across, com across perpendicular aos sulcos
vec3 diffraction(vec2 across, vec2 lightAndView, float spacing) {
  float pathDifference = spacing * abs(dot(lightAndView, across));
  float along = dot(lightAndView, vec2(-across.y, across.x));
  float envelope = exp(-along * along / 0.5);
  vec3 reflected = vec3(0.0);
  for (int order = 1; order <= 3; order++) {
    float m = float(order);
    reflected += wavelengthColor(pathDifference / m) / (m * m);
  }
  return reflected * envelope;
}

vec3 pearl(float phase) {
  return vec3(0.55, 0.52, 0.64) + vec3(0.43, 0.40, 0.34) * cos(6.2831853 * (phase + vec3(0.05, 0.38, 0.63)));
}

float grain(vec2 point) {
  uvec2 p = uvec2(abs(point + 4.0) * 2400.0);
  uint n = (p.x * 1597334677u) ^ (p.y * 3812015801u);
  n = (n ^ (n >> 16u)) * 2246822519u;
  return float(n & 1023u) / 1023.0 - 0.5;
}

float hash1(float n) {
  return fract(sin(n * 127.1) * 43758.5453);
}

// "número de matriz" gravado no miolo transparente: letrinhas em volta do furo
float engraving(vec2 pl, float r) {
  float v = (r - 0.205) / 0.024;
  if (v < 0.0 || v > 1.0) {
    return 0.0;
  }
  float ang = atan(pl.y, pl.x) / 6.2831853 + 0.5;
  float cellf = ang * 70.0;
  float cell = floor(cellf);
  if (cell > 46.0 || (cell > 18.0 && cell < 22.0)) {
    return 0.0; // trechos sem texto
  }
  float gx = floor(fract(cellf) * 4.0);
  if (gx > 2.0) {
    return 0.0; // espaço entre as letras
  }
  float gy = floor(v * 5.0);
  return step(0.48, hash1(cell * 7.0 + gx * 13.0 + gy * 31.0));
}

// riscos finos: acendem quando a luz cruza na direção perpendicular a eles
float scratches(vec2 pl, vec2 lightAndView, float aa) {
  float s = 0.0;
  vec2 lv = normalize(lightAndView + vec2(1e-4));
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float a = hash1(fi * 3.1 + 1.0) * 6.2831853;
    vec2 dir = vec2(cos(a), sin(a));
    vec2 n = vec2(-dir.y, dir.x);
    float d = dot(pl, n) - (hash1(fi * 5.7 + 2.0) - 0.5) * 1.3;
    float along = dot(pl, dir) - (hash1(fi * 2.2 + 3.0) - 0.5) * 0.8;
    float len = 0.12 + hash1(fi * 9.3 + 4.0) * 0.32;
    float seg = 1.0 - smoothstep(len, len + 0.03, abs(along));
    float line = 1.0 - smoothstep(0.0, aa + 0.0012, abs(d));
    s += line * seg * pow(abs(dot(lv, n)), 5.0);
  }
  return s;
}

vec2 rotate(vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void main() {
  vec2 resolution = max(params.resolution, vec2(1.0));
  float scale = min(resolution.x, resolution.y);
  vec2 screen = (uv - 0.5) * resolution / scale * 2.5;

  // plano do disco: inclinado pelo ponteiro e virado pelo clique (flip 0..1 = meia volta)
  float yaw = params.tilt.x + params.flip * PI;
  float sx = sin(params.tilt.y);
  float cx = cos(params.tilt.y);
  float sy = sin(yaw);
  float cy = cos(yaw);
  vec3 right = vec3(cy, 0.0, -sy);
  vec3 down = vec3(sy * sx, cx, cy * sx);
  vec3 normal = cross(right, down);
  vec3 eye = vec3(0.0, 0.0, 4.5);
  vec3 ray = normalize(vec3(screen, -4.5));
  // com o disco de perfil, há uma linha da tela em que o raio corre paralelo ao plano: a divisão
  // por quase zero dava NaN e pintava um risco; ali (e atrás do olho) não há disco
  float denom = dot(ray, normal);
  float t = -dot(eye, normal) / (abs(denom) < 1e-6 ? 1e-6 : denom);
  bool onPlane = abs(denom) >= 1e-6 && t > 0.0;
  vec3 hit = eye + ray * (onPlane ? t : 0.0);
  vec2 p = vec2(dot(hit, right), dot(hit, down));
  vec3 view = normalize(eye - hit);
  bool back = dot(normal, view) < 0.0; // vendo o lado de dados
  if (back) {
    p.x = -p.x;
  }
  float r = length(p);
  float aa = max(length(fwidth(p)) * 1.2, 0.0012);
  // o que gira com o disco (rótulo, granulado) e a coordenada da capa com as derivadas dela: tudo aqui,
  // antes do return da sombra, porque derivada só vale em fluxo uniforme. O nível de mip sai delas.
  vec2 pl = rotate(p, params.spin);
  vec2 coverUv = pl / (2.0 * LABEL_OUT) + 0.5;
  vec2 cdx = dFdx(coverUv);
  vec2 cdy = dFdy(coverUv);
  float coverage = onPlane ? (1.0 - smoothstep(1.0 - aa, 1.0 + aa, r)) * smoothstep(HOLE - aa, HOLE + aa, r) : 0.0;

  // sombra macia no "chão", fora do disco: estreita junto com o disco quando ele vira de lado
  // (antes ficava redonda e virava um anel vazio com o disco de perfil)
  float squash = max(abs(cy * cos(params.tilt.y)), 0.04);
  float shadowDist = length((screen - vec2(0.05, 0.09)) / vec2(squash, 1.0)) - 0.98;
  // some antes da borda do canvas: com ~7% de escuro sobrando, o quadrado do canvas aparecia
  float edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0;
  float shadow = exp(-max(shadowDist, 0.0) * 9.0) * 0.32 * smoothstep(-0.2, 0.02, shadowDist) * mix(0.35, 1.0, squash)
    * (1.0 - smoothstep(0.78, 0.97, edge));
  // fora do disco e no furo: só a sombra (corta o shader inteiro em ~1/4 dos pixels)
  if (coverage <= 0.0) {
    fragColor = vec4(0.0, 0.0, 0.0, shadow);
    return;
  }

  // luz: segue o ponteiro; parada, fica no alto à esquerda e passeia devagar enquanto toca
  vec2 drift = vec2(sin(params.time * 0.37), cos(params.time * 0.29)) * 0.22 * params.playing;
  vec2 lightCenter = mix(vec2(-0.45, -0.55) + drift, params.pointer * 0.85 + vec2(-0.16, -0.22), params.hover);
  // luz afastada (quase paralela): o arco-íris sai em "raios", como num CD de verdade
  vec3 lightDir = normalize(vec3(lightCenter * 2.4, 3.4) - hit);
  vec3 lv3 = lightDir + view;
  vec2 lightAndView = vec2(dot(lv3, right), dot(lv3, down));
  if (back) {
    lightAndView.x = -lightAndView.x;
  }
  float illumination = abs(dot(normal, lightDir)) * abs(dot(normal, view));
  vec2 delta = p - lightCenter;
  float spotlight = exp(-dot(delta, delta) * 1.6);
  float sweep = (delta.x * 0.72 + delta.y * 0.52) / 0.34;
  float lightBand = exp(-sweep * sweep);
  vec2 across = p / max(r, 1e-4); // sulcos concêntricos: perpendicular = radial
  vec3 rainbow = diffraction(across, lightAndView, 1.6) * illumination;
  float noise = grain(pl);
  vec3 silver = vec3(0.62, 0.64, 0.69) + noise * 0.035;
  float engraved = engraving(pl, r);
  float scratch = scratches(pl, lightAndView, aa) * (0.35 + 0.9 * spotlight);
  float dust = step(0.493, grain(pl * 0.05)) * (0.4 + 0.6 * lightBand);

  // anéis do miolo: policarbonato transparente, anel de empilhamento e o espelho
  float hub = band(r, HOLE, HUB, aa);
  float stack = stroke(r - STACK, 0.004, aa);
  vec3 color = vec3(0.0);
  float alpha = 0.0;
  vec3 clearTint = vec3(0.86, 0.89, 0.93);

  if (back) {
    // lado de dados: espelho com a difração forte
    float mirror = band(r, HUB, 1.0, aa);
    float program = band(r, PROGRAM_IN, PROGRAM_OUT, aa);
    // espelho: reflete um "estúdio" claro em cima e escuro embaixo, com o arco-íris por cima
    vec3 refl = reflect(-view, normal);
    float studio = 0.42 + 0.5 * smoothstep(-0.35, 0.55, -dot(refl, down)) + 0.08 * dot(refl, right);
    vec3 data = silver * studio * (0.8 + 0.25 * lightBand * spotlight) * (1.0 - 0.06 * program);
    data += rainbow * (0.5 + 0.22 * program);
    data += vec3(0.85) * (scratch * 0.5 + dust * 0.35) * mirror;
    data += pearl(dot(lightAndView, vec2(0.4, -0.3)) + r * 0.5) * lightBand * spotlight * 0.08;
    // onde o "laser" está na música (do centro para fora)
    float laserR = PROGRAM_IN + (PROGRAM_OUT - PROGRAM_IN) * params.progress;
    data += vec3(1.0, 0.35, 0.45) * stroke(r - laserR, 0.0025, aa) * 0.55 * params.playing;
    color = data * mirror + clearTint * (hub * 0.3 + stack * 0.45) + vec3(0.9) * engraved * hub * 0.55;
    alpha = mirror + hub * 0.4 + engraved * hub * 0.3;
  } else {
    // lado do rótulo: a capa impressa na área gravada, com foil holográfico que acende com a luz
    float label = band(r, LABEL_IN, LABEL_OUT, aa);
    float mirror = band(r, HUB, LABEL_IN, aa);
    float rim = band(r, LABEL_OUT, 1.0, aa);
    vec3 raw = mix(
      textureGrad(coverPrev, coverUv, cdx, cdy).rgb,
      textureGrad(cover, coverUv, cdx, cdy).rgb,
      params.fade
    );
    // impressão offset sobre verniz: acetinada, um pouco menos saturada e contrastada que a tela
    float luma = dot(raw, vec3(0.299, 0.587, 0.114));
    vec3 art = mix(vec3(luma), raw, 0.84) * 0.9 + 0.035;
    float reveal = params.hover * (0.15 + 0.85 * spotlight) + 0.12 * params.playing;
    vec3 foil = pearl(dot(lightAndView, vec2(0.48, -0.32)) + r * 0.6 + sin(atan(pl.y, pl.x) * 3.0) * 0.05);
    vec3 printed = art * (0.9 + 0.12 * lightBand * spotlight);
    printed += (foil * 0.22 + rainbow * 0.5) * lightBand * reveal;
    printed += vec3(pow(max(noise + 0.5, 0.0), 22.0)) * lightBand * spotlight * params.hover * 0.6;
    // filetes de acabamento nas bordas da impressão
    printed = mix(printed, vec3(0.92), stroke(r - LABEL_IN, 0.0018, aa) * 0.6);
    printed = mix(printed, vec3(0.92), stroke(r - LABEL_OUT, 0.0015, aa) * 0.5);
    vec3 innerMirror = silver * (0.7 + 0.3 * lightBand) + rainbow * 0.6;
    printed += vec3(0.9) * scratch * 0.18;
    color = printed * label + innerMirror * mirror + (clearTint + rainbow * 0.3) * (rim * 0.55 + hub * 0.3 + stack * 0.45)
      + vec3(0.9) * engraved * hub * 0.55;
    alpha = label + mirror + rim * 0.6 + hub * 0.4 + engraved * hub * 0.3;
  }

  // brilho especular largo (o verniz do disco)
  float gloss = pow(max(0.0, 1.0 - length(delta) * 0.75), 5.0) * (0.06 + 0.16 * params.hover);
  color += vec3(gloss) * alpha;

  alpha = clamp(alpha, 0.0, 1.0) * coverage;
  color *= coverage;
  // pré-multiplicado: o disco por cima da sombra
  float outA = alpha + shadow * (1.0 - alpha);
  fragColor = vec4(color, outA);
}
