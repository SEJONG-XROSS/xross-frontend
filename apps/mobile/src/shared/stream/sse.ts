import EventSource, { type EventSourceEvent } from 'react-native-sse';
import { createStreamError, type StreamAdapter, type StreamError } from '@xross/core';

/**
 * 모바일 SSE 어댑터 — react-native-sse (Hermes의 fetch는 ReadableStream 미지원)
 *
 * 연결·수신만 하고 재연결은 공용 훅(useLiveStream)에 맡긴다.
 * - pollingInterval: 0 — 라이브러리의 자체 재연결을 끈다. 켜 두면 처음 URL(옛 prevId)로
 *   다시 붙어, prevId 없이 시작한 연결은 끊긴 사이의 데이터를 잃는다.
 * - 라이브러리는 서버의 정상 종료를 이벤트로 알리지 않는다. 이 경우는 공용 훅의
 *   무응답 감지가 잡아 최신 prevId로 다시 연결한다.
 */
export const sseAdapter: StreamAdapter = {
  open({ url, headers, onMessage, onError, onOpen }) {
    const es = new EventSource(url, { headers, pollingInterval: 0 });

    let closedByClient = false;
    let failed = false;

    // 라이브러리는 한 번의 실패에 error를 여러 번 보낼 수 있다(응답 수신 중·완료 시, xhr.onerror).
    // 상위에는 한 번만 알리고, 클라이언트가 스스로 닫은 경우(cleanup)는 알리지 않는다.
    const fail = (error: StreamError) => {
      if (closedByClient || failed) return;
      failed = true;
      onError(error);
    };

    es.addEventListener('open', () => onOpen?.());

    es.addEventListener('message', (event: EventSourceEvent<'message'>) => {
      if (event.data != null) {
        onMessage({ data: event.data });
      }
    });

    es.addEventListener('error', (event: EventSourceEvent<'error'>) => {
      // HTTP 응답을 받은 실패만 status를 넘긴다 (xhrStatus 0 = 네트워크 오류)
      if (event.type === 'error') {
        fail(createStreamError(event.message || 'SSE 연결 오류', event.xhrStatus > 0 ? event.xhrStatus : undefined));
      } else {
        fail(createStreamError(event.type === 'exception' ? event.message : 'SSE 연결 시간 초과'));
      }
    });

    // 라이브러리가 스스로 연결을 닫는 경우(timeout 옵션) 상위에 알려 재연결시킨다
    es.addEventListener('close', () => fail(createStreamError('SSE 연결이 종료되었습니다.')));

    return () => {
      closedByClient = true;
      es.close();
    };
  },
};
