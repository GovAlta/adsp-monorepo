import { useCallback, useState } from 'react';

export type Applied<F> = F & { rangeEnd: number };

// Each read goes to every tenant, so filters are edited as a draft and read only when applied. Applying, or refreshing,
// moves a preset range's end to now.
export function useAppliedFilters<F extends object>(initial: F) {
  const [draft, setDraft] = useState(initial);
  const [applied, setApplied] = useState<Applied<F>>(() => ({ ...initial, rangeEnd: Date.now() }));

  const edit = useCallback(
    <K extends keyof F>(key: K, value: F[K]) => setDraft((current) => ({ ...current, [key]: value })),
    [],
  );
  const apply = useCallback(
    (resolved: Partial<F> = {}) => setApplied({ ...draft, ...resolved, rangeEnd: Date.now() }),
    [draft],
  );
  const refresh = useCallback(() => setApplied((current) => ({ ...current, rangeEnd: Date.now() })), []);

  return { draft, applied, edit, apply, refresh };
}
