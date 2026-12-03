/**
 * 실시간 목록 스트림의 상태
 * - idle: 비활성(로그아웃·화면 비활성)
 * - connecting: 초기 조회 중이거나 재연결 대기
 * - live: SSE 수신 중
 * - polling: SSE가 4xx로 거절돼 REST 주기 조회로 대체 중 (주기적으로 SSE 재시도)
 * - snapshot: 지난 날짜 — 데이터가 바뀌지 않아 1회 조회로 끝
 * - error: 지난 날짜 조회 실패
 */
export type StreamStatus = 'idle' | 'connecting' | 'live' | 'polling' | 'snapshot' | 'error';

const SEVERITY: Record<StreamStatus, number> = {
  error: 0,
  idle: 1,
  connecting: 2,
  polling: 3,
  live: 4,
  snapshot: 4,
};

/** 여러 스트림의 상태를 하나로 — 가장 나쁜 상태를 대표로 삼아, 하나라도 끊기면 표시에도 드러나게 한다 */
export function combineStreamStatus(first: StreamStatus, ...rest: StreamStatus[]): StreamStatus {
  return rest.reduce((worst, s) => (SEVERITY[s] < SEVERITY[worst] ? s : worst), first);
}

/** 데이터가 최신으로 유지되는 상태인지 (연결 표시등 초록색 기준) */
export function isStreamHealthy(status: StreamStatus): boolean {
  return status === 'live' || status === 'snapshot';
}

export const STREAM_STATUS_LABEL: Record<StreamStatus, string> = {
  idle: '연결 안 됨',
  connecting: '연결 중...',
  live: '실시간 연결됨',
  polling: '실시간 연결 불가 — 주기적으로 조회 중',
  snapshot: '지난 날짜 조회 완료',
  error: '조회 실패',
};
