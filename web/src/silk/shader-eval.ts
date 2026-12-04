// Só para os testes: executa em JavaScript as funções de cálculo do vidro direto do texto do shader
// (WGSL ou GLSL), para conferir os números da lente sem GPU e sem copiar a fórmula. Entende o que o
// vidro usa: declarações, atribuição, if/else, return, contas com vetores, swizzle e as funções de
// BUILTINS. Qualquer outra coisa vira erro. Funções do shader podem ser trocadas (`overrides`): a leitura
// da textura, por exemplo, pode devolver a própria coordenada lida.

type Scalar = number | boolean;
export type Value = Scalar | Scalar[];
type Env = Map<string, Value>;
type Expr = (env: Env) => Value;
type Stmt = (env: Env) => Value | undefined;

/** Aplica a conta número a número; um escalar vale para todas as posições do vetor. */
function each(f: (x: number, y: number, z: number) => Scalar, x: Value, y: Value = 0, z: Value = 0): Value {
  const [ax, ay, az] = [Array.isArray(x), Array.isArray(y), Array.isArray(z)];
  const size = ax ? (x as Scalar[]).length : ay ? (y as Scalar[]).length : az ? (z as Scalar[]).length : 0;
  if (!size) return f(x as number, y as number, z as number);
  const out: Scalar[] = new Array(size);
  for (let i = 0; i < size; i++) out[i] = f((ax ? (x as Scalar[])[i] : x) as number, (ay ? (y as Scalar[])[i] : y) as number, (az ? (z as Scalar[])[i] : z) as number);
  return out;
}

const dot = (a: Value, b: Value) => (Array.isArray(a) ? a : [a]).reduce<number>((sum, x, i) => sum + Number(x) * Number((b as number[])[i]), 0);
const length = (a: Value) => Math.sqrt(dot(a, a));
const build = (size: number) => (...args: Value[]): Value => {
  const flat = args.flat();
  return flat.length === 1 ? Array<Scalar>(size).fill(flat[0]) : flat;
};

const BUILTINS: Record<string, (...args: Value[]) => Value> = {
  abs: (a) => each(Math.abs, a),
  sign: (a) => each(Math.sign, a),
  sqrt: (a) => each(Math.sqrt, a),
  pow: (a, b) => each(Math.pow, a, b),
  log2: (a) => each(Math.log2, a),
  min: (a, b) => each((x, y) => Math.min(x, y), a, b),
  max: (a, b) => each((x, y) => Math.max(x, y), a, b),
  clamp: (x, a, b) => each((v, lo, hi) => Math.min(Math.max(v, lo), hi), x, a, b),
  mix: (a, b, t) => each((x, y, k) => x + (y - x) * k, a, b, t),
  smoothstep: (a, b, x) =>
    each(
      (v, lo, hi) => {
        const t = Math.min(Math.max((v - lo) / (hi - lo), 0), 1);
        return t * t * (3 - 2 * t);
      },
      x,
      a,
      b,
    ),
  select: (no, yes, cond) => (Array.isArray(cond) ? each((n, y, c) => (c ? y : n), no, yes, cond) : cond ? yes : no),
  dot,
  length,
  normalize: (a) => each((x, len) => x / len, a, length(a)),
};
for (const size of [2, 3, 4]) BUILTINS[`vec${size}`] = BUILTINS[`vec${size}f`] = build(size);

const OPERATORS: [string, (a: number, b: number) => Scalar][][] = [
  [["&&", (a, b) => Boolean(a) && Boolean(b)]],
  [
    ["<=", (a, b) => a <= b],
    [">=", (a, b) => a >= b],
    ["<", (a, b) => a < b],
    [">", (a, b) => a > b],
  ],
  [
    ["+", (a, b) => a + b],
    ["-", (a, b) => a - b],
  ],
  [
    ["*", (a, b) => a * b],
    ["/", (a, b) => a / b],
  ],
];

export function loadShader(
  source: string,
  globals: Record<string, Value>,
  overrides: Record<string, (...args: Value[]) => Value> = {},
) {
  // params.size (WGSL) vira o nome size, igual aos uniforms soltos do GLSL
  const src = source.replace(/\/\/.*$/gm, "").replace(/\bparams\./g, "");
  const base: Env = new Map<string, Value>([["true", true], ["false", false], ...Object.entries(globals)]);
  const functions = new Map<string, (...args: Value[]) => Value>();

  function parse(code: string): Stmt[] {
    const tokens = code.match(/\d+(?:\.\d+)?(?:e-?\d+)?|[A-Za-z_]\w*|[<>=]=|&&|[^\s\w]/g) ?? [];
    let at = 0;
    const take = (token: string) => tokens[at] === token && ++at > 0;
    const expect = (token: string) => {
      if (!take(token)) throw new Error(`esperava "${token}" em: ${tokens.slice(Math.max(at - 8, 0), at + 4).join(" ")}`);
    };
    const list = () => {
      const items: Expr[] = [];
      while (!take(")")) {
        items.push(ternary());
        take(",");
      }
      return items;
    };

    function primary(): Expr {
      if (take("-")) {
        const value = primary();
        return (env) => each((x) => -x, value(env));
      }
      let expr: Expr;
      if (take("(")) {
        expr = ternary();
        expect(")");
      } else {
        const name = tokens[at++];
        if (/^\d/.test(name)) {
          const value = Number(name);
          expr = () => value;
        } else if (take("(")) {
          const args = list();
          expr = (env) => (BUILTINS[name] ?? call(name))(...args.map((arg) => arg(env)));
        } else {
          expr = (env) => {
            const value = env.get(name) ?? base.get(name);
            if (value === undefined) throw new Error(`nome desconhecido no shader: ${name}`);
            return value;
          };
        }
      }
      while (take(".")) {
        const vector = expr;
        const parts = [...tokens[at++]].map((c) => Math.max("xyzw".indexOf(c), "rgba".indexOf(c)));
        expr = (env) => {
          const value = vector(env) as Scalar[];
          return parts.length === 1 ? value[parts[0]] : parts.map((i) => value[i]);
        };
      }
      return expr;
    }

    function binary(level: number): Expr {
      if (level === OPERATORS.length) return primary();
      let left = binary(level + 1);
      for (;;) {
        const found = OPERATORS[level].find(([op]) => take(op));
        if (!found) return left;
        const [a, b] = [left, binary(level + 1)];
        left = (env) => each(found[1], a(env), b(env));
      }
    }

    function ternary(): Expr {
      const cond = binary(0);
      if (!take("?")) return cond;
      const yes = ternary();
      expect(":");
      const no = ternary();
      return (env) => (cond(env) ? yes(env) : no(env));
    }

    function block(): Stmt[] {
      const body: Stmt[] = [];
      if (take("{")) while (!take("}")) body.push(statement());
      else body.push(statement());
      return body;
    }

    function statement(): Stmt {
      if (take("if")) {
        const cond = primary();
        const yes = block();
        const no = take("else") ? block() : [];
        return (env) => run(cond(env) ? yes : no, env);
      }
      if (take("return")) {
        const value = ternary();
        expect(";");
        return value;
      }
      const declared = tokens[at + 1] !== "=";
      if (declared) at++; // let, var, float, vec2... (sem isso, é uma atribuição)
      const name = tokens[at++];
      if (take(":")) at++; // tipo no WGSL
      if (take(";")) return (env) => void env.set(name, 0); // declarada sem valor
      expect("=");
      const value = ternary();
      expect(";");
      // atribuição a um nome que a função não declarou: a variável do módulo (var<private> no WGSL)
      return (env) => void (declared || env.has(name) ? env : base).set(name, value(env));
    }

    const body: Stmt[] = [];
    while (at < tokens.length) body.push(statement());
    return body;
  }

  function run(body: Stmt[], env: Env): Value | undefined {
    for (const step of body) {
      const value = step(env);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  function call(name: string) {
    if (overrides[name]) return overrides[name];
    let fn = functions.get(name);
    if (!fn) {
      const head = src.match(new RegExp(`\\b(?:fn|float|vec[234])\\s+${name}\\(([^)]*)\\)[^{;]*\\{`));
      if (!head) throw new Error(`função não encontrada no shader: ${name}`);
      const start = head.index! + head[0].length;
      let end = start;
      for (let depth = 1; depth > 0; end++) depth += src[end] === "{" ? 1 : src[end] === "}" ? -1 : 0;
      const params = head[1].split(",").map((p) => p.split(":")[0].trim().split(/\s+/).pop()!);
      const body = parse(src.slice(start, end - 1));
      fn = (...args) => run(body, new Map(params.map((p, i) => [p, args[i]])))!;
      functions.set(name, fn);
    }
    return fn;
  }

  for (const [, name, value] of src.matchAll(/\bconst (?:float )?(\w+)(?:: f32)? = (\d[\d.]*);/g)) base.set(name, Number(value));
  // `global(nome)`: o valor atual de uma variável do módulo (o que as funções já escreveram nela)
  return Object.assign(call, { global: (name: string) => base.get(name) });
}
