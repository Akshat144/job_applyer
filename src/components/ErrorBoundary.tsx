import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('UI ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0A0A0B] text-[#F4F4F5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#121215] border border-white/[0.07] rounded-lg p-6">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/25 text-[11px] font-medium text-rose-300">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
              Runtime Error
            </div>
            <p className="mt-3 text-[12.5px] font-mono text-[#A1A1AA] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 px-3 py-1.5 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 transition-colors cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
