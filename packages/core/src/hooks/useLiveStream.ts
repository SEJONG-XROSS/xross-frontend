import { useState, useEffect } from 'react';
import { getBaseURL, getStreamAdapter, type StreamError } from '../api/client';
import { isToday, dayBounds } from '../utils/date';
import type { StreamStatus } from '../utils/streamStatus';

/** 재연결 대기 — 1초부터 2배씩, 최대 30초 */
const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 30_000;
/**
 * 무응답 감지 — 이 시간 동안 아무것도 오지 않으면 끊긴 연결로 보고 다시 연결한다.
 * 백엔드가 heartbeat를 보내지 않아 조용한 시간에도 주기적으로 재연결되지만,
 * prevId로 이어받으므로 유실이 없고 연결 표시도 바뀌지 않는다.
 * 프록시의 유휴 끊김(흔히 60초)보다 먼저 다시 연결하도록 45초로 둔다.
 */
const IDLE_TIMEOUT_MS = 45_000;
/** SSE가 4xx로 거절돼 폴링으로 바꾼 뒤 SSE를 다시 시도하는 간격 */
const FALLBACK_RETRY_MS = 60_000;

type DayRange = { startDate: string; endDate: string };

export interface LiveStreamOptions<T extends { id: number }> {
  /** SSE 경로 (예: '/alerts/stream') */
  streamPath: string;
  /** 날짜 범위 REST 조회 — 참조가 고정된 모듈 수준 함수를 넘긴다 (effect 의존성) */
  fetchList: (storeId: number, range: DayRange) => Promise<T[]>;
  /** SSE가 4xx로 거절될 때 REST 주기 조회 간격 */
  fallbackPollInterval: number;
  storeId: number | null;
  accessToken: string | null;
  date: string;
  enabled?: boolean;
}

/** id 기준 병합 — 같은 id는 최신 값으로 교체, 새 id는 최신순으로 앞에 추가 */
function mergeById<T extends { id: number }>(prev: T[], incoming: T[]): T[] {
  if (incoming.length === 0) return prev;
  const latest = new Map(incoming.map((item) => [item.id, item]));
  const next = prev.map((item) => latest.get(item.id) ?? item);
  const known = new Set(prev.map((item) => item.id));
  const added = [...latest.values()]
    .filter((item) => !known.has(item.id))
    .sort((a, b) => b.id - a.id);
  return added.length === 0 && next.every((item, i) => item === prev[i])
    ? prev
    : [...added, ...next];
}

/**
 * 매장의 하루치 목록을 실시간으로 유지하는 공용 훅 (알림·이벤트 공통)
 *
 * - 지난 날짜: 1회 조회 (snapshot)
 * - 오늘: REST 초기 조회 → SSE 구독. 전송 계층은 플랫폼이 주입한 StreamAdapter가 맡는다
 * - 끊김·정상 종료: 지수 백오프로 재연결, 매번 최신 prevId로 누락분을 이어받는다
 * - 무응답: IDLE_TIMEOUT_MS 동안 아무것도 오지 않으면 다시 연결
 * - 4xx 거절: REST 주기 조회로 대체하고 FALLBACK_RETRY_MS마다 SSE 재시도
 */
export function useLiveStream<T extends { id: number }>({
  streamPath,
  fetchList,
  fallbackPollInterval,
  storeId,
  accessToken,
  date,
  enabled = true,
}: LiveStreamOptions<T>) {
  const canStream = enabled && storeId != null && Number.isInteger(storeId) && !!accessToken;
  // 구독 대상이 바뀌면 목록·상태를 렌더 중에 초기화한다 (effect 안 동기 setState 대신)
  const sessionKey = canStream ? `${streamPath}|${storeId}|${date}|${accessToken}` : null;

  const [items, setItems] = useState<T[]>([]);
  const [status, setStatus] = useState<StreamStatus>(canStream ? 'connecting' : 'idle');
  const [prevSessionKey, setPrevSessionKey] = useState(sessionKey);
  if (prevSessionKey !== sessionKey) {
    setPrevSessionKey(sessionKey);
    setItems([]);
    setStatus(canStream ? 'connecting' : 'idle');
  }

  useEffect(() => {
    if (!enabled || storeId == null || !Number.isInteger(storeId) || !accessToken) return;

    const sid = storeId;
    const range = dayBounds(date);
    const load = () => fetchList(sid, range);

    let active = true;
    let lastId: number | null = null;
    let generation = 0; // 연결마다 증가 — 교체된 연결의 늦은 콜백을 무시하는 데 쓴다
    let closeStream: (() => void) | null = null;
    let retryDelay = RETRY_BASE_MS;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let fallbackRetryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;

    const trackLastId = (list: T[]) => {
      for (const item of list) lastId = lastId == null ? item.id : Math.max(lastId, item.id);
    };
    const replaceAll = (list: T[]) => {
      trackLastId(list);
      setItems(list);
    };
    const merge = (list: T[]) => {
      trackLastId(list);
      setItems((prev) => mergeById(prev, list));
    };

    // 지난 날짜: 데이터가 바뀌지 않으므로 1회 조회로 끝
    if (!isToday(date)) {
      load()
        .then((list) => { if (active) { setItems(list); setStatus('snapshot'); } })
        .catch(() => { if (active) setStatus('error'); });
      return () => { active = false; };
    }

    const stopStream = () => {
      generation++;
      clearTimeout(idleTimer);
      closeStream?.();
      closeStream = null;
    };

    const stopPolling = () => {
      clearInterval(pollTimer);
      clearTimeout(fallbackRetryTimer);
    };

    const scheduleReconnect = () => {
      stopStream();
      stopPolling();
      setStatus('connecting');
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
    };

    /** SSE가 4xx로 거절됨 — REST 주기 조회로 대체하고, 일정 시간 뒤 SSE를 다시 시도한다 */
    const startFallback = () => {
      stopStream();
      stopPolling();
      setStatus('polling');
      const poll = () => load().then((list) => { if (active) replaceAll(list); }).catch(() => {});
      poll();
      pollTimer = setInterval(poll, fallbackPollInterval);
      fallbackRetryTimer = setTimeout(connect, FALLBACK_RETRY_MS);
    };

    function connect() {
      if (!active) return;
      stopStream();
      const gen = generation;
      const isCurrent = () => active && gen === generation;
      let opened = false;

      // 열린 뒤 조용해지면 즉시 다시 연결(표시는 그대로), 열리지도 않으면 실패로 보고 대기 후 재시도
      const watchIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          if (!isCurrent()) return;
          if (opened) connect();
          else scheduleReconnect();
        }, IDLE_TIMEOUT_MS);
      };

      // URL은 매 연결마다 새로 구성 — 최신 prevId로 끊긴 사이의 누락분을 이어받는다
      const openedWithPrevId = lastId != null;
      const qs = new URLSearchParams({ storeId: String(sid) });
      if (lastId != null) qs.set('prevId', String(lastId));

      watchIdle();
      closeStream = getStreamAdapter().open({
        url: `${getBaseURL()}${streamPath}?${qs}`,
        headers: { Authorization: `Bearer ${accessToken}` },
        onOpen: () => {
          if (!isCurrent()) return;
          opened = true;
          retryDelay = RETRY_BASE_MS;
          stopPolling();
          setStatus('live');
          watchIdle();
          // prevId 없이 구독한 연결: 초기 REST와 구독 시작 사이에 생성된
          // 항목은 양쪽 어디에도 없으므로 한 번 재조회해 공백을 메운다.
          if (!openedWithPrevId) {
            load().then((list) => { if (active) merge(list); }).catch(() => {});
          }
        },
        onActivity: () => {
          if (isCurrent()) watchIdle();
        },
        onMessage: ({ data }) => {
          if (!isCurrent()) return;
          watchIdle();
          try {
            merge([JSON.parse(data) as T]);
          } catch { /* 파싱 실패 무시 */ }
        },
        onError: (error: StreamError) => {
          if (!isCurrent()) return;
          if (error.status != null && error.status >= 400 && error.status < 500) startFallback();
          else scheduleReconnect();
        },
      });
    }

    load()
      .then((list) => { if (active) replaceAll(list); })
      .catch(() => { /* 초기 조회가 실패해도 SSE 연결은 시도 */ })
      .finally(connect);

    return () => {
      active = false;
      stopStream();
      stopPolling();
      clearTimeout(retryTimer);
    };
  }, [streamPath, fetchList, fallbackPollInterval, storeId, accessToken, date, enabled]);

  return { items, status, connected: status === 'live' || status === 'snapshot' };
}
