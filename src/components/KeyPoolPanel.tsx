import { useEffect, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  ApiKeyEntry,
  ApiProvider,
  PROVIDER_META,
  formatMaskedKeyLabel,
} from '../types';
import { DarkDropdown, DropdownOption } from './DarkDropdown';

interface KeyPoolPanelProps {
  apiKeys: ApiKeyEntry[];
  onAddKey: (provider: ApiProvider, secret: string, label: string, model: string) => void;
  onToggleKey: (id: string) => void;
  onResetKey: (id: string) => void;
  onDeleteKey: (id: string) => void;
  onExpireCooldowns: () => void;
  compact?: boolean;
}

const PROVIDER_OPTIONS: Array<DropdownOption<ApiProvider>> = [
  { value: 'gemini', label: 'Gemini' },
  { value: 'groq', label: 'Groq' },
  { value: 'openrouter', label: 'OpenRouter' },
];

const FIELD_CLASS =
  'w-full h-8 px-2.5 text-[12px] bg-[#0E0E10] border border-white/[0.09] rounded-md text-[#F4F4F5] placeholder-[#5C5C63] transition-all duration-150 focus:outline-none focus:border-white/[0.24] focus:ring-2 focus:ring-white/10';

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
        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.07] text-[11px] font-medium text-[#8E8E93]">
          Disabled
        </span>
      );
    }
    if (k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil > nowMs) {
      const secs = Math.max(1, Math.ceil((k.cooldownUntil - nowMs) / 1000));
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#B59A6B]/14 border border-[#B59A6B]/25 text-[11px] font-mono font-medium text-[#D6BE93] tabular-nums">
          Cooling · {secs}s
        </span>
      );
    }
    if (k.status === 'invalid') {
      return (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#A86B72]/14 border border-[#A86B72]/25 text-[11px] font-medium text-[#D4A6AC]"
          title={k.lastError || 'Invalid key'}
        >
          Invalid
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#6B9E8A]/14 border border-[#6B9E8A]/25 text-[11px] font-medium text-[#A6CFC0]"
        title={k.lastError || undefined}
      >
        Active
      </span>
    );
  };

  const sortedKeys = [...apiKeys].sort(
    (a, b) => PROVIDER_META[a.provider].order - PROVIDER_META[b.provider].order
  );

  const activeCount = apiKeys.filter((k) => k.enabled && k.status === 'active').length;

  return (
    <section className="bg-[#161619] border border-white/[0.07] rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-[#F4F4F5]">
            API Key Pool &amp; Auto-Rotation
          </h2>
          <p className="text-[11px] font-mono text-[#5C5C63]">
            Order: Gemini → Groq → OpenRouter · localStorage only · direct browser requests
            {hasCoolingKey ? ' · cooldown active' : ''}
          </p>
        </div>
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-white/[0.08] bg-white/[0.04] font-mono text-[11px] text-[#D4D4D8] tabular-nums">
          {activeCount} active / {apiKeys.length} total
        </span>
      </div>

      {/* Add Key Form */}
      <div className="p-3 border-b border-white/[0.07]">
        <form
          onSubmit={handleAdd}
          className={`p-3 rounded-lg border border-dashed border-white/[0.11] bg-[#0E0E10]/55 grid grid-cols-1 ${
            compact ? 'sm:grid-cols-12' : 'sm:grid-cols-12'
          } gap-2.5 items-end transition-colors focus-within:border-white/[0.24]`}
        >
          <div className="sm:col-span-2">
            <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
              Provider
            </label>
            <DarkDropdown
              value={provider}
              options={PROVIDER_OPTIONS}
              onChange={(next) => {
                setProvider(next);
                setModel('');
              }}
              fullWidth
              ariaLabel="Select API provider"
              popoverWidthClass="min-w-[140px]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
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
            <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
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
            <label className="block text-[10.5px] font-medium text-[#8E8E93] mb-1">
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
              className="w-full h-8 inline-flex items-center justify-center gap-1.5 px-2.5 text-[12px] font-medium text-[#0E0E10] bg-[#F4F4F5] rounded-md hover:bg-white active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Key
            </button>
          </div>

          {formError && (
            <div className="sm:col-span-12 text-[11px] font-mono text-[#D4A6AC]">{formError}</div>
          )}
        </form>
      </div>

      {/* Live Key Table */}
      <div className="overflow-x-auto max-h-80 overflow-y-auto">
        <table className="w-full text-left border-collapse text-[12px]">
          <thead className="sticky top-0 z-10 bg-[#161619]/92 backdrop-blur-md">
            <tr className="border-b border-white/[0.07] text-[10.5px] uppercase tracking-[0.06em] text-[#8E8E93]">
              <th className="py-2 px-4 font-medium">Key Label</th>
              <th className="py-2 px-4 font-medium w-28">Provider</th>
              <th className="py-2 px-4 font-medium">Model</th>
              <th className="py-2 px-4 font-medium w-40">Status</th>
              <th className="py-2 px-4 font-medium text-right w-20">Today</th>
              <th className="py-2 px-4 font-medium text-right w-44">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05] font-mono text-[11.5px]">
            {sortedKeys.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 px-4 text-center font-sans text-[12px] text-[#5C5C63]">
                  No keys added yet. Add Gemini, Groq, or OpenRouter keys above for Gmail Sync and the Tailor Note drawer.
                </td>
              </tr>
            ) : (
              sortedKeys.map((k) => {
                const needsReset = k.status === 'cooldown' || k.status === 'invalid';
                return (
                  <tr key={k.id} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-2 px-4 text-[#F4F4F5] font-medium whitespace-nowrap">
                      {formatMaskedKeyLabel(k)}
                    </td>
                    <td className="py-2 px-4 font-sans text-[#8E8E93] whitespace-nowrap">
                      {PROVIDER_META[k.provider].label}
                    </td>
                    <td className="py-2 px-4 text-[#8E8E93] max-w-[210px] truncate">
                      {k.model || PROVIDER_META[k.provider].defaultModel}
                    </td>
                    <td className="py-1.5 px-4 whitespace-nowrap font-sans">
                      {renderStatusPill(k)}
                      {k.lastError && k.status === 'active' && (
                        <span
                          className="ml-2 text-[10px] font-mono text-[#5C5C63]"
                          title={k.lastError}
                        >
                          {k.lastError}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right text-[#F4F4F5] tabular-nums">
                      {k.requestsToday}
                    </td>
                    <td className="py-1.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 font-sans">
                        <button
                          type="button"
                          onClick={() => onToggleKey(k.id)}
                          className={`h-7 px-2 text-[11px] font-medium border rounded-md active:scale-[0.98] transition-all cursor-pointer ${
                            k.enabled
                              ? 'text-[#D4D4D8] border-white/[0.09] hover:text-[#F4F4F5] hover:bg-white/[0.04]'
                              : 'text-[#5C5C63] border-white/[0.07] hover:text-[#D4D4D8]'
                          }`}
                        >
                          {k.enabled ? 'Disable' : 'Enable'}
                        </button>
                        {needsReset && (
                          <button
                            type="button"
                            onClick={() => onResetKey(k.id)}
                            title="Clear cooldown / invalid status"
                            className="h-7 inline-flex items-center gap-1 px-2 text-[11px] font-medium text-[#D6BE93] border border-[#B59A6B]/30 bg-[#B59A6B]/10 rounded-md hover:bg-[#B59A6B]/18 active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Reset
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteKey(k.id)}
                          aria-label={`Delete ${k.label}`}
                          className="p-1 text-[#5C5C63] hover:text-[#D4A6AC] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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
