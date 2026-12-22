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
        <div className="min-h-screen bg-[#0E0E10] text-[#F4F4F5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#161619] border border-white/[0.08] rounded-lg p-6">
            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#A86B72]/14 border border-[#A86B72]/25 text-[11px] font-medium text-[#D4A6AC]">
              Runtime Error
            </div>
            <p className="mt-3 text-[12.5px] font-mono text-[#8E8E93] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 h-8 px-3.5 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all cursor-pointer"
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
