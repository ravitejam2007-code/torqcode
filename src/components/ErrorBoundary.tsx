import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logDiagnostic } from '../services/desktopBridge';

interface ErrorBoundaryProps {
  areaName: string;
  children: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'Unexpected rendering error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    void logDiagnostic(
      'ERROR',
      `UI ErrorBoundary (${this.props.areaName}): ${error.message} ${info.componentStack ?? ''}`,
    );
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="error-boundary-fallback" role="alert">
          <strong>{this.props.areaName} encountered an error</strong>
          <p>{this.state.message}</p>
          <button type="button" className="btn-secondary btn-small" onClick={this.handleRetry}>
            Recover {this.props.areaName}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
