import { confirmField, setField, undo, useApp, usePack } from '../app/store';
import { columnsFor, kindOf } from '../domain/shared';
import type { BriefField } from '../core/types';
import { Button, StatusBadge } from './primitives';

export function BriefPanel() {
  const brief = useApp((s) => s.brief.present);
  const canUndo = useApp((s) => s.brief.past.length > 0);
  const profile = useApp((s) => s.profile);
  const pack = usePack();
  const fields = brief.order.map((id) => brief.fields[id]);
  const defs = fields.filter((f) => f.kind !== 'role');
  const roles = fields.filter((f) => f.kind === 'role');
  const counts = { open: 0, assumed: 0, confirmed: 0 };
  fields.forEach((f) => counts[f.status]++);

  return (
    <div className="p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Brief</h2>
        <Button size="sm" variant="ghost" disabled={!canUndo} onClick={() => void undo()} title="Undo the last change to the Brief">↶ Undo</Button>
      </div>
      <p className="mt-1 text-xs text-muted">
        The only thing you edit. Every chart is built from it. {counts.confirmed} confirmed · {counts.assumed} assumed · {counts.open} open
      </p>

      {defs.length > 0 && (
        <>
          <h3 className="mt-4 mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Definitions</h3>
          <div className="space-y-2">{defs.map((f) => <FieldRow key={f.id} field={f} />)}</div>
        </>
      )}

      <h3 className="mt-5 mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted">Columns</h3>
      <div className="space-y-2">
        {roles.map((f) => {
          const kind = pack.roles.find((r) => r.id === f.id)?.kind ?? 'any';
          const cols = profile ? columnsFor(kind, profile.columns) : [];
          const options = cols.map((c) => ({ id: c.name, label: c.name, detail: kindOf(c.type) }));
          return <FieldRow key={f.id} field={{ ...f, options }} />;
        })}
      </div>
    </div>
  );
}

function FieldRow({ field: f }: { field: BriefField }) {
  return (
    <div className="rounded-md border border-line p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-medium text-ink">{f.label}</div>
        <StatusBadge status={f.status} />
      </div>
      <select
        aria-label={f.label}
        className="mt-1.5 w-full cursor-pointer rounded border border-line bg-panel px-1.5 py-1 text-xs"
        value={f.value ?? ''}
        onChange={(e) => void setField(f.id, e.target.value)}
      >
        {f.value == null && <option value="">Not set</option>}
        {f.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {f.note && <p className="mt-1.5 rounded bg-warn-soft px-1.5 py-1 text-[11px] text-warn">{f.note}</p>}
      {f.reason && f.status !== 'confirmed' && (
        <p className="mt-1.5 text-[11px] text-muted">
          {f.source === 'model' ? 'Model' : f.source === 'rule' ? 'Rule' : 'You'}: {f.reason}
        </p>
      )}
      {f.status === 'assumed' && (
        <button className="mt-1 cursor-pointer text-[11px] font-medium text-accent hover:underline" onClick={() => void confirmField(f.id)}>
          Confirm
        </button>
      )}
    </div>
  );
}
