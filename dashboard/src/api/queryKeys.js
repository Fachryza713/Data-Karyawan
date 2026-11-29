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

  /* Modul HR. Awalan 'hr' + nama sumber supaya invalidasi per sumber mudah. */
  hrEmployees: ['hr', 'employees'],
  hrEmployeeList: (params) => ['hr', 'employees', 'list', params],
  hrEmployeeOffices: ['hr', 'employees', 'offices'],
  hrEmployee: (id) => ['hr', 'employee', id],
  hrSalaries: (id) => ['hr', 'employee', id, 'salaries'],
  hrBenefits: (id) => ['hr', 'employee', id, 'benefits'],
  departments: ['hr', 'departments'],
  positions: ['hr', 'positions'],
  offices: ['hr', 'offices'],
  shifts: ['hr', 'shifts'],
  hrAttendance: ['hr', 'attendance'],
  hrAttendanceLog: (date) => ['hr', 'attendance', 'log', date],
  hrAttendanceSummary: (date) => ['hr', 'attendance', 'summary', date],
  hrRequests: ['hr', 'leave-requests'],
  hrPendingRequests: ['hr', 'leave-requests', 'pending'],
  hrRequestHistory: (status) => ['hr', 'leave-requests', 'history', status],
  hrRequest: (id) => ['hr', 'leave-requests', 'detail', id],
};
