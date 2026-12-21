import { useCallback, useEffect, useRef, useState } from 'react';
import { createAuditMerge, createCrossTenantReader } from './merge';
import type { AuditBatch } from './merge';
import type { AuditQuery, AuditRow, AuditTenant, CrossTenantSource, LogRow, LogSource } from './types';

export interface AuditLogOptions<R extends LogRow = AuditRow, Q = AuditQuery> {
  tenants: AuditTenant[];
  source: LogSource<R, Q> | CrossTenantSource<R, Q>;
  query: Q | null;
  pageSize: number;
}

export interface AuditLogState<R extends LogRow = AuditRow> {
  rows: R[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  failedTenantIds: string[];
  loadMore: () => void;
  reload: () => void;
}

type Merge<R extends LogRow> = { take(count: number): Promise<AuditBatch<R>> };

export function useAuditLog<R extends LogRow = AuditRow, Q = AuditQuery>({
  tenants,
  source,
  query,
  pageSize,
}: AuditLogOptions<R, Q>): AuditLogState<R> {
  const [rows, setRows] = useState<R[]>([]);
  const [loading, setLoading] = useState(query !== null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [failedTenantIds, setFailedTenantIds] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const current = useRef<Merge<R> | null>(null);
  const latest = useRef({ tenants, query });
  latest.current = { tenants, query };
  const tenantKey = tenants.map((t) => t.id).join(',');
  const queryKey = JSON.stringify(query);
  const loadKey = `${version}|${tenantKey}|${queryKey}`;
  const [startedKey, setStartedKey] = useState(loadKey);

  useEffect(() => {
    const { tenants: selected, query: selectedQuery } = latest.current;
    setStartedKey(loadKey);
    setRows([]);
    setHasMore(false);
    setFailedTenantIds([]);
    setLoadingMore(false);
    if (selectedQuery === null) {
      current.current = null;
      setLoading(false);
      return;
    }
    // Cancelling a replaced load stops its requests, so switching filters quickly doesn't pile reads on audit-service.
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const merge =
      'page' in source
        ? createCrossTenantReader(selected, source, selectedQuery, options)
        : createAuditMerge(selected, source, selectedQuery, options);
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
  }, [loadKey, source, pageSize]);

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

  // The load starts in an effect, a render after its query arrives; until then the previous result isn't current.
  const pending = query !== null && startedKey !== loadKey;
  return { rows, loading: loading || pending, loadingMore, hasMore, failedTenantIds, loadMore, reload };
}
