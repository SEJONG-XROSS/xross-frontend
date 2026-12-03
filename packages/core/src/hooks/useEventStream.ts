import { getEvents } from '../api/monitoring.api';
import type { EventResponse } from '../types/monitoring-api';
import type { UseStoreStreamOptions } from './useAlertStream';
import { useLiveStream } from './useLiveStream';

/** 매장 이벤트 실시간 목록 — SSE가 4xx로 거절되면 10초 주기 조회로 대체 */
export function useEventStream(options: UseStoreStreamOptions) {
  const { items, status, connected } = useLiveStream<EventResponse>({
    streamPath: '/events/stream',
    fetchList: getEvents,
    fallbackPollInterval: 10_000,
    ...options,
  });
  return { events: items, status, connected };
}
