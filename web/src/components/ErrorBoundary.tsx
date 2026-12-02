import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  /** O que mostrar no lugar do que quebrou. A função recebe como tentar de novo. */
  fallback: ReactNode | ((retry: () => void) => ReactNode);
  /** Quando este valor muda, o erro guardado é descartado e os filhos tentam de novo. */
  resetKey?: unknown;
  /** Para quem quiser registrar o erro (o React já o mostra no console). */
  onError?: (error: Error, info: ErrorInfo) => void;
  children?: ReactNode;
}

interface State {
  error: Error | null;
  resetKey: unknown;
}

/**
 * Segura um erro de desenho de uma parte da tela. Sem isto, um erro em qualquer componente
 * desmonta a interface inteira e deixa só o fundo, em branco.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (Object.is(props.resetKey, state.resetKey)) return null;
    return state.error ? { error: null, resetKey: props.resetKey } : { resetKey: props.resetKey };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info);
  }

  retry = () => this.setState({ error: null });

  render() {
    if (!this.state.error) return this.props.children;
    const { fallback } = this.props;
    return typeof fallback === "function" ? fallback(this.retry) : fallback;
  }
}
