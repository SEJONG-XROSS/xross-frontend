import { createApiClient, setApiClient, setStreamAdapter, getBaseURL } from '@xross/core';
import { useAuthStore } from '@/features/auth/store/auth.store';
import { fetchStreamAdapter } from '@/shared/lib/stream';

// module-level 초기화 — 이 파일이 import될 때 한 번 실행
const client = createApiClient(import.meta.env.VITE_API_BASE_URL as string, {
  getAccessToken: () => useAuthStore.getState().accessToken,
  onUnauthorized: () => {
    useAuthStore.getState().clearAuth();
    window.location.replace('/auth/login');
  },
});

setApiClient(client);
// 실시간 스트림(@xross/core useAlertStream·useEventStream)의 전송 계층
setStreamAdapter(fetchStreamAdapter);

export { getBaseURL };
