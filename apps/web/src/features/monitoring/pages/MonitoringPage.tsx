import { useEffect } from "react";
import MonitoringHeader from "@/features/monitoring/components/MonitoringHeader";
import CameraGrid from "@/features/monitoring/components/CameraGrid";
import AnalyticsPanel from "@/features/monitoring/components/AnalyticsPanel";
import EventLogPanel from "@/features/monitoring/components/EventLogPanel";
import EventLogModal from "@/features/monitoring/components/EventLogModal";
import { MOCK_CAMERAS } from "@/features/monitoring/data/monitoring.mock";
import {
  useMonitoringUiStore,
  type MonitoringMobileTab,
} from "@/features/monitoring/store/monitoringUi.store";
import { isToday } from "@/shared/lib/date";
import type { EventResponse } from "@/features/monitoring/api/monitoring.types";
import type { AnalyticsDataPoint } from "@/features/monitoring/types/monitoring.types";
import type { MonitoringContext } from "@/features/monitoring/layouts/MonitoringLayout";
import { cn } from "@xross/core";
import ShieldIcon from "@/assets/icons/shield.svg?react";
import LogsIcon from "@/assets/icons/logs.svg?react";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery";

const MOBILE_TABS: {
  key: MonitoringMobileTab;
  label: string;
  Icon: React.FC<React.SVGProps<SVGSVGElement>>;
}[] = [
  { key: "monitor", label: "관제", Icon: ShieldIcon },
  { key: "events", label: "탐지 로그", Icon: LogsIcon },
];

function buildStats(events: EventResponse[]) {
  const behaviorStats = [
    {
      label: "상품 집기",
      value: String(events.filter((e) => e.type === "PICK").length),
    },
    {
      label: "미결제 의심",
      value: String(events.filter((e) => e.type === "UNPAID_SUSPICIOUS").length),
      variant: "danger" as const,
    },
  ];
  const paymentStats = [
    {
      label: "총 입장",
      value: String(events.filter((e) => e.type === "ENTER").length),
    },
    {
      label: "결제 완료",
      value: String(events.filter((e) => e.type === "PAYMENT_MATCHED").length),
      variant: "success" as const,
    },
  ];
  return { behaviorStats, paymentStats };
}

function buildChartData(
  events: EventResponse[],
  date: string,
): AnalyticsDataPoint[] {
  const now = new Date();
  const currentDay = isToday(date);
  const maxHour = currentDay ? now.getHours() : 23;

  return Array.from({ length: maxHour + 1 }, (_, h) => {
    const base = new Date(`${date}T00:00:00`);
    const hour = new Date(base);
    hour.setHours(h);
    const nextHour = new Date(hour);
    nextHour.setHours(h + 1);

    const inRange = events.filter((e) => {
      const t = new Date(e.occurredAt).getTime();
      return t >= hour.getTime() && t < nextHour.getTime();
    });

    return {
      time: `${h}시`,
      picks: inRange.filter((e) => e.type === "PICK").length,
      suspicions: inRange.filter((e) => e.type === "UNPAID_SUSPICIOUS").length,
      enters: inRange.filter((e) => e.type === "ENTER").length,
      payments: inRange.filter((e) => e.type === "PAYMENT_MATCHED").length,
    };
  });
}

export default function MonitoringPage({
  alerts,
  events,
  streamStatus,
  selectedDate,
  setSelectedDate,
}: MonitoringContext) {
  const mobileTab = useMonitoringUiStore((s) => s.mobileTab);
  const setMobileTab = useMonitoringUiStore((s) => s.setMobileTab);
  const closeEventLog = useMonitoringUiStore((s) => s.closeEventLog);
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  // 탭·정렬·차트 모드는 관제 화면을 떠났다 돌아와도 유지하지만,
  // 모달은 열린 채로 다시 나타나지 않도록 화면을 벗어날 때 닫는다.
  useEffect(() => closeEventLog, [closeEventLog]);

  const criticalCount = alerts.filter(
    (a) => a.status === "PENDING" || a.status === "SENT",
  ).length;
  const { behaviorStats, paymentStats } = buildStats(events);
  const chartData = buildChartData(events, selectedDate);

  return (
    <>
      <MonitoringHeader
        date={selectedDate}
        onDateChange={setSelectedDate}
      />
      <EventLogModal events={events} date={selectedDate} />

      {isDesktop ? (
        // ── 데스크톱: 기존 레이아웃 ─────────────── 
        <main className="bg-monitor-bg flex flex-1 overflow-hidden">
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-hidden">
              <CameraGrid cameras={MOCK_CAMERAS} isDesktop={true} />
            </div>
            <AnalyticsPanel behaviorStats={behaviorStats} paymentStats={paymentStats} chartData={chartData} date={selectedDate} />
          </div>
          <EventLogPanel alerts={alerts} status={streamStatus} />
        </main>
      ) : (
        // ── 모바일/태블릿: 탭 전환 ──────────────── 
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="border-monitor-border bg-monitor-bg shrink-0 border-b px-3 py-2.5">
            <div className="flex gap-1 rounded-xl bg-[rgba(255,255,255,0.06)] p-1">
              {MOBILE_TABS.map(({ key, label, Icon }) => {
                const active = mobileTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setMobileTab(key)}
                    className={cn(
                      "flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[11px] font-semibold tracking-[0.2px] transition-all",
                      active
                        ? "bg-monitor-card-bg text-monitor-accent-blue"
                        : "text-monitor-text-dim hover:text-monitor-text-muted",
                    )}
                  >
                    <span
                      className="relative size-3.5 shrink-0"
                      style={
                        {
                          color: active ? "#51a2ff" : "#62748e",
                        } as React.CSSProperties
                      }
                    >
                      <Icon className="absolute block size-full max-w-none" />
                    </span>
                    {label}
                    {key === "events" && criticalCount > 0 && (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-event-critical px-1 text-[8px] font-bold leading-none text-white">
                        {criticalCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-monitor-bg flex flex-1 flex-col overflow-hidden">
            {mobileTab === "monitor" && (
              <div className="flex flex-1 flex-col overflow-auto">
                <div className="min-h-[220px] shrink-0 sm:min-h-[280px]">
                  <CameraGrid cameras={MOCK_CAMERAS} isDesktop={false} />
                </div>
                <AnalyticsPanel behaviorStats={behaviorStats} paymentStats={paymentStats} chartData={chartData} date={selectedDate} standalone />
              </div>
            )}

            {mobileTab === "events" && (
              <EventLogPanel alerts={alerts} status={streamStatus} standalone />
            )}
          </div>
        </div>
      )}
    </>
  );
}
