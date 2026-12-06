import { Component, type ReactNode } from 'react';
import { errorMessage } from './error-message';
import { ErrorMessage } from './ErrorMessage';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error?: unknown;
  failed: boolean;
}

/** Shows the message of an error thrown while rendering, with a reload link, instead of a blank page. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error, failed: true };
  }

  override render() {
    if (this.state.failed) {
      return <ErrorMessage title="Something went wrong." message={errorMessage(this.state.error)} />;
    }
    return this.props.children;
  }
}
