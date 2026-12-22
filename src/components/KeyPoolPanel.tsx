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
  { value: 'gemini', label: 'Gemini', dotClass: 'bg-[#2563EB]' },
  { value: 'groq', label: 'Groq', dotClass: 'bg-[#D97706]' },
  { value: 'openrouter', label: 'OpenRouter', dotClass: 'bg-[#7C3AED]' },
];

const FIELD_CLASS =
  'w-full h-9 px-3 text-[12.5px] bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg text-[#0F172A] placeholder-[#94A3B8] transition-all duration-150 focus:outline-none focus:bg-white focus:border-[#2563EB] focus:ring-3 focus:ring-[#2563EB]/15';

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
        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#F1F5F9] border border-[#CBD5E1] text-[11px] font-semibold text-[#64748B]">
          Disabled
        </span>
      );
    }
    if (k.status === 'cooldown' && k.cooldownUntil && k.cooldownUntil > nowMs) {
      const secs = Math.max(1, Math.ceil((k.cooldownUntil - nowMs) / 1000));
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFFBEB] border border-[#FCD34D] text-[11px] font-mono font-semibold text-[#B45309] tabular-nums">
          Cooling · {secs}s
        </span>
      );
    }
    if (k.status === 'invalid') {
      return (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFF1F2] border border-[#FECDD3] text-[11px] font-semibold text-[#BE123C]"
          title={k.lastError || 'Invalid key'}
        >
          Invalid
        </span>
      );
    }
    return (
      <span
        className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] font-semibold text-[#047857]"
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
    <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC]/60">
        <div>
          <h2 className="text-[13.5px] font-bold text-[#0F172A]">
            API Key Pool &amp; Auto-Rotation
          </h2>
          <p className="text-[11.5px] text-[#64748B]">
            Failover order: Gemini → Groq → OpenRouter · stored only in your browser
            {hasCoolingKey ? ' · cooldown active' : ''}
          </p>
        </div>
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] font-mono text-[11px] font-semibold text-[#1D4ED8] tabular-nums">
          {activeCount} active / {apiKeys.length} total
        </span>
      </div>

      {/* Add Key Form */}
      <div className="p-3.5 border-b border-[#E2E8F0]">
        <form
          onSubmit={handleAdd}
          className={`p-3.5 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] grid grid-cols-1 ${
            compact ? 'sm:grid-cols-12' : 'sm:grid-cols-12'
          } gap-2.5 items-end transition-colors focus-within:border-[#2563EB] focus-within:bg-[#EFF6FF]/35`}
        >
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-[#475569] mb-1">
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
              popoverWidthClass="min-w-[150px]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-[#475569] mb-1">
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
            <label className="block text-[11px] font-semibold text-[#475569] mb-1">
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
            <label className="block text-[11px] font-semibold text-[#475569] mb-1">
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
              className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 text-[12.5px] font-semibold text-white bg-[#2563EB] rounded-lg shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-[#1D4ED8] active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Key
            </button>
          </div>

          {formError && (
            <div className="sm:col-span-12 text-[11.5px] font-medium text-[#BE123C]">{formError}</div>
          )}
        </form>
      </div>

      {/* Live Key Table */}
      <div className="overflow-x-auto max-h-80 overflow-y-auto">
        <table className="w-full text-left border-collapse text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-[#F8FAFC]/95 backdrop-blur-md">
            <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-[0.05em] text-[#64748B]">
              <th className="py-2.5 px-4 font-semibold">Key Label</th>
              <th className="py-2.5 px-4 font-semibold w-28">Provider</th>
              <th className="py-2.5 px-4 font-semibold">Model</th>
              <th className="py-2.5 px-4 font-semibold w-40">Status</th>
              <th className="py-2.5 px-4 font-semibold text-right w-20">Today</th>
              <th className="py-2.5 px-4 font-semibold text-right w-44">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] font-mono text-[12px]">
            {sortedKeys.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-9 px-4 text-center font-sans text-[12.5px] text-[#64748B]">
                  No keys added yet. Add Gemini, Groq, or OpenRouter keys above for Gmail Sync and the Tailor Note drawer.
                </td>
              </tr>
            ) : (
              sortedKeys.map((k) => {
                const needsReset = k.status === 'cooldown' || k.status === 'invalid';
                return (
                  <tr key={k.id} className="hover:bg-[#F8FAFC] transition-colors">
                    <td className="py-2.5 px-4 text-[#0F172A] font-semibold whitespace-nowrap">
                      {formatMaskedKeyLabel(k)}
                    </td>
                    <td className="py-2.5 px-4 font-sans font-medium text-[#475569] whitespace-nowrap">
                      {PROVIDER_META[k.provider].label}
                    </td>
                    <td className="py-2.5 px-4 text-[#64748B] max-w-[210px] truncate">
                      {k.model || PROVIDER_META[k.provider].defaultModel}
                    </td>
                    <td className="py-2 px-4 whitespace-nowrap font-sans">
                      {renderStatusPill(k)}
                      {k.lastError && k.status === 'active' && (
                        <span
                          className="ml-2 text-[10.5px] font-mono text-[#94A3B8]"
                          title={k.lastError}
                        >
                          {k.lastError}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right text-[#0F172A] font-semibold tabular-nums">
                      {k.requestsToday}
                    </td>
                    <td className="py-1.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 font-sans">
                        <button
                          type="button"
                          onClick={() => onToggleKey(k.id)}
                          className={`h-7 px-2.5 text-[11.5px] font-medium border rounded-md active:scale-[0.98] transition-all cursor-pointer ${
                            k.enabled
                              ? 'text-[#334155] bg-white border-[#CBD5E1] hover:bg-[#F1F5F9]'
                              : 'text-[#64748B] bg-[#F8FAFC] border-[#E2E8F0] hover:text-[#0F172A]'
                          }`}
                        >
                          {k.enabled ? 'Disable' : 'Enable'}
                        </button>
                        {needsReset && (
                          <button
                            type="button"
                            onClick={() => onResetKey(k.id)}
                            title="Clear cooldown / invalid status"
                            className="h-7 inline-flex items-center gap-1 px-2 text-[11.5px] font-semibold text-[#B45309] border border-[#FCD34D] bg-[#FFFBEB] rounded-md hover:bg-[#FEF3C7] active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <RotateCcw className="w-2.5 h-2.5" />
                            Reset
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteKey(k.id)}
                          aria-label={`Delete ${k.label}`}
                          className="p-1.5 rounded-md text-[#94A3B8] hover:text-[#E11D48] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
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
