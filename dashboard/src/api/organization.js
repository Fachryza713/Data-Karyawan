import { api } from './client';

/* Master data organisasi dan presensi (khusus HR). Daftar berisi employeeCount
   (dan positionCount untuk departemen); DELETE membalas 409 jika masih dipakai. */

export const getDepartments = () => api.get('/departments');
export const createDepartment = (name) => api.post('/departments', { name });
export const updateDepartment = (id, name) => api.patch(`/departments/${id}`, { name });
export const deleteDepartment = (id) => api.delete(`/departments/${id}`);

export const getPositions = () => api.get('/positions');
export const createPosition = (name, departmentId) => api.post('/positions', { name, departmentId });
export const updatePosition = (id, body) => api.patch(`/positions/${id}`, body);
export const deletePosition = (id) => api.delete(`/positions/${id}`);

/** body: { name, latitude, longitude, radiusM } */
export const getOfficeLocations = () => api.get('/office-locations');
export const createOfficeLocation = (body) => api.post('/office-locations', body);
export const updateOfficeLocation = (id, body) => api.patch(`/office-locations/${id}`, body);
export const deleteOfficeLocation = (id) => api.delete(`/office-locations/${id}`);

/** body: { name, startTime: 'HH:MM', endTime: 'HH:MM', lateToleranceMin } */
export const getShifts = () => api.get('/shifts');
export const createShift = (body) => api.post('/shifts', body);
export const updateShift = (id, body) => api.patch(`/shifts/${id}`, body);
export const deleteShift = (id) => api.delete(`/shifts/${id}`);
