import { Component, type ErrorInfo, type ReactNode } from 'react';
import './resilience.css';

export const ERROR_BOUNDARY_MESSAGE = 'Something went wrong';

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Optional key; when it changes (e.g., route change), the boundary resets. */
  resetKey?: string | number;
  /** Reload handler (defaults to window.location.reload). */
  onReload?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Catches render/lifecycle errors in its subtree and shows
 * "Something went wrong" with a Reload button so the rest of the page keeps working.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (import.meta.env.DEV) {
      console.error('ErrorBoundary caught an error:', error, info.componentStack);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleReload = () => {
    if (this.props.onReload) {
      this.props.onReload();
    } else {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <section
          className="error-boundary-fallback"
          role="alert"
          data-testid="error-boundary-fallback"
        >
          <p className="error-boundary-message">{ERROR_BOUNDARY_MESSAGE}</p>
          <button
            type="button"
            className="btn btn-primary error-boundary-reload"
            onClick={this.handleReload}
          >
            Reload
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}
