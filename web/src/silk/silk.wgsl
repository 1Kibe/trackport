// Seda em movimento lento: ruído fractal deformado (domain warping) mapeado na paleta do TrackPort.
// light = 0 → azul-marinho, violeta e dourado; light = 1 → lavanda, lilás e creme.
//
// Por cima dela, o vidro líquido dos painéis da interface. Como a seda é uma função da posição,
// o vidro não precisa de foto do fundo: cada pixel do painel calcula a seda num ponto deslocado
// (refração na borda), com menos oitavas de ruído (fosco), e soma brilho na borda e sombra.
// A mesma conta existe em GLSL em webgl.ts.

struct Params {
  time: f32,
  light: f32,
  count: f32,
  size: vec2f,                // tamanho do canvas em px de CSS
  panes: array<vec4f, 12>,    // x, y, largura, altura em px de CSS (origem no topo); MAX_PANES em scene.ts
  style: array<vec4f, 12>,     // x = raio do canto, y = opacidade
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

// distância até a borda de um retângulo arredondado (negativa dentro)
fn pane_sd(px: vec2f, rect: vec4f, radius: f32) -> f32 {
  let half = rect.zw * 0.5;
  let q = abs(px - rect.xy - half) - half + vec2f(radius);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

@fragment fn fs_main(@location(0) uv0: vec2f) -> @location(0) vec4f {
  let px = uv0 * params.size;
  let l = params.light;
  let n = i32(params.count);

  // painel mais próximo e sombra de todos (o mesmo retângulo, um pouco abaixo e espalhado)
  var d = 1e6;
  var rect = vec4f(0.0);
  var info = vec4f(0.0);
  var shade = 0.0;
  for (var i = 0; i < 12; i++) {
    if (i >= n) {
      break;
    }
    let r = params.panes[i];
    let m = params.style[i];
    let di = pane_sd(px, r, m.x);
    if (di < d) {
      d = di;
      rect = r;
      info = m;
    }
    let ds = pane_sd(px - vec2f(0.0, 10.0), r, m.x);
    shade = max(shade, m.y * exp(-max(ds, 0.0) / 20.0));
  }

  let coverage = (1.0 - smoothstep(-1.0, 1.0, d)) * info.y;
  var bg = vec3f(0.0);
  if (coverage < 0.999) {
    bg = silk(px, 5) * (1.0 - shade * mix(0.42, 0.16, l));
  }
  if (coverage <= 0.001) {
    return vec4f(bg, 1.0);
  }

  // Aro chanfrado: como a borda grossa de um vidro, ele dobra a luz para fora e espreme no aro
  // a seda que está ao lado do painel. Quanto mais perto da borda, maior o desvio.
  let e = max(-d, 0.0);
  let bevel = clamp(min(rect.z, rect.w) * 0.14, 18.0, 44.0);
  let t = clamp(1.0 - e / bevel, 0.0, 1.0);
  let profile = t * t;
  let g = vec2f(
    pane_sd(px + vec2f(1.0, 0.0), rect, info.x) - pane_sd(px - vec2f(1.0, 0.0), rect, info.x),
    pane_sd(px + vec2f(0.0, 1.0), rect, info.x) - pane_sd(px - vec2f(0.0, 1.0), rect, info.x),
  );
  let nrm = select(vec2f(0.0), normalize(g), dot(g, g) > 1e-6); // aponta para fora
  let disp = nrm * (profile * 70.0 + pow(t, 6.0) * 80.0);

  // aberração cromática: cada canal desvia diferente, o que abre um arco-íris no aro
  var glass: vec3f;
  if (t > 0.0) {
    glass = vec3f(silk(px + disp * 1.35, 3).r, silk(px + disp, 3).g, silk(px + disp * 0.65, 3).b);
  } else {
    glass = silk(px, 3);
  }
  let lum = dot(glass, vec3f(0.299, 0.587, 0.114));
  glass = mix(vec3f(lum), glass, 1.25 + 0.75 * t); // aro mais saturado
  glass *= 1.0 + mix(0.35, 0.08, l) * t; // e mais aceso
  // miolo escuro (claro no tema claro); o aro fica quase sem tinta para mostrar a refração
  let tint = mix(vec4f(0.02, 0.025, 0.08, 0.68), vec4f(1.0, 1.0, 1.0, 0.5), l);
  glass = mix(glass, tint.rgb, tint.a * (1.0 - 0.85 * smoothstep(0.0, 0.9, t)));

  // luz vindo de cima à esquerda: brilho fino na borda e reflexo largo no chanfro
  let light_dir = normalize(vec2f(-0.55, -0.85));
  let facing = 0.5 + 0.5 * dot(nrm, light_dir);
  let rim = exp(-e / 1.6);
  let sheen = 0.5 + 0.5 * sin(params.time * 0.25 + (px.x - px.y) * 0.006);
  glass += vec3f(rim * facing * mix(0.34, 0.5, l) * (0.75 + 0.25 * sheen));
  glass += vec3f(profile * pow(facing, 3.0) * mix(0.1, 0.16, l));
  glass -= vec3f(profile * max(nrm.y, 0.0) * mix(0.05, 0.025, l)); // borda de baixo um pouco mais escura

  return vec4f(mix(bg, glass, coverage), 1.0);
}
