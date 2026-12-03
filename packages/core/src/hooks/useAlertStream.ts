import { getAlerts } from '../api/monitoring.api';
import type { AlertResponse } from '../types/monitoring-api';
import { useLiveStream } from './useLiveStream';

export interface UseStoreStreamOptions {
  storeId: number | null;
  accessToken: string | null;
  date: string;
  enabled?: boolean;
}

/** 매장 알림 실시간 목록 — SSE가 4xx로 거절되면 5초 주기 조회로 대체 */
export function useAlertStream(options: UseStoreStreamOptions) {
  const { items, status, connected } = useLiveStream<AlertResponse>({
    streamPath: '/alerts/stream',
    fetchList: getAlerts,
    fallbackPollInterval: 5_000,
    ...options,
  });
  return { alerts: items, status, connected };
}
