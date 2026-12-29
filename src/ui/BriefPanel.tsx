import { useApp, usePack } from '../app/store';
import { isChecked } from '../app/products';
import { isAssumed } from '../core/brief';
import { run } from '../tools';
import { columnsFor, kindOf } from '../domain/shared';
import type { BriefField } from '../core/types';
import { usePersonal } from './Personal';
import { Button, StatusBadge } from './primitives';

export function BriefPanel() {
  const brief = useApp((s) => s.history.present.brief);
  const profile = useApp((s) => s.profile);
  const pack = usePack(), { here: personal } = usePersonal();
  const fields = brief.order.map((id) => brief.fields[id]);
  const defs = fields.filter((f) => f.kind !== 'role');
  const roles = fields.filter((f) => f.kind === 'role');
  const product = useApp((s) => s.product), open = fields.filter((f) => f.value === null).length, assumed = fields.filter((f) => isAssumed(f, isChecked(product, f.id))).length;

  return (
    <div className="p-4">
      <h2 className="text-[13px] font-semibold">Definitions</h2>
      <p className="mt-1 text-xs text-muted">
        What the numbers mean. Every chart is built from it. {fields.length - assumed - open} confirmed · {assumed} assumed · {open} open
      </p>

      {defs.length > 0 && (
        <>
          <div className="mt-4 space-y-2">{defs.map((f) => <FieldRow key={f.id} field={f} />)}</div>
        </>
      )}

      <h3 className="mb-2 mt-5 text-[12px] font-medium text-ink-2">Columns</h3>
      <div className="space-y-2">
        {roles.map((f) => {
          const kind = pack.roles.find((r) => r.id === f.id)?.kind ?? 'any';
          const cols = profile ? columnsFor(kind, profile.columns) : [];
          const options = [...cols].sort((a, b) => Number(personal.has(a.name)) - Number(personal.has(b.name))).map((c) => ({ id: c.name, label: personal.has(c.name) ? `${c.name} (PII)` : c.name, detail: kindOf(c.type) }));
          return <FieldRow key={f.id} field={{ ...f, options }} />;
        })}
      </div>
    </div>
  );
}

function FieldRow({ field: f }: { field: BriefField }) {
  // A published version is changed on your own screen, never confirmed.
  const published = useApp((s) => s.product?.kind === 'published'), checked = useApp((s) => isChecked(s.product, f.id));
  return (
    <div className="rounded-md border border-line p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-medium text-ink">{f.label}</div>
        <StatusBadge status={checked ? 'confirmed' : f.status} />
      </div>
      <select
        aria-label={f.label}
        className="mt-1.5 w-full cursor-pointer rounded border border-line bg-panel px-1.5 py-1 text-xs"
        value={f.value ?? ''}
        onChange={(e) => void run('brief.set', { field: f.id, value: e.target.value })}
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
      {f.status === 'assumed' && !published && (
        <button className="mt-1 cursor-pointer text-[11px] font-medium text-accent hover:underline" onClick={() => void run('brief.confirm', { field: f.id })}>
          Confirm
        </button>
      )}
    </div>
  );
}
