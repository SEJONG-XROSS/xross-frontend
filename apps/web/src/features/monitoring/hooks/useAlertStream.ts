import { useAlertStream as useCoreAlertStream } from "@xross/core";
import { useAuthStore } from "@/features/auth/store/auth.store";

/** 웹 알림 스트림 — 로그인 정보를 auth store에서 읽어 공용 훅에 넘긴다 */
export function useAlertStream(date: string) {
  const storeId = useAuthStore((s) => s.storeId);
  const accessToken = useAuthStore((s) => s.accessToken);
  return useCoreAlertStream({ storeId, accessToken, date });
}
