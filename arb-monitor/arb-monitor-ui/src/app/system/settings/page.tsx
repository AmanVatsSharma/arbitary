'use client';

import { useState } from 'react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import styles from '../system.module.css';

type ConfigureState = 'idle' | 'saving' | 'ok' | 'error';

export default function SettingsPage() {
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://api.binance.com');
  const [status, setStatus] = useState<{ kind: ConfigureState; message?: string }>({ kind: 'idle' });

  const save = async () => {
    if (!apiKey.trim() || !apiSecret.trim()) {
      setStatus({ kind: 'error', message: 'API Key and API Secret are both required.' });
      return;
    }
    setStatus({ kind: 'saving' });
    try {
      const res = await fetch('/api/execution/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ apiKey, apiSecret, baseUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? 'Failed to save');
      setStatus({ kind: 'ok', message: 'Live Binance trading enabled. All orders will execute on the real exchange.' });
    } catch (e) {
      setStatus({ kind: 'error', message: (e as Error).message });
    }
  };

  return (
    <div className={styles.contentInner}>
      <h1 className={styles.pageTitle}>Settings</h1>

      <ErrorBoundary>
        <section className={styles.panel}>
          <div className={styles.panelHead}>
            <span className={styles.panelTitle}>Binance API Configuration</span>
          </div>
          <p style={{ margin: '0 0 16px', opacity: 0.7, fontSize: 14 }}>
            All orders are executed live on Binance Spot. No paper trading or simulated orders are available.
            Use the testnet URL for risk-free testing with fake funds.
          </p>
          <div className={styles.form}>
            <label className={styles.formLabel}>Binance API Key</label>
            <input
              className={styles.field}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Enter your Binance API key"
              autoComplete="off"
            />

            <label className={styles.formLabel}>Binance API Secret</label>
            <input
              className={styles.field}
              type="password"
              value={apiSecret}
              onChange={(e) => setApiSecret(e.target.value)}
              placeholder="Enter your Binance API secret"
              autoComplete="off"
            />

            <label className={styles.formLabel}>Base URL</label>
            <input
              className={styles.field}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.binance.com"
            />

            <div style={{ marginTop: 12 }}>
              <button
                className={styles.btnPrimary}
                disabled={status.kind === 'saving' || !apiKey.trim() || !apiSecret.trim()}
                onClick={save}
              >
                {status.kind === 'saving' ? 'Saving…' : 'Connect to Binance'}
              </button>
            </div>

            {status.message && (
              <p className={status.kind === 'error' ? styles.textError : styles.textOk}>
                {status.message}
              </p>
            )}
          </div>
        </section>
      </ErrorBoundary>
    </div>
  );
}
