import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  title?: string;
  description?: string;
  compact?: boolean;
  resetKey?: string | number;
  onReset?: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[ErrorBoundary]', error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      title = 'Something went wrong in this view',
      description = 'You can safely retry rendering this panel without losing your data.',
      compact = false,
    } = this.props;

    return (
      <div
        role="alert"
        className={`flex flex-col items-center justify-center rounded-xl border border-rose-500/35 bg-[#15191d] text-center ${
          compact ? 'gap-2 p-4' : 'gap-3 p-6 sm:p-8'
        }`}
      >
        <div className="flex items-center gap-2 text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="text-xs font-semibold sm:text-sm">{title}</span>
        </div>
        <p className="max-w-md text-xs text-slate-400">
          {this.state.errorMessage || description}
        </p>
        <button
          type="button"
          onClick={this.handleRetry}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c353d] bg-[#0e1113] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:border-emerald-500 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Retry View
        </button>
      </div>
    );
  }
}
