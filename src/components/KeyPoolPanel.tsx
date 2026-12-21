import { useEffect, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  ApiKeyEntry,
  ApiProvider,
  PROVIDER_META,
  formatMaskedKeyLabel,
} from '../types';

interface KeyPoolPanelProps {
  apiKeys: ApiKeyEntry[];
  onAddKey: (provider: ApiProvider, secret: string, label: string, model: string) => void;
  onToggleKey: (id: string) => void;
  onResetKey: (id: string) => void;
  onDeleteKey: (id: string) => void;
  onExpireCooldowns: () => void;
  compact?: boolean;
}

const FIELD_CLASS =
  'w-full px-2.5 py-1.5 text-[12px] bg-[#0A0A0B] border border-white/[0.08] rounded-md text-[#F4F4F5] placeholder-[#52525B] transition-all focus:outline-none focus:border-emerald-500/50 focus:ring-2 focus:ring-emerald-500/20';

export function KeyPoolPanel({
  apiKeys,
  onAddKey,
  onToggleKey,
  onResetKey,
  onDeleteKey,
  onExpireCooldowns,
  compact = false,
}: KeyPoolPanelProps) {
  const [provider, setProvider] = useState<ApiProvider>('gemini');
  const [label, setLabel] = useState('');
  const [secret, setSecret] = useState('');
  const [model, setModel] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasCoolingKey = apiKeys.some(
    (k) => k.status === 'cooldown' && k.cooldownUntil !== null && k.cooldownUntil > nowMs
  );

  useEffect(() => {
    const anyCooldown = apiKeys.some((k) => k.status === 'cooldown' && k.cooldownUntil !== null);
    if (!anyCooldown) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (apiKeys.some((k) => k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil <= current)) {
        onExpireCooldowns();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [apiKeys, onExpireCooldowns]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSecret = secret.trim();
    if (!cleanSecret) {
      setFormError('Paste an API key first.');
      return;
    }
    setFormError(null);
    onAddKey(
      provider,
      cleanSecret,
      label.trim(),
      model.trim() || PROVIDER_META[provider].defaultModel
    );
    setSecret('');
    setLabel('');
    setModel('');
  };

  const renderStatusPill = (k: ApiKeyEntry) => {
    if (!k.enabled) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-zinc-500/15 border border-white/[0.06] text-[11px] font-medium text-zinc-400">
          <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" aria-hidden="true" />
          Disabled
        </span>
      );
    }
    if (k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil > nowMs) {
      const secs = Math.max(1, Math.ceil((k.cooldownUntil - nowMs) / 1000));
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/25 text-[11px] font-mono font-medium text-amber-300 tabular-nums">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />
          Cooling · {secs}s
        </span>
      );
    }
    if (k.status === 'invalid') {
      return (
        <span
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-500/25 text-[11px] font-medium text-rose-300"
          title={k.lastError || 'Invalid key'}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-rose-400" aria-hidden="true" />
          Invalid
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-[11px] font-medium text-emerald-300"
        title={k.lastError || undefined}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
        Active
      </span>
    );
  };

  const sortedKeys = [...apiKeys].sort(
    (a, b) => PROVIDER_META[a.provider].order - PROVIDER_META[b.provider].order
  );

  const activeCount = apiKeys.filter((k) => k.enabled && k.status === 'active').length;

  return (
    <section className="bg-[#121215] border border-white/[0.07] rounded-lg overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-[#F4F4F5]">
            API Key Pool &amp; Auto-Rotation
          </h2>
          <p className="text-[11px] font-mono text-[#52525B]">
            Order: Gemini → Groq → OpenRouter · localStorage only · direct browser requests
            {hasCoolingKey ? ' · cooldown active' : ''}
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border font-mono text-[11px] tabular-nums ${
            activeCount > 0
              ? 'bg-emerald-500/15 border-emerald-500/25 text-emerald-300'
              : 'bg-zinc-500/15 border-white/[0.08] text-zinc-400'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${activeCount > 0 ? 'bg-emerald-400' : 'bg-zinc-500'}`}
            aria-hidden="true"
          />
          {activeCount} active / {apiKeys.length} total
        </span>
      </div>

      {/* Add Key Form inside refined dashed box */}
      <div className="p-3 border-b border-white/[0.07]">
        <form
          onSubmit={handleAdd}
          className={`p-3 rounded-lg border border-dashed border-white/[0.12] bg-[#0A0A0B]/55 grid grid-cols-1 ${
            compact ? 'sm:grid-cols-12' : 'sm:grid-cols-12'
          } gap-2.5 items-end transition-colors focus-within:border-emerald-500/35`}
        >
          <div className="sm:col-span-2">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Provider
            </label>
            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as ApiProvider);
                setModel('');
              }}
              className={FIELD_CLASS}
            >
              <option value="gemini" className="bg-[#121215]">Gemini</option>
              <option value="groq" className="bg-[#121215]">Groq</option>
              <option value="openrouter" className="bg-[#121215]">OpenRouter</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Label (optional)
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={`${PROVIDER_META[provider].label} #${
                apiKeys.filter((k) => k.provider === provider).length + 1
              }`}
              className={FIELD_CLASS}
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              API Key (local only)
            </label>
            <input
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value);
                setFormError(null);
              }}
              placeholder={PROVIDER_META[provider].placeholder}
              className={`${FIELD_CLASS} font-mono`}
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-[10px] font-medium uppercase tracking-[0.06em] text-[#A1A1AA] mb-1">
              Model (optional)
            </label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={PROVIDER_META[provider].defaultModel}
              className={`${FIELD_CLASS} font-mono text-[11.5px]`}
            />
          </div>

          <div className="sm:col-span-2">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[#0A0A0B] bg-[#10B981] rounded-md hover:bg-emerald-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Key
            </button>
          </div>

          {formError && (
            <div className="sm:col-span-12 text-[11px] font-mono text-rose-400">{formError}</div>
          )}
        </form>
      </div>

      {/* Live Key Table */}
      <div className="overflow-x-auto max-h-80 overflow-y-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead className="sticky top-0 z-10 bg-[#121215]/90 backdrop-blur-md">
            <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-[0.06em] text-[#A1A1AA]">
              <th className="py-2 px-3.5 font-medium">Key Label</th>
              <th className="py-2 px-3 font-medium w-28">Provider</th>
              <th className="py-2 px-3 font-medium">Model</th>
              <th className="py-2 px-3 font-medium w-44">Status</th>
              <th className="py-2 px-3 font-medium text-right w-20">Today</th>
              <th className="py-2 px-3.5 font-medium text-right w-44">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05] font-mono text-[11.5px]">
            {sortedKeys.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-7 px-3 text-center font-sans text-[12px] text-[#52525B]">
                  No keys added yet. Add one or more Gemini, Groq, or OpenRouter keys above for Gmail Sync and the Tailor Note drawer.
                </td>
              </tr>
            ) : (
              sortedKeys.map((k) => {
                const needsReset = k.status === 'cooldown' || k.status === 'invalid';
                return (
                  <tr key={k.id} className="hover:bg-[#1A1A1F] transition-colors">
                    <td className="py-2 px-3.5 text-[#F4F4F5] font-medium whitespace-nowrap">
                      {formatMaskedKeyLabel(k)}
                    </td>
                    <td className="py-2 px-3 font-sans text-[#A1A1AA] whitespace-nowrap">
                      {PROVIDER_META[k.provider].label}
                    </td>
                    <td className="py-2 px-3 text-[#A1A1AA] max-w-[210px] truncate">
                      {k.model || PROVIDER_META[k.provider].defaultModel}
                    </td>
                    <td className="py-1.5 px-3 whitespace-nowrap font-sans">
                      {renderStatusPill(k)}
                      {k.lastError && k.status === 'active' && (
                        <span
                          className="ml-2 text-[10px] font-mono text-[#52525B]"
                          title={k.lastError}
                        >
                          {k.lastError}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right text-[#F4F4F5] tabular-nums">
                      {k.requestsToday}
                    </td>
                    <td className="py-1.5 px-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 font-sans">
                        <button
                          type="button"
                          onClick={() => onToggleKey(k.id)}
                          className={`px-2 py-0.5 text-[11px] font-medium border rounded-md transition-all cursor-pointer ${
                            k.enabled
                              ? 'text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5] hover:border-white/[0.18] hover:bg-white/[0.04]'
                              : 'text-[#52525B] border-white/[0.06] hover:text-emerald-300 hover:border-emerald-500/30'
                          }`}
                        >
                          {k.enabled ? 'Disable' : 'Enable'}
                        </button>
                        {needsReset && (
                          <button
                            type="button"
                            onClick={() => onResetKey(k.id)}
                            title="Clear cooldown / invalid status"
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-amber-300 border border-amber-500/30 bg-amber-500/10 rounded-md hover:bg-amber-500/20 transition-all cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Reset
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteKey(k.id)}
                          aria-label={`Delete ${k.label}`}
                          className="p-1 text-[#52525B] hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
