import type { ErrorInfo, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

// Não há DOM no Vitest deste projeto: a classe é usada direto, sem montar na tela. O que o React
// faz (chamar getDerivedStateFromError e render) é refeito aqui na mesma ordem.

type Props = ConstructorParameters<typeof ErrorBoundary>[0];

function make(props: Partial<Props> & { fallback: Props["fallback"] }) {
  const boundary = new ErrorBoundary({ children: "filhos", ...props });
  // sem montar, o setState do React só avisa: aplica a mudança à mão
  boundary.setState = ((patch: unknown) => {
    const next = typeof patch === "function" ? (patch as (s: unknown, p: unknown) => object)(boundary.state, boundary.props) : (patch as object);
    boundary.state = { ...boundary.state, ...next };
  }) as typeof boundary.setState;
  return boundary;
}

const boom = new Error("quebrou");
const catchError = (b: ErrorBoundary) => {
  b.state = { ...b.state, ...ErrorBoundary.getDerivedStateFromError(boom) };
};

describe("ErrorBoundary", () => {
  it("sem erro, mostra os filhos", () => {
    expect(make({ fallback: "seguro" }).render()).toBe("filhos");
  });

  it("depois de um erro, mostra o que é seguro no lugar dos filhos", () => {
    const b = make({ fallback: "seguro" });
    catchError(b);
    expect(b.render()).toBe("seguro");
  });

  it("o fallback pode ser uma função que recebe como tentar de novo", () => {
    const seen: Array<() => void> = [];
    const b = make({
      fallback: (retry) => {
        seen.push(retry);
        return "seguro";
      },
    });
    catchError(b);
    expect(b.render()).toBe("seguro");
    seen[0]();
    expect(b.render()).toBe("filhos");
  });

  it("repassa o erro a quem quiser saber (componentDidCatch)", () => {
    const onError = vi.fn();
    const b = make({ fallback: "seguro", onError });
    const info = { componentStack: "em Info" } as ErrorInfo;
    b.componentDidCatch(boom, info);
    expect(onError).toHaveBeenCalledWith(boom, info);
  });

  it("sem onError, componentDidCatch não quebra", () => {
    expect(() => make({ fallback: "seguro" }).componentDidCatch(boom, { componentStack: "" } as ErrorInfo)).not.toThrow();
  });
});

describe("ErrorBoundary: tentar de novo quando resetKey muda", () => {
  const derive = (props: { resetKey?: unknown; fallback: ReactNode }, state: ErrorBoundary["state"]) =>
    ErrorBoundary.getDerivedStateFromProps(props as Props, state);

  it("o mesmo resetKey mantém o erro", () => {
    const state = { error: boom, resetKey: false };
    expect(derive({ resetKey: false, fallback: "x" }, state)).toBeNull();
  });

  it("resetKey diferente descarta o erro e guarda o novo", () => {
    const state = { error: boom, resetKey: false };
    expect(derive({ resetKey: true, fallback: "x" }, state)).toEqual({ error: null, resetKey: true });
  });

  it("sem erro, só acompanha o resetKey", () => {
    expect(derive({ resetKey: 2, fallback: "x" }, { error: null, resetKey: 1 })).toEqual({ resetKey: 2 });
    expect(derive({ resetKey: 1, fallback: "x" }, { error: null, resetKey: 1 })).toBeNull();
  });

  it("um erro lançado na mesma troca do resetKey não se perde (nem entra em laço)", () => {
    // 1) a troca chega: o resetKey novo é guardado
    const before = { error: null, resetKey: false };
    const patch = derive({ resetKey: true, fallback: "x" }, before) as { resetKey: boolean };
    // 2) o filho lança: o React guarda o erro e renderiza de novo com as mesmas props
    const afterError = { ...before, ...patch, ...ErrorBoundary.getDerivedStateFromError(boom) };
    expect(afterError.error).toBe(boom);
    expect(derive({ resetKey: true, fallback: "x" }, afterError)).toBeNull(); // continua mostrando o fallback
  });
});
