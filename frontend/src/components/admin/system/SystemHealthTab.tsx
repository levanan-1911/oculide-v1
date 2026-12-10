'use client';

import React from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  Radio,
  Server,
  Terminal,
} from 'lucide-react';

export interface HealthServiceMetric {
  label: string;
  value: string | number;
}

export interface HealthServiceItem {
  id: string;
  name: string;
  category: string;
  status?: 'healthy' | 'degraded' | 'down' | string;
  description: string;
  metrics: HealthServiceMetric[];
  latencyMs: number;
  uptimePercent: number;
}

interface SystemHealthTabProps {
  services: HealthServiceItem[];
}

export default function SystemHealthTab({ services }: SystemHealthTabProps) {
  const downCount = services.filter((s) => s.status === 'down').length;
  const degradedCount = services.filter((s) => s.status === 'degraded').length;
  const isAllHealthy = services.length > 0 && downCount === 0 && degradedCount === 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-md border border-slate-300 bg-white p-4 shadow-xs dark:border-white/10 dark:bg-neutral-900">
        <div className="flex items-center gap-3">
          <span
            className={`flex h-9 w-9 items-center justify-center rounded-md shrink-0 ${
              downCount > 0
                ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                : degradedCount > 0
                ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                : 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-300'
            }`}
          >
            <CheckCircle2 className="h-5 w-5" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {downCount > 0
                ? `Phát hiện ${downCount} dịch vụ ngưng hoạt động`
                : degradedCount > 0
                ? `Có ${degradedCount} dịch vụ hoạt động hạn chế`
                : services.length === 0
                ? 'Chưa tải được trạng thái dịch vụ'
                : 'Hệ thống vận hành ổn định'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isAllHealthy
                ? `Tất cả ${services.length} dịch vụ đang hoạt động bình thường, không ghi nhận sự cố gián đoạn kết nối.`
                : `Tổng số dịch vụ giám sát: ${services.length} • Ngưng hoạt động: ${downCount} • Hạn chế: ${degradedCount}.`}
            </p>
          </div>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap pl-12 sm:pl-0">
          Trạng thái:{' '}
          <strong
            className={`font-bold ${
              downCount > 0
                ? 'text-rose-600 dark:text-rose-400'
                : degradedCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {downCount > 0 ? 'Có sự cố' : degradedCount > 0 ? 'Cảnh báo' : isAllHealthy ? 'Hoạt động bình thường' : 'Đang kiểm tra'}
          </strong>
        </div>
      </div>

      {/* Lưới danh sách dịch vụ cốt lõi */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {services.map((svc) => {
          const st = (svc.status || 'healthy').toLowerCase();
          const statusLabel = st === 'down' ? 'Ngưng hoạt động' : st === 'degraded' ? 'Hạn chế' : 'Hoạt động';
          const statusColor =
            st === 'down'
              ? 'text-rose-600 dark:text-rose-400'
              : st === 'degraded'
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-emerald-700 dark:text-emerald-400';
          return (
          <div
            key={svc.id}
            className="flex flex-col justify-between rounded-md border border-slate-300 bg-white p-5 shadow-xs transition hover:shadow-md dark:border-white/10 dark:bg-neutral-900"
          >
            <div>
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-300">
                    {svc.id === 'backend_api' ? (
                      <Server className="h-4 w-4" />
                    ) : svc.id === 'code_sandbox' ? (
                      <Terminal className="h-4 w-4" />
                    ) : svc.id === 'livekit_media' ? (
                      <Radio className="h-4 w-4" />
                    ) : svc.id === 'database' ? (
                      <Database className="h-4 w-4" />
                    ) : (
                      <Activity className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white leading-tight">
                      {svc.name}
                    </h4>
                    <span className="text-[10px] text-slate-400 font-medium">
                      {svc.category}
                    </span>
                  </div>
                </div>

                <span className={`text-xs font-bold ${statusColor}`}>
                  {statusLabel}
                </span>
              </div>

              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {svc.description}
              </p>

              {/* Các chỉ số hiệu năng Metrics */}
              <div className="mt-4 grid grid-cols-3 gap-2 rounded-md bg-slate-50 dark:bg-white/5 p-2.5">
                {svc.metrics.map((m, idx) => (
                  <div key={idx} className="text-center">
                    <span className="block text-[10px] font-semibold text-slate-400">
                      {m.label}
                    </span>
                    <span className="mt-0.5 block text-xs font-extrabold text-slate-800 dark:text-slate-200">
                      {m.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-100 dark:border-white/10 pt-3 text-[11px] text-slate-400 dark:text-slate-500">
              <span>
                Độ trễ: <strong className="text-slate-700 dark:text-slate-200">{svc.latencyMs} ms</strong>
              </span>
              <span>
                Uptime: <strong className="text-slate-700 dark:text-slate-200">{svc.uptimePercent}%</strong>
              </span>
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
}
