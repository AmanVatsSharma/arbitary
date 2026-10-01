import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [saved, setSaved] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">{t('settings.title', 'Settings')}</h1>
      <form onSubmit={handleSave} className="space-y-4 max-w-xl">
        <label className="block">
          <span className="block text-sm mb-1">API Key</span>
          <input
            className="w-full border rounded px-3 py-2"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="binance-api-key"
          />
        </label>
        <label className="block">
          <span className="block text-sm mb-1">API Secret</span>
          <input
            className="w-full border rounded px-3 py-2"
            type="password"
            value={apiSecret}
            onChange={(e) => setApiSecret(e.target.value)}
            placeholder="••••••••••••••••"
          />
        </label>
        <label className="block">
          <span className="block text-sm mb-1">Language</span>
          <select
            className="w-full border rounded px-3 py-2"
            value={i18n.language}
            onChange={(e) => i18n.changeLanguage(e.target.value)}
          >
            <option value="en">English</option>
            <option value="zh">中文</option>
          </select>
        </label>
        <button
          type="submit"
          className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
        >
          {t('settings.save', 'Save')}
        </button>
        {saved && <p className="text-green-600 text-sm">Saved.</p>}
      </form>
    </div>
  );
}
