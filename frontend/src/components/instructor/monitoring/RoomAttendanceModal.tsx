'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Search,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { fetchWithAuth } from '@/services/apiClient';
import { exportStyledExcel } from '@/utils/excelExporter';

interface AttendanceRow {
  studentId: string;
  userId?: number;
  studentName: string;
  studentEmail: string;
  status: 'present' | 'late' | 'pending_late' | 'absent';
  joinedAt?: string;
}

interface RoomAttendanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomCode: string;
  roomTitle?: string;
}

export default function RoomAttendanceModal({
  isOpen,
  onClose,
  roomCode,
  roomTitle,
}: RoomAttendanceModalProps) {
  const [rows, setRows] = useState<AttendanceRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'present' | 'late' | 'absent'>('all');
  const [search, setSearch] = useState('');

  const loadAttendance = async (silent = false) => {
    if (!roomCode) return;
    if (!silent) setIsLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchWithAuth<any>(`/api/v1/rooms/lobby/${encodeURIComponent(roomCode)}`);
      const attendees = Array.isArray(data?.attendees) ? data.attendees : [];
      setRows(
        attendees.map((a: any) => {
          const rawStatus = String(a.status || '').toLowerCase();
          const normalized: AttendanceRow['status'] =
            rawStatus === 'pending_late'
              ? 'pending_late'
              : rawStatus === 'late' || (rawStatus !== 'absent' && Boolean(a.is_late))
              ? 'late'
              : rawStatus === 'waiting' || rawStatus === 'completed' || rawStatus === 'locked'
              ? 'present'
              : 'absent';
          return {
            studentId: String(a.student_id || a.user_id || ''),
            userId: a.user_id ? Number(a.user_id) : undefined,
            studentName: a.student_name || 'Sinh viên',
            studentEmail: a.student_email || '',
            status: normalized,
            joinedAt: a.joined_at ? new Date(a.joined_at).toLocaleTimeString('vi-VN') : undefined,
          };
        })
      );
    } catch (err: any) {
      if (!silent) {
        setErrorMsg(err?.message || 'Không thể tải danh sách điểm danh từ máy chủ.');
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !roomCode) return;
    setFilter('all');
    setSearch('');
    void loadAttendance(false);
    const timer = setInterval(() => {
      void loadAttendance(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [isOpen, roomCode]);

  const counts = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    for (const r of rows) {
      if (r.status === 'present') present++;
      else if (r.status === 'late' || r.status === 'pending_late') late++;
      else absent++;
    }
    return { total: rows.length, present, late, absent };
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'present' && r.status !== 'present') return false;
      if (filter === 'late' && r.status !== 'late' && r.status !== 'pending_late') return false;
      if (filter === 'absent' && r.status !== 'absent') return false;
      if (!q) return true;
      return (
        r.studentName.toLowerCase().includes(q) ||
        r.studentId.toLowerCase().includes(q) ||
        r.studentEmail.toLowerCase().includes(q)
      );
    });
  }, [rows, filter, search]);

  const handleExport = () => {
    if (filteredRows.length === 0) return;
    exportStyledExcel({
      title: `DANH SÁCH ĐIỂM DANH - ${roomTitle || roomCode}`,
      subtitle: `Mã phòng: ${roomCode} • Đã có mặt: ${counts.present} • Vô trễ: ${counts.late} • Chưa vào phòng: ${counts.absent}`,
      filename: `diem_danh_${roomCode}`,
      sheetName: 'DiemDanh',
      columns: [
        { header: 'STT', width: 55, align: 'center' },
        { header: 'MSSV', width: 120, align: 'center' },
        { header: 'Họ và Tên', width: 220, align: 'left' },
        { header: 'Email', width: 220, align: 'left' },
        { header: 'Trạng thái', width: 150, align: 'center' },
        { header: 'Thời điểm vào', width: 130, align: 'center' },
      ],
      data: filteredRows.map((r, idx) => [
        idx + 1,
        r.studentId,
        r.studentName,
        r.studentEmail,
        r.status === 'present'
          ? 'Đã có mặt'
          : r.status === 'pending_late'
          ? 'Vô trễ (Chờ duyệt)'
          : r.status === 'late'
          ? 'Vô trễ'
          : 'Chưa vào phòng',
        r.joinedAt || '—',
      ]),
    });
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl dark:border-white/10 dark:bg-neutral-900">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-5 py-4 dark:border-white/10 dark:bg-white/5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900">
              <Users className="h-4 w-4" />
            </div>
            <div>
              <h3 className="font-serif text-base font-bold text-slate-900 dark:text-white">
                Danh Sách Điểm Danh Phòng {roomCode}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {roomTitle || 'Theo dõi trạng thái sinh viên theo thứ tự danh sách lớp'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAttendance()}
              disabled={isLoading}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              onClick={handleExport}
              disabled={filteredRows.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-200 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Xuất Excel</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng danh sách điểm danh"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 dark:border-white/10 dark:bg-neutral-800 dark:text-slate-300 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Tóm tắt 3 trạng thái */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/[0.03]">
              <p className="text-[11px] font-semibold text-slate-500">Tổng sinh viên</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-white">{counts.total}</p>
            </div>
            <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 dark:border-emerald-500/30 dark:bg-emerald-500/10">
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">Đã có mặt</p>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-800 dark:text-emerald-200">{counts.present}</p>
            </div>
            <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
              <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">Vô trễ</p>
              <p className="mt-1 font-mono text-xl font-bold text-amber-800 dark:text-amber-200">{counts.late}</p>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-100/70 p-3 dark:border-white/10 dark:bg-white/5">
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Chưa vào phòng</p>
              <p className="mt-1 font-mono text-xl font-bold text-slate-700 dark:text-slate-300">{counts.absent}</p>
            </div>
          </div>

          {/* Filter & Search */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex flex-wrap rounded-md bg-slate-100 p-1 text-xs font-semibold dark:bg-white/[0.04]">
              {[
                { id: 'all', label: `Tất cả (${counts.total})` },
                { id: 'present', label: `Đã có mặt (${counts.present})` },
                { id: 'late', label: `Vô trễ (${counts.late})` },
                { id: 'absent', label: `Chưa vào phòng (${counts.absent})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id as any)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] transition cursor-pointer ${
                    filter === t.id
                      ? 'system-selected-module shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm MSSV, họ tên..."
                className="h-9 w-full sm:w-56 rounded-md border border-slate-300 bg-white pl-9 pr-3 text-xs outline-none focus:border-slate-600 dark:border-white/10 dark:bg-neutral-950 dark:text-white"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Table */}
          <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-white/10">
            <table className="w-full text-left text-xs text-slate-600 dark:text-slate-300">
              <thead className="border-b border-slate-200 bg-slate-50 font-mono text-[10.5px] font-bold uppercase text-slate-600 dark:border-white/10 dark:bg-neutral-950 dark:text-slate-300">
                <tr>
                  <th className="px-3.5 py-2.5">STT</th>
                  <th className="px-3.5 py-2.5">MSSV</th>
                  <th className="px-3.5 py-2.5">Họ và Tên</th>
                  <th className="px-3.5 py-2.5">Email</th>
                  <th className="px-3.5 py-2.5 text-center">Trạng thái</th>
                  <th className="px-3.5 py-2.5 text-right">Giờ vào</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                      Đang tải dữ liệu điểm danh...
                    </td>
                  </tr>
                ) : filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                      Không có sinh viên nào phù hợp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r, idx) => (
                    <tr key={`${r.studentId}-${idx}`} className="hover:bg-slate-50/60 dark:hover:bg-white/[0.02]">
                      <td className="px-3.5 py-2.5 font-mono text-slate-400">{idx + 1}</td>
                      <td className="px-3.5 py-2.5 font-mono font-bold text-slate-900 dark:text-white">{r.studentId}</td>
                      <td className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-white">{r.studentName}</td>
                      <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-500">{r.studentEmail || '—'}</td>
                      <td className="px-3.5 py-2.5 text-center">
                        {r.status === 'present' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Đã có mặt
                          </span>
                        ) : r.status === 'pending_late' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                            <Clock className="h-3 w-3" />
                            Vô trễ (Chờ duyệt)
                          </span>
                        ) : r.status === 'late' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                            <Clock className="h-3 w-3" />
                            Vô trễ
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-500 dark:border-white/10 dark:bg-white/10 dark:text-slate-400">
                            <XCircle className="h-3 w-3" />
                            Chưa vào phòng
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono text-[11px] text-slate-500">
                        {r.joinedAt || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
