import { useCallback, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clockIn as apiClockIn, clockOut as apiClockOut, getAttendanceToday, getHolidays, getMyAttendanceMonth } from '../api/attendance';
import { isApiError } from '../api/client';
import { getMyDashboard } from '../api/dashboard';
import { queryKeys } from '../api/queryKeys';
import { modeFromApi, toAttendanceRow } from './attendance';
import { useGeolocation } from './useGeolocation';

const TZ = 'Asia/Jakarta';

/** Tanggal hari ini di WIB, format YYYY-MM-DD. */
export const todayJakarta = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Jam HH:MM (WIB) dari timestamptz. */
export const timeJakarta = (ts) =>
  ts ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts)) : null;

/** Tanggal panjang WIB, mis. "Senin, 24 Februari 2026". */
export const longDateJakarta = (d = new Date()) =>
  new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);

export const hhmm = (t) => (t ? String(t).slice(0, 5) : '');

/**
 * Pesan penolakan absen. 4xx = pesan server (Bahasa Indonesia); 422 di luar
 * radius selalu menyebut jarak dan radius kantor (details.distanceM/radiusM).
 */
function clockErrorMessage(error) {
  if (!isApiError(error) || error.status >= 500) return 'Absen gagal diproses. Coba lagi.';
  if (error.isNetworkError) return 'Tidak dapat terhubung ke server. Periksa koneksi internet, lalu coba lagi.';
  const { distanceM, radiusM } = error.details ?? {};
  if (distanceM != null && radiusM != null && !error.message.includes(String(distanceM))) {
    return `${error.message} (jarak ${distanceM} m, radius kantor ${radiusM} m)`;
  }
  return error.message;
}

/** Izin WFH/dinas hari ini dari /dashboard/me (berisi tujuan dinas). */
const toRemote = (remote) =>
  remote
    ? {
        id: remote.requestId,
        kind: modeFromApi(remote.kind),
        destination: remote.destination,
        start_date: remote.startDate,
        end_date: remote.endDate,
      }
    : null;

/**
 * Status presensi hari ini untuk karyawan yang login + aksi absen masuk/pulang.
 * phase: 'idle' | 'locating' | 'sending'. Aksi diabaikan selama phase bukan 'idle' (cegah klik ganda).
 * remote: izin WFH/dinas luar yang disetujui untuk hari ini ({ kind, destination, ... }) atau null.
 * Lokasi hanya dari useGeolocation (lat, lng, accuracy), tidak pernah diketik user. Setelah absen,
 * query presensi dan beranda diinvalidasi supaya rekap ikut berubah.
 */
export function useTodayAttendance() {
  const queryClient = useQueryClient();
  const { getPosition } = useGeolocation();
  const todayQuery = useQuery({ queryKey: queryKeys.attendanceToday, queryFn: getAttendanceToday });
  // Info izin hanya penanda di UI; gagal dimuat tidak memblokir absen (server tetap memeriksa izin).
  const dashQuery = useQuery({ queryKey: queryKeys.dashboard, queryFn: getMyDashboard });
  const [phase, setPhase] = useState('idle');
  const [action, setAction] = useState(null); // 'clock_in' | 'clock_out' saat sedang diproses
  const [error, setError] = useState(null);
  const busy = useRef(false);

  const { mutateAsync } = useMutation({
    mutationFn: ({ fn, position }) => (fn === 'clock_in' ? apiClockIn(position) : apiClockOut(position)),
    onSuccess: (dto) => {
      queryClient.setQueryData(queryKeys.attendanceToday, (old) => (old ? { ...old, attendance: dto } : old));
      queryClient.invalidateQueries({ queryKey: queryKeys.attendance });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });

  const run = useCallback(
    async (fn) => {
      if (busy.current) return null;
      busy.current = true;
      setError(null);
      setAction(fn);
      try {
        setPhase('locating');
        let position;
        try {
          position = await getPosition();
        } catch (e) {
          setError(e.message);
          return null;
        }
        setPhase('sending');
        try {
          return toAttendanceRow(await mutateAsync({ fn, position }));
        } catch (e) {
          setError(clockErrorMessage(e));
          return null;
        }
      } finally {
        busy.current = false;
        setPhase('idle');
        setAction(null);
      }
    },
    [getPosition, mutateAsync],
  );

  const clockIn = useCallback(() => run('clock_in'), [run]);
  const clockOut = useCallback(() => run('clock_out'), [run]);

  const data = todayQuery.data;
  const state = useMemo(() => {
    const remoteMode = modeFromApi(data?.approvedRemoteMode);
    return {
      office: data?.office ? { name: data.office.name, radius_m: data.office.radiusM } : null,
      shift: data?.shift
        ? {
            // Nama shift tidak ada di /attendances/me/today; diambil dari /dashboard/me.
            name: dashQuery.data?.shift?.name ?? '',
            start_time: data.shift.startTime,
            end_time: data.shift.endTime,
            late_tolerance_min: data.shift.lateToleranceMin,
          }
        : null,
      today: toAttendanceRow(data?.attendance),
      remote: toRemote(dashQuery.data?.remoteWorkToday) ?? (remoteMode ? { kind: remoteMode, destination: null } : null),
    };
  }, [data, dashQuery.data]);

  const { today, office, shift } = state;
  const checkedIn = !!today?.clock_in_at;
  const checkedOut = !!today?.clock_out_at;
  const configured = !!office && !!shift;
  // Baris tanpa clock_in (cuti/sakit/izin/alpa) menutup absen hari ini.
  const closed = !!today && !checkedIn;

  return {
    ...state,
    loading: todayQuery.isPending,
    loadError: todayQuery.error ?? null,
    reload: todayQuery.refetch,
    phase,
    action,
    error,
    clearError: () => setError(null),
    clockIn,
    clockOut,
    checkedIn,
    checkedOut,
    configured,
    canClockIn: configured && !today && phase === 'idle',
    canClockOut: configured && checkedIn && !checkedOut && phase === 'idle' && !closed,
  };
}

const lastDayOfMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/**
 * Riwayat presensi satu bulan ("YYYY-MM") milik user login + hari libur bulan itu.
 * rows berbentuk lama (lihat toAttendanceRow); summary dari server.
 */
export function useMonthHistory(month) {
  const year = Number(month.slice(0, 4));
  const history = useQuery({ queryKey: queryKeys.attendanceMonth(month), queryFn: () => getMyAttendanceMonth(month) });
  const holidays = useQuery({ queryKey: queryKeys.holidays(year), queryFn: () => getHolidays(year), staleTime: 60 * 60_000 });
  const rows = useMemo(() => (history.data?.items ?? []).map(toAttendanceRow), [history.data]);
  const monthHolidays = useMemo(() => {
    const last = lastDayOfMonth(month);
    return (holidays.data ?? []).filter((h) => h.date >= `${month}-01` && h.date <= last).map((h) => ({ date: h.date, name: h.name }));
  }, [holidays.data, month]);
  const { refetch: refetchHistory } = history;
  const { refetch: refetchHolidays } = holidays;
  const reload = useCallback(() => Promise.all([refetchHistory(), refetchHolidays()]), [refetchHistory, refetchHolidays]);
  return {
    loading: history.isPending || holidays.isPending,
    error: history.error ?? holidays.error ?? null,
    rows,
    holidays: monthHolidays,
    summary: history.data?.summary ?? null,
    reload,
  };
}

/** Badge sisi "Masuk": pulang_cepat tetap menampilkan tepat waktu/terlambat dari late_minutes. */
export function clockInBadge(row) {
  if (!row?.clock_in_at) return null;
  if (row.status === 'pulang_cepat') {
    return row.late_minutes > 0
      ? { tone: 'warning', label: `Terlambat ${row.late_minutes} mnt` }
      : { tone: 'success', label: 'Tepat waktu' };
  }
  return attendanceBadge(row);
}

/** Label + tone badge untuk status presensi. */
export function attendanceBadge(row) {
  if (!row) return null;
  switch (row.status) {
    case 'tepat_waktu':
      return { tone: 'success', label: 'Tepat waktu' };
    case 'terlambat':
      return { tone: 'warning', label: `Terlambat ${row.late_minutes} mnt` };
    case 'pulang_cepat':
      return { tone: 'warning', label: 'Pulang cepat' };
    case 'cuti':
      return { tone: 'accent', label: 'Cuti' };
    case 'sakit':
      return { tone: 'accent', label: 'Sakit' };
    case 'izin':
      return { tone: 'accent', label: 'Izin' };
    case 'alpa':
      return { tone: 'danger', label: 'Alpa' };
    default:
      return null;
  }
}
