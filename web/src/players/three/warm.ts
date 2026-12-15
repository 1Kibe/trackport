// O que o three.js só cria no primeiro desenho: os materiais de profundidade da sombra. Compilados ali, no meio do
// desenho, eles param a GPU do celular por ~300 ms (Adreno 610) e a tela inteira congela na abertura do player. Uma
// cópia de cada um entra na compilação em segundo plano (compileAsync): quando a sombra for desenhada, o three.js acha
// o mesmo programa pronto (os programas são guardados pela receita, não pelo material).
import {
  BackSide,
  type BufferGeometry,
  type Camera,
  Color,
  DepthFormat,
  DepthTexture,
  type DirectionalLight,
  DoubleSide,
  FrontSide,
  GreaterEqualCompare,
  InstancedMesh,
  LessEqualCompare,
  LinearFilter,
  type Material,
  Mesh,
  MeshDepthMaterial,
  type Object3D,
  PerspectiveCamera,
  RedFormat,
  type Scene,
  type Side,
  type Texture,
  UnsignedShortType,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { gpuDone } from "../gl";

/** O lado que a sombra desenha para cada lado do material (o mesmo do WebGLShadowMap). */
const SHADOW_SIDE: Record<Side, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };

export interface ShadowStandIns {
  /** As malhas a pôr na cena (invisíveis) só durante o compileAsync. */
  meshes: Mesh[];
  /** Libera as cópias. Só depois de a sombra já ter sido desenhada uma vez, senão o programa vai junto. */
  dispose(): void;
}

type Extra = { map?: Texture | null; alphaMap?: Texture | null; wireframe?: boolean };

/** Uma malha invisível por receita de sombra que as peças de `root` vão pedir ao WebGLShadowMap. */
export function shadowStandIns(root: Object3D): ShadowStandIns {
  const seen = new Map<string, Mesh>();
  root.traverse((o) => {
    const q = o as Mesh;
    if (!q.isMesh || !q.castShadow) return;
    const g = q.geometry as BufferGeometry;
    const inst = (q as InstancedMesh).isInstancedMesh ? (q as InstancedMesh) : null;
    for (const m of [q.material].flat() as Material[]) {
      if (!m) continue;
      // o que o WebGLShadowMap copia do material da peça para o de profundidade
      const side = m.shadowSide ?? SHADOW_SIDE[m.side];
      const { map = null, alphaMap = null, wireframe = false } = m as Extra;
      const alphaTest = m.alphaToCoverage ? 0.5 : m.alphaTest;
      const shape = `${Object.keys(g.attributes).sort()}|${Object.keys(g.morphAttributes).sort()}|${inst ? (inst.instanceColor ? "ic" : "i") : ""}`;
      const key = `${side}|${map?.uuid ?? ""}|${alphaMap?.uuid ?? ""}|${alphaTest}|${wireframe}|${shape}`;
      if (seen.has(key)) continue;
      const d = new MeshDepthMaterial({ side, map, alphaMap, alphaTest, wireframe });
      let x: Mesh;
      if (inst) {
        const c = new InstancedMesh(g, d, 1);
        if (inst.instanceColor) c.setColorAt(0, new Color(1, 1, 1));
        x = c;
      } else x = new Mesh(g, d);
      x.visible = false;
      x.frustumCulled = false;
      seen.set(key, x);
    }
  });
  const meshes = [...seen.values()];
  return {
    meshes,
    dispose() {
      for (const x of meshes) {
        // as texturas são das peças: só a cópia sai
        (x.material as Material).dispose();
        if ((x as InstancedMesh).isInstancedMesh) (x as InstancedMesh).dispose();
      }
    },
  };
}

/**
 * O three.js dos players, no contexto já criado. Sem as consultas de diagnóstico no primeiro uso de cada programa
 * (checkShaderErrors): com o programa vindo do cache, pedir os logs faz o ANGLE compilar os shaders de verdade só para
 * responder, ~300 ms com a GPU do celular parada no primeiro quadro. Um programa que não liga continua aparecendo:
 * `compileInTurns` confere o status do link de todos, que é barato.
 */
export function playerRenderer(canvas: HTMLCanvasElement | OffscreenCanvas, gl: WebGL2RenderingContext): WebGLRenderer {
  const r = new WebGLRenderer({ canvas, context: gl, antialias: false });
  r.debug.checkShaderErrors = false;
  return r;
}

/**
 * Compila os materiais de `scene` para desenhar em `probe`. Com KHR_parallel_shader_compile, é o compileAsync. Sem ela
 * (o Chrome do Android não tem), o compileAsync manda todos os programas de uma vez e a GPU monta todos numa tarefa só,
 * com a tela inteira parada (~300 ms no Adreno 610): aqui cada material vai sozinho, e o próximo só sai quando a GPU
 * terminou o anterior, para a tela desenhar entre um e outro. Os programas são os mesmos.
 */
export async function compileInTurns(r: WebGLRenderer, scene: Scene, cam: Camera, probe: WebGLRenderTarget, alive: () => boolean = () => true): Promise<void> {
  const gl = r.getContext() as WebGL2RenderingContext;
  if (gl.getExtension("KHR_parallel_shader_compile")) {
    r.setRenderTarget(probe);
    const p = r.compileAsync(scene, cam);
    r.setRenderTarget(null);
    await p;
    linkedOrThrow(r);
    return;
  }
  const seen = new Set<string>();
  const parts: Object3D[] = [];
  scene.traverse((o) => {
    const q = o as Mesh;
    if (!q.material) return;
    const g = q.geometry as BufferGeometry | undefined;
    const key = `${[q.material].flat().map((m) => m.uuid)}|${(q as InstancedMesh).isInstancedMesh ? 1 : 0}|${g ? Object.keys(g.morphAttributes) : ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(o);
  });
  for (const o of parts) {
    if (!alive() || gl.isContextLost()) return;
    const before = r.info?.programs?.length ?? 0;
    r.setRenderTarget(probe);
    r.compile(o, cam, scene);
    r.setRenderTarget(null);
    if ((r.info?.programs?.length ?? 0) !== before) await gpuDone(gl);
  }
  linkedOrThrow(r);
}

/**
 * O mapa de sombra como o three.js faria (PCF), mas com profundidade de 16 bits e cor de um canal: a de 24 bits com a
 * cor inteira parava a GPU do celular por 180–270 ms na primeira limpeza (Adreno 610), esta para 15–19 ms, e a
 * memória cai de 32 para 12 MB. A sombra é a mesma: a câmera da sombra tem no máximo 500 mm de fundo, e os degraus de
 * 16 bits (< 0,008 mm) são uns 40 vezes menores que o desvio (bias) de cada player. Chamar depois de `mapSize`.
 */
export function shadowMapTarget(light: DirectionalLight, r: WebGLRenderer): void {
  const s = light.shadow;
  const t = new WebGLRenderTarget(s.mapSize.x, s.mapSize.y, { format: RedFormat });
  const d = new DepthTexture(s.mapSize.x, s.mapSize.y, UnsignedShortType);
  d.name = light.name + ".shadowMap";
  d.format = DepthFormat;
  d.compareFunction = r.state.buffers.depth.getReversed() ? GreaterEqualCompare : LessEqualCompare;
  d.minFilter = LinearFilter;
  d.magFilter = LinearFilter;
  t.depthTexture = d;
  s.map?.dispose();
  s.map = t;
}

/**
 * O mapa de sombra nasce no primeiro desenho dela, e a primeira limpeza prepara a textura inteira de uma vez (mesmo a
 * de 16 bits custa ~20 ms no celular). Aqui ele nasce ainda na montagem, antes de o player aparecer, e a sombra
 * continua pedida para o primeiro quadro.
 */
export async function warmShadows(r: WebGLRenderer, scene: Scene, probe: WebGLRenderTarget): Promise<void> {
  if (!r.shadowMap?.enabled) return;
  const cam = new PerspectiveCamera();
  cam.layers.enableAll();
  r.shadowMap.needsUpdate = true;
  r.setRenderTarget(probe);
  r.render(scene, cam);
  r.setRenderTarget(null);
  r.shadowMap.needsUpdate = true;
  await gpuDone(r.getContext() as WebGL2RenderingContext);
}

/** Todos os programas do three.js ligaram? (o lugar do checkShaderErrors, sem pedir os logs) */
function linkedOrThrow(r: WebGLRenderer) {
  const gl = r.getContext() as WebGL2RenderingContext;
  for (const p of r.info?.programs ?? []) {
    if (gl.isContextLost()) return;
    const prog = p.program as WebGLProgram;
    if (gl.getProgramParameter(prog, gl.LINK_STATUS) === false) throw new Error(`three.js: o programa ${p.name} não ligou: ${gl.getProgramInfoLog(prog) ?? ""}`);
  }
}

/**
 * Um renderer que não desenha: só o que os construtores das cenas leem (as opções da sombra e o sentido do
 * teste de profundidade). Serve para montar as peças de um player na CPU, sem placa, antes da abertura.
 */
export function cpuOnlyRenderer(): WebGLRenderer {
  return { shadowMap: {}, state: { buffers: { depth: { getReversed: () => false } } } } as unknown as WebGLRenderer;
}

/**
 * Junta as peças paradas de uma camada que dividem pai, material e sombra numa malha só (a matriz de cada
 * uma vai para os vértices): a mesma geometria e o mesmo material, com bem menos chamadas de desenho. No
 * celular cada chamada custa ~0,13 ms; o CD player tinha 118 peças por dentro. Ficam de fora as que o
 * código mexe (`keep`), as transparentes (a ordem delas importa), as instanciadas e as que têm filhos.
 */
export function mergeStill(root: Object3D, layer: number, keep: ReadonlySet<Object3D>, track: (g: BufferGeometry) => void): number {
  let saved = 0;
  const parents: Object3D[] = [];
  root.traverse((o) => parents.push(o));
  for (const parent of parents) {
    const groups = new Map<string, Mesh[]>();
    for (const c of parent.children) {
      const q = c as Mesh;
      if (!q.isMesh || (q as InstancedMesh).isInstancedMesh || keep.has(q) || q.children.length || q.layers.mask !== 1 << layer) continue;
      const mat = q.material as Material;
      if (Array.isArray(q.material) || mat.transparent || !q.visible || q.renderOrder || q.onBeforeRender !== Mesh.prototype.onBeforeRender) continue;
      const g = q.geometry;
      if (Object.keys(g.morphAttributes).length) continue;
      const k = `${mat.uuid}|${+q.castShadow}${+q.receiveShadow}${+q.frustumCulled}|${Object.keys(g.attributes).sort().join(",")}`;
      const list = groups.get(k);
      if (list) list.push(q);
      else groups.set(k, [q]);
    }
    for (const qs of groups.values()) {
      if (qs.length < 2) continue;
      const gs = qs.map((q) => {
        q.updateMatrix();
        const g = q.geometry.index ? q.geometry.toNonIndexed() : q.geometry.clone();
        g.applyMatrix4(q.matrix);
        return g;
      });
      const merged = mergeGeometries(gs, false);
      for (const g of gs) g.dispose();
      if (!merged) continue;
      const first = qs[0];
      const one = new Mesh(merged, first.material);
      one.layers.mask = first.layers.mask;
      one.castShadow = first.castShadow;
      one.receiveShadow = first.receiveShadow;
      one.frustumCulled = first.frustumCulled;
      for (const q of qs) parent.remove(q);
      parent.add(one);
      track(merged);
      saved += qs.length - 1;
    }
  }
  return saved;
}
