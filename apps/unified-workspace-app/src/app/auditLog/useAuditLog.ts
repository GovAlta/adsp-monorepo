import { useCallback, useEffect, useRef, useState } from 'react';
import { createAuditMerge } from './merge';
import type { AuditQuery, AuditRow, AuditSource, AuditTenant } from './types';

export interface AuditLogOptions {
  tenants: AuditTenant[];
  source: AuditSource;
  query: AuditQuery | null;
  pageSize: number;
}

export interface AuditLogState {
  rows: AuditRow[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  failedTenantIds: string[];
  loadMore: () => void;
  reload: () => void;
}

type Merge = ReturnType<typeof createAuditMerge>;

export function useAuditLog({ tenants, source, query, pageSize }: AuditLogOptions): AuditLogState {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(query !== null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [failedTenantIds, setFailedTenantIds] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const current = useRef<Merge | null>(null);
  const latest = useRef({ tenants, query });
  latest.current = { tenants, query };
  const tenantKey = tenants.map((t) => t.id).join(',');
  const queryKey = JSON.stringify(query);

  useEffect(() => {
    const { tenants: selected, query: selectedQuery } = latest.current;
    setRows([]);
    setHasMore(false);
    setFailedTenantIds([]);
    if (selectedQuery === null) {
      current.current = null;
      setLoading(false);
      return;
    }
    // Cancelling a replaced load stops its requests, so switching filters quickly doesn't pile reads on audit-service.
    const controller = new AbortController();
    const merge = createAuditMerge(selected, source, selectedQuery, { signal: controller.signal });
    current.current = merge;
    setLoading(true);
    merge.take(pageSize).then((batch) => {
      if (current.current !== merge) return;
      setRows(batch.rows);
      setHasMore(batch.hasMore);
      setFailedTenantIds(batch.failedTenantIds);
      setLoading(false);
    });
    return () => controller.abort();
  }, [tenantKey, queryKey, source, pageSize, version]);

  const loadMore = useCallback(() => {
    const merge = current.current;
    if (!merge) return;
    setLoadingMore(true);
    merge.take(pageSize).then((batch) => {
      if (current.current !== merge) return;
      setRows((shown) => [...shown, ...batch.rows]);
      setHasMore(batch.hasMore);
      setFailedTenantIds(batch.failedTenantIds);
      setLoadingMore(false);
    });
  }, [pageSize]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  return { rows, loading, loadingMore, hasMore, failedTenantIds, loadMore, reload };
}
