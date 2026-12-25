import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface SlideDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-lg',
  children,
  footer,
}: SlideDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${widthClass} h-full bg-panel border-s border-line shadow-2xl flex flex-col animate-drawer`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-line bg-panel/95 backdrop-blur-xs shrink-0">
          <div className="min-w-0">
            {subtitle ? <p className="text-xs font-mono text-muted truncate">{subtitle}</p> : null}
            <h2 className="font-display text-base sm:text-lg font-bold text-ink mt-0.5 truncate">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -me-2 rounded-lg text-muted hover:text-ink hover:bg-subtle transition-colors cursor-pointer shrink-0"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">{children}</div>

        {footer ? (
          <div className="px-6 py-4 border-t border-line bg-subtle/40 shrink-0">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/45 backdrop-blur-xs"
      onClick={onCancel}
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-md rounded-xl border border-line bg-panel p-6 shadow-2xl space-y-4 animate-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1.5">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          <p className="text-sm text-muted leading-relaxed">{description}</p>
        </div>
        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-line text-ink hover:bg-subtle transition-colors cursor-pointer disabled:opacity-60"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`px-4 py-2 text-xs font-medium rounded-lg text-white transition-colors cursor-pointer disabled:opacity-60 ${
              tone === 'danger' ? 'bg-coral-crit hover:opacity-90' : 'bg-accent hover:bg-accent-hover'
            }`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ icon, title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-dashed border-line bg-panel/80 px-6 py-12 text-center space-y-3.5">
      <div
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            'radial-gradient(color-mix(in srgb, var(--brand-teal) 14%, transparent) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
          maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 80%)',
        }}
        aria-hidden="true"
      />
      <div className="relative mx-auto h-12 w-12 rounded-xl bg-accent-soft/80 border border-accent/20 flex items-center justify-center text-accent shadow-xs">
        {icon}
      </div>
      <div className="relative space-y-1 max-w-sm mx-auto">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <p className="text-xs text-muted leading-relaxed">{description}</p>
      </div>
      {actionLabel && onAction ? (
        <div className="relative pt-1">
          <button
            type="button"
            onClick={onAction}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-accent hover:bg-accent-hover text-white shadow-xs transition-colors cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export interface SegmentItem {
  key: string;
  label: string;
  value: number;
  colorClass: string;
  dotColor: string;
}

interface SegmentedBreakdownProps {
  title: string;
  segments: SegmentItem[];
  onSelectSegment?: (key: string) => void;
  activeKey?: string | null;
}

export function SegmentedBreakdown({
  title,
  segments,
  onSelectSegment,
  activeKey,
}: SegmentedBreakdownProps) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-ink">{title}</span>
        <span className="font-mono tabular-nums text-muted">{total} total</span>
      </div>
      <div className="h-2.5 w-full rounded-full bg-subtle overflow-hidden flex">
        {total === 0 ? (
          <div className="h-full w-full bg-subtle" />
        ) : (
          segments
            .filter((s) => s.value > 0)
            .map((s) => (
              <button
                key={s.key}
                type="button"
                title={`${s.label}: ${s.value} (${Math.round((s.value / total) * 100)}%)`}
                onClick={() => onSelectSegment?.(s.key)}
                style={{ width: `${(s.value / total) * 100}%` }}
                className={`h-full transition-opacity ${s.colorClass} ${
                  onSelectSegment ? 'cursor-pointer hover:opacity-85' : 'cursor-default'
                }`}
                aria-label={`${s.label}: ${s.value}`}
              />
            ))
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        {segments.map((s) => {
          const isSelected = activeKey === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => onSelectSegment?.(s.key)}
              disabled={!onSelectSegment}
              className={`inline-flex items-center gap-1.5 transition-colors ${
                onSelectSegment ? 'cursor-pointer hover:text-ink' : 'cursor-default'
              } ${isSelected ? 'text-ink font-semibold' : ''}`}
            >
              <span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: s.dotColor }} />
              <span>{s.label}</span>
              <span className="font-mono tabular-nums text-ink">{s.value}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface BarChartItem {
  label: string;
  value: number;
  color: string;
}

interface DistributionBarsProps {
  title: string;
  items: BarChartItem[];
  onSelect?: (label: string) => void;
}

export function DistributionBars({ title, items, onSelect }: DistributionBarsProps) {
  const max = Math.max(1, ...items.map((i) => i.value));

  return (
    <div className="space-y-3">
      <h3 className="text-xs font-semibold text-ink">{title}</h3>
      <div className="space-y-2">
        {items.map((item) => {
          const pct = Math.round((item.value / max) * 100);
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onSelect?.(item.label)}
              disabled={!onSelect}
              className={`w-full text-start space-y-1 group ${onSelect ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted group-hover:text-ink transition-colors capitalize">{item.label}</span>
                <span className="font-mono tabular-nums font-medium text-ink">{item.value}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-subtle overflow-hidden">
                <div
                  className="h-full rounded-full transition-transform origin-left duration-300"
                  style={{
                    width: `${item.value === 0 ? 0 : Math.max(4, pct)}%`,
                    backgroundColor: item.color,
                  }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SkeletonRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="divide-y divide-line" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-4 py-3.5 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-0">
            <div className="h-3 w-1/4 rounded bg-subtle animate-pulse" />
            <div className="h-3.5 w-2/3 rounded bg-subtle animate-pulse" />
          </div>
          <div className="h-6 w-20 rounded bg-subtle animate-pulse shrink-0" />
        </div>
      ))}
    </div>
  );
}

interface RadialGaugeRingProps {
  label: string;
  value: number;
  total: number;
  strokeColor?: string;
  sublabel?: string;
}

export function RadialGaugeRing({
  label,
  value,
  total,
  strokeColor = '#1D6E68',
  sublabel,
}: RadialGaugeRingProps) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  const radius = 29;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  return (
    <div className="flex items-center gap-3.5 min-w-0">
      <div className="relative h-[70px] w-[70px] shrink-0">
        <svg viewBox="0 0 72 72" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="none"
            stroke="var(--surface-subtle)"
            strokeWidth="6"
          />
          <circle
            cx="36"
            cy="36"
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="transition-all duration-500 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="font-display text-sm font-bold tabular-nums text-ink">{pct}%</span>
        </div>
      </div>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-ink truncate">{label}</div>
        <div className="text-[11px] font-mono tabular-nums text-muted mt-0.5">
          {value} / {total}
        </div>
        {sublabel ? <div className="text-[11px] text-muted truncate mt-0.5">{sublabel}</div> : null}
      </div>
    </div>
  );
}

export interface PipelineStage {
  id: string;
  label: string;
  count: number;
  accentColor: string;
  onClick?: () => void;
}

export function WorkflowPipelineBar({
  title,
  subtitle,
  stages,
}: {
  title: string;
  subtitle?: string;
  stages: PipelineStage[];
}) {
  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">{title}</h2>
          {subtitle ? <p className="text-xs text-muted mt-0.5">{subtitle}</p> : null}
        </div>
        <span className="text-[11px] font-mono text-muted">Live workflow state</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
        {stages.map((stage, idx) => {
          const active = stage.count > 0;
          return (
            <button
              key={stage.id}
              type="button"
              onClick={stage.onClick}
              disabled={!stage.onClick}
              className={`group relative rounded-xl border p-2.5 text-start transition-all duration-150 ${
                active
                  ? 'border-line bg-panel shadow-xs hover:border-accent/55 hover:-translate-y-0.5 active:translate-y-0'
                  : 'border-line/70 bg-subtle/35 hover:bg-panel hover:border-line active:translate-y-0'
              } ${stage.onClick ? 'cursor-pointer' : 'cursor-default'}`}
            >
              <span
                className="block h-[2.5px] w-7 rounded-full mb-2 transition-all group-hover:w-10"
                style={{ backgroundColor: active ? stage.accentColor : 'var(--border-line)' }}
                aria-hidden="true"
              />
              <div className="flex items-baseline justify-between gap-1">
                <span className="text-[10px] font-mono text-muted">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <span
                  className={`font-display text-lg font-bold tabular-nums leading-none ${
                    active ? 'text-ink' : 'text-muted/80'
                  }`}
                >
                  {stage.count}
                </span>
              </div>
              <div className="text-[11px] font-medium text-ink/90 mt-1.5 truncate">{stage.label}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface ActivityDensityBarsProps {
  title: string;
  subtitle?: string;
  timestamps: string[];
  accentColor?: string;
  days?: number;
}

export function ActivityDensityBars({
  title,
  subtitle,
  timestamps,
  accentColor = '#1D6E68',
  days = 7,
}: ActivityDensityBarsProps) {
  const now = new Date();
  const buckets = Array.from({ length: days }).map((_, idx) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (days - 1 - idx));
    const key = d.toISOString().slice(0, 10);
    const shortLabel = d.toLocaleDateString(undefined, { weekday: 'short' });
    return { key, shortLabel, count: 0 };
  });

  const indexMap = new Map(buckets.map((b, i) => [b.key, i]));
  for (const ts of timestamps) {
    if (!ts) continue;
    const dayKey = new Date(ts).toISOString().slice(0, 10);
    const idx = indexMap.get(dayKey);
    if (idx !== undefined) buckets[idx].count += 1;
  }

  const max = Math.max(1, ...buckets.map((b) => b.count));
  const totalInWindow = buckets.reduce((s, b) => s + b.count, 0);

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-ink">{title}</h3>
          {subtitle ? <p className="text-[11px] text-muted mt-0.5">{subtitle}</p> : null}
        </div>
        <span className="text-[11px] font-mono tabular-nums text-muted">
          {totalInWindow} in {days}d
        </span>
      </div>

      <div className="grid gap-1.5 items-end h-[88px] pt-2" style={{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }}>
        {buckets.map((b) => {
          const pct = b.count === 0 ? 6 : Math.max(14, Math.round((b.count / max) * 100));
          return (
            <div key={b.key} className="flex flex-col items-center gap-1.5 h-full justify-end group" title={`${b.key}: ${b.count} event(s)`}>
              <span className="text-[10px] font-mono tabular-nums text-muted opacity-0 group-hover:opacity-100 transition-opacity leading-none">
                {b.count}
              </span>
              <div className="w-full flex-1 flex items-end">
                <div
                  className="w-full rounded-t-md transition-all duration-300"
                  style={{
                    height: `${pct}%`,
                    backgroundColor: b.count > 0 ? accentColor : 'var(--surface-subtle)',
                  }}
                />
              </div>
              <span className="text-[10px] text-muted leading-none truncate">{b.shortLabel}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface ShortcutItem {
  keys: string[];
  label: string;
}

export function ShortcutLegendModal({
  open,
  onClose,
  items,
}: {
  open: boolean;
  onClose: () => void;
  items: ShortcutItem[];
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-line bg-panel shadow-2xl overflow-hidden animate-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between">
          <div>
            <h3 className="font-display text-base font-bold text-ink">Keyboard shortcuts</h3>
            <p className="text-xs text-muted mt-0.5">Navigate KHOJ rapidly without leaving the keyboard.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle cursor-pointer"
            aria-label="Close shortcuts"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="divide-y divide-line px-5 py-2">
          {items.map((item) => (
            <div key={item.label} className="py-2.5 flex items-center justify-between gap-4 text-xs">
              <span className="text-ink font-medium">{item.label}</span>
              <span className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="px-2 py-0.5 rounded border border-line bg-canvas font-mono text-[11px] font-semibold text-ink shadow-2xs"
                  >
                    {k}
                  </kbd>
                ))}
              </span>
            </div>
          ))}
        </div>
        <div className="px-5 py-3 border-t border-line bg-subtle/40 text-[11px] text-muted text-end">
          Press <kbd className="font-mono text-ink">Esc</kbd> to dismiss
        </div>
      </div>
    </div>
  );
}
