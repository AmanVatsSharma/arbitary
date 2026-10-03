'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import styles from './ui.module.css';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Keeps one crashing widget (bad payload, render bug) from taking down the
 * whole trading terminal. Renders a retry affordance instead.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // eslint-disable-next-line no-console
    console.error('[dashboard] render error', error, info.componentStack);
  }

  private retry = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      return (
        <div className={styles.errorBox}>
          <div className={styles.errorTitle}>Panel failed to render</div>
          <div className={styles.muted}>{String(this.state.error.message)}</div>
          <button className={styles.errorRetry} onClick={this.retry}>
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
