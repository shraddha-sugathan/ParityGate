import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
};

type State = {
  hasError: boolean;
  message: string;
};

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Kept quiet in production console; UI renders safe recovery state.
  }

  private reset = () => {
    this.setState({ hasError: false, message: '' });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="surface-pad" role="alert">
        <div className="banner banner-warn">
          <div>
            <strong>{this.props.fallbackTitle || 'Something went wrong in this surface.'}</strong>
            <p className="panel-note" style={{ marginTop: 6 }}>
              {this.state.message}
            </p>
            <div className="button-row">
              <button type="button" className="btn btn-red sm" onClick={this.reset}>
                Recover view
              </button>
              <button type="button" className="btn btn-outline sm" onClick={() => window.location.reload()}>
                Reload page
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
