/**
 * Kunci TanStack Query. Data milik user login diawali 'me' supaya mudah
 * diinvalidasi bersama; AuthContext membuang semuanya saat login/logout.
 */
export const queryKeys = {
  dashboard: ['me', 'dashboard'],
  attendance: ['me', 'attendance'],
  attendanceToday: ['me', 'attendance', 'today'],
  attendanceMonth: (month) => ['me', 'attendance', 'month', month],
  leave: ['me', 'leave'],
  leaveBalance: (year) => ['me', 'leave', 'balance', year],
  myRequests: ['me', 'leave', 'requests'],
  payslips: ['me', 'payslips'],
  payslip: (periodId) => ['me', 'payslips', periodId],
  benefits: ['me', 'benefits'],
  notifications: ['me', 'notifications'],
  employee: ['me', 'employee'],
  holidays: (year) => ['holidays', year],
  leaveTypes: ['leave-types'],
  contact: (key) => ['settings', key],
};
