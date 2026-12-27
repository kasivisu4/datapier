import { Tag } from './primitives';

/** On a pinned answer: the dashboard's filters narrow it now, whatever rows it was first asked about. */
export const FilteredBadge = ({ by }: { by: string[] }) => (by.length ? <p data-filtered-by className="mt-1.5 text-[11px]"><Tag tone="accent">Filtered: {by.join('; ')}</Tag></p> : null);
