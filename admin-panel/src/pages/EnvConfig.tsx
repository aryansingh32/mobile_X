import { useState, useEffect } from 'react';
import { FileCode, AlertTriangle, RefreshCw } from 'lucide-react';
import { api } from '../services/api';

/**
 * Read-only view of the backend's .env, with secret values redacted server-side
 * (see redactEnvContent in adminController.ts).
 *
 * This page used to present itself as a "DANGER ZONE" editor that overwrote
 * the production .env. Two things were wrong with that: the POST /admin/env
 * endpoint it called never existed, so the save button 404'd every time; and
 * the approach is wrong regardless — the backend runs on a platform with an
 * ephemeral filesystem, so a written file is lost on the next deploy, and the
 * already-booted process wouldn't re-read it anyway. Runtime-tunable settings
 * belong in AppConfig (the Config page); real secrets belong in the hosting
 * platform's secret store.
 */
const EnvConfig = () => {
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchEnv = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/admin/env');
      setContent(data.data ?? '');
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ??
        'Failed to load environment configuration.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchEnv();
  }, []);

  if (loading) return <div className="p-6 text-white">Loading Environment Configuration...</div>;

  return (
    <div className="p-6 h-full flex flex-col">
      <div className="flex justify-between items-center mb-6">
        <h1 className="text-2xl font-bold text-white flex items-center">
          <FileCode className="mr-3 text-orange-400" /> Environment Viewer
        </h1>
        <button
          onClick={() => void fetchEnv()}
          className="bg-[#2A2A2A] hover:bg-[#333] text-white px-6 py-2 rounded-lg flex items-center transition-colors font-bold border border-[#333]"
        >
          <RefreshCw size={18} className="mr-2" /> Refresh
        </button>
      </div>

      <div className="bg-amber-900/20 border border-amber-500/50 rounded-lg p-4 mb-6 flex items-start">
        <AlertTriangle className="text-amber-500 mr-3 mt-1 flex-shrink-0" />
        <div>
          <h3 className="text-amber-400 font-bold mb-1">Read-only</h3>
          <p className="text-amber-300/80 text-sm">
            Secret values (keys matching <code className="bg-black/30 px-1 rounded">SECRET</code>,{' '}
            <code className="bg-black/30 px-1 rounded">KEY</code>, <code className="bg-black/30 px-1 rounded">TOKEN</code>,{' '}
            <code className="bg-black/30 px-1 rounded">PASSWORD</code>, <code className="bg-black/30 px-1 rounded">DATABASE_URL</code>,
            …) are redacted before they leave the server and are never shown here.
            Change them in your hosting platform's secret store, then redeploy. For settings you want to
            change at runtime without a deploy, use <strong>Config</strong> or <strong>Feature Flags</strong> instead.
          </p>
        </div>
      </div>

      {error && (
        <div className="bg-red-900/20 border border-red-500/50 rounded-lg p-4 mb-4 text-red-300 text-sm">{error}</div>
      )}

      <div className="flex-1 bg-[#1A1A1A] rounded-xl overflow-hidden border border-[#333] flex flex-col">
        <div className="bg-[#2A2A2A] px-4 py-2 border-b border-[#333] flex items-center justify-between">
          <span className="text-gray-400 text-sm font-mono">backend/.env</span>
          <span className="text-gray-500 text-xs uppercase tracking-wide">Read-only</span>
        </div>
        <pre className="flex-1 w-full bg-[#1A1A1A] text-green-400 font-mono p-4 overflow-auto text-sm whitespace-pre-wrap">
          {content || 'No .env file found on the server.'}
        </pre>
      </div>
    </div>
  );
};

export default EnvConfig;
