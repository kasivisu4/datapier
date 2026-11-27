import { Component, type ReactNode } from 'react';

/** Shows a broken Panel's error in place, instead of blanking the whole app. */
export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="m-4 rounded-md bg-bad-soft p-3 text-xs text-bad">
        <b>{this.props.label} failed to draw.</b> {this.state.error.message}
        <pre className="mt-2 whitespace-pre-wrap text-[11px] opacity-70">{this.state.error.stack?.split('\n').slice(0, 4).join('\n')}</pre>
        <button className="mt-2 cursor-pointer underline" onClick={() => this.setState({ error: null })}>Try again</button>
      </div>
    );
  }
}
