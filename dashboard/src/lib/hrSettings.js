import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createHoliday, deleteHoliday, getHolidays } from '../api/attendance';
import {
  createOfficeLocation,
  createShift,
  deleteOfficeLocation,
  deleteShift,
  getOfficeLocations,
  getShifts,
  updateOfficeLocation,
  updateShift,
} from '../api/organization';
import { queryKeys } from '../api/queryKeys';

/*
 * Pengaturan presensi untuk HR: lokasi kantor, shift, hari libur.
 * Bentuk lama dipertahankan (radius_m, start_time, ...) supaya komponen tidak berubah.
 */

const byName = (a, b) => a.name.localeCompare(b.name, 'id');

const toOffice = (o) => ({
  id: o.id,
  name: o.name,
  latitude: o.latitude,
  longitude: o.longitude,
  radius_m: o.radiusM,
  employee_count: o.employeeCount,
});

const toShift = (s) => ({
  id: s.id,
  name: s.name,
  start_time: s.startTime,
  end_time: s.endTime,
  late_tolerance_min: s.lateToleranceMin,
  employee_count: s.employeeCount,
});

function listResult(query) {
  return { rows: query.data ?? [], loading: query.isPending, error: query.error ?? null, reload: query.refetch };
}

/** Lokasi kantor, urut nama. employee_count dari server (dipakai untuk blokir hapus). */
export function useOffices() {
  const query = useQuery({
    queryKey: queryKeys.offices,
    queryFn: getOfficeLocations,
    select: (rows) => rows.map(toOffice).sort(byName),
  });
  return listResult(query);
}

/** Shift, urut jam masuk. */
export function useShifts() {
  const query = useQuery({
    queryKey: queryKeys.shifts,
    queryFn: getShifts,
    select: (rows) => rows.map(toShift).sort((a, b) => a.start_time.localeCompare(b.start_time) || byName(a, b)),
  });
  return listResult(query);
}

/** Hari libur satu tahun, urut tanggal. */
export function useHolidayList(year) {
  const query = useQuery({
    queryKey: queryKeys.holidays(year),
    queryFn: () => getHolidays(year),
    select: (rows) => rows.map((h) => ({ id: h.id, date: h.date, name: h.name })).sort((a, b) => a.date.localeCompare(b.date)),
  });
  return listResult(query);
}

/** Isian form (bentuk lama) -> body API. */
const officeBody = (row) => ({ name: row.name, latitude: row.latitude, longitude: row.longitude, radiusM: row.radius_m });
const shiftBody = (row) => ({
  name: row.name,
  startTime: row.start_time,
  endTime: row.end_time,
  lateToleranceMin: row.late_tolerance_min,
});

/**
 * Aksi simpan/hapus. Tiap fungsi melempar ApiError (409 = nama sudah dipakai, masih
 * dipakai karyawan, atau tanggal libur sudah ada). Setelah berhasil, daftar terkait dimuat ulang.
 */
export function useSettingsActions() {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const after = (keys) => async (promise) => {
      const result = await promise;
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      return result;
    };
    // Kantor dan shift tampil di data karyawan dan presensi hari ini.
    const officeDone = after([queryKeys.offices, queryKeys.hrEmployees]);
    const shiftDone = after([queryKeys.shifts, queryKeys.hrEmployees]);
    const holidayDone = after([['holidays'], queryKeys.hrAttendance]);
    return {
      saveOffice: (id, row) => officeDone(id ? updateOfficeLocation(id, officeBody(row)) : createOfficeLocation(officeBody(row))),
      deleteOffice: (id) => officeDone(deleteOfficeLocation(id)),
      saveShift: (id, row) => shiftDone(id ? updateShift(id, shiftBody(row)) : createShift(shiftBody(row))),
      deleteShift: (id) => shiftDone(deleteShift(id)),
      addHoliday: (date, name) => holidayDone(createHoliday(date, name)),
      deleteHoliday: (id) => holidayDone(deleteHoliday(id)),
    };
  }, [queryClient]);
}
