import { createStreamError, type StreamAdapter, type StreamError } from "@xross/core";

/**
 * 웹 SSE 어댑터 — fetch + ReadableStream
 *
 * 브라우저 EventSource는 Authorization 헤더를 붙일 수 없어 fetch로 직접 스트림을 읽는다.
 * 연결·수신만 하고 재연결은 공용 훅(useLiveStream)에 맡긴다.
 */
export const fetchStreamAdapter: StreamAdapter = {
  open({ url, headers, onOpen, onMessage, onActivity, onError }) {
    const controller = new AbortController();
    let closedByClient = false;
    let failed = false;

    // 한 연결에서 실패는 한 번만 알린다. 클라이언트가 스스로 닫은 경우(cleanup)는 알리지 않는다.
    const fail = (error: StreamError) => {
      if (closedByClient || failed) return;
      failed = true;
      onError(error);
    };

    const run = async () => {
      const response = await fetch(url, {
        headers: { ...headers, Accept: "text/event-stream" },
        signal: controller.signal,
      });

      if (closedByClient) return;
      if (!response.ok) {
        fail(createStreamError(`SSE 연결 실패: ${response.status}`, response.status));
        return;
      }
      if (!response.body) {
        fail(createStreamError("SSE 응답 본문이 없습니다."));
        return;
      }

      onOpen?.();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let dataLines: string[] = [];

      // SSE 규격상 빈 줄이 이벤트 경계이고 data:가 여러 줄이면 \n으로 이어붙인다.
      // 이 서비스의 data는 항상 JSON이라, 완전한 JSON이 만들어지는 즉시 내보내
      // 경계 빈 줄을 생략하는 비규격 서버에서도 데이터가 누적된 채 묻히지 않게 한다.
      const tryDispatch = (atBoundary: boolean) => {
        if (dataLines.length === 0) return;
        const raw = dataLines.join("\n");
        try {
          JSON.parse(raw);
        } catch {
          // 경계(빈 줄)에서도 파싱 불가면 폐기, 아니면 다음 줄과 이어붙여 재시도
          if (atBoundary) dataLines = [];
          return;
        }
        dataLines = [];
        onMessage({ data: raw });
      };

      while (!closedByClient) {
        const { done, value } = await reader.read();
        if (done) break;
        onActivity?.();

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
          if (line === "") {
            tryDispatch(true);
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).replace(/^ /, ""));
            tryDispatch(false);
          }
          // event:/id:/retry:/주석(:) 필드는 사용하지 않으므로 무시
        }
      }

      // 서버·프록시가 스트림을 정상 종료한 경우(done)도 예외가 아니므로 직접 알려 재연결시킨다
      fail(createStreamError("SSE 스트림이 종료되었습니다."));
    };

    run().catch((err: unknown) => {
      if ((err as Error).name === "AbortError") return;
      fail(createStreamError((err as Error).message || "SSE 연결 오류"));
    });

    return () => {
      closedByClient = true;
      controller.abort();
    };
  },
};
