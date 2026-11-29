import { api } from './client';

/* KPI (khusus HR): template per jabatan, periode, dan penilaian. Bobot dan skor berupa string desimal. */

/** query: positionId, isActive. Template berisi indicators, totalWeight, isValid, problem. */
export const getKpiTemplates = (query) => api.get('/kpi-templates', { query });
/** body: { positionId, name, isActive?, indicators?: [{ name, description?, weight, target?, order? }] } */
export const createKpiTemplate = (body) => api.post('/kpi-templates', body);
export const updateKpiTemplate = (id, body) => api.patch(`/kpi-templates/${id}`, body);
export const addKpiIndicator = (templateId, body) => api.post(`/kpi-templates/${templateId}/indicators`, body);
export const updateKpiIndicator = (templateId, indicatorId, body) =>
  api.patch(`/kpi-templates/${templateId}/indicators/${indicatorId}`, body);
export const deleteKpiIndicator = (templateId, indicatorId) => api.delete(`/kpi-templates/${templateId}/indicators/${indicatorId}`);

/** Periode terbaru dulu. */
export const getKpiPeriods = () => api.get('/kpi-periods');
/** body: { name, startDate, endDate, deadline }; 409 = nama sudah dipakai. */
export const createKpiPeriod = (body) => api.post('/kpi-periods', body);
export const updateKpiPeriod = (id, body) => api.patch(`/kpi-periods/${id}`, body);
/** 422 details.positions = jabatan tanpa template valid; 409 = ada periode lain aktif. */
export const activateKpiPeriod = (id) => api.post(`/kpi-periods/${id}/activate`);
export const closeKpiPeriod = (id) => api.post(`/kpi-periods/${id}/close`);
/** { total, finalized, remaining, percentFinalized, averageScore, isOverdue, daysToDeadline }. */
export const getKpiPeriodProgress = (id) => api.get(`/kpi-periods/${id}/progress`);

/** { data, meta }; query: periodId, departmentId, status (DRAFT|FINAL), page, limit. */
export const getKpiReviews = (query) => api.get('/kpi-reviews', { query });
export const getKpiReview = (id) => api.get(`/kpi-reviews/${id}`);
/** body: { scores: [{ indicatorId, score, note? }], note? }; semua indikator wajib ada. */
export const saveKpiScores = (id, body) => api.put(`/kpi-reviews/${id}/scores`, body);
export const finalizeKpiReview = (id) => api.post(`/kpi-reviews/${id}/finalize`);
