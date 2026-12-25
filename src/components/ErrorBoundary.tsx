import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled gracefully by rendering the recovery view
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-canvas text-ink p-6">
          <div className="w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-xl text-center space-y-4">
            <h1 className="text-lg font-bold text-ink">
              Something went wrong / کچھ خرابی پیش آ گئی
            </h1>
            <p className="text-sm text-muted leading-relaxed">
              The screen encountered an unexpected error. Please reload the page to continue safely.
            </p>
            <p className="text-sm text-muted leading-relaxed" dir="rtl">
              اسکرین میں غیر متوقع خرابی آئی ہے۔ براہ کرم جاری رکھنے کے لیے صفحہ دوبارہ لوڈ کریں۔
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full rounded-lg bg-accent hover:bg-accent-hover py-2.5 px-4 text-sm font-semibold text-white cursor-pointer transition-colors"
            >
              Reload Page / صفحہ دوبارہ لوڈ کریں
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
