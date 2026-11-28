import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ROLES } from './api/auth';
import { useAuth, roleHome } from './context/AuthContext';
import ProtectedRoute, { FullPageLoader, PublicOnlyRoute } from './components/ProtectedRoute';
import LoginPage from './components/LoginPage';
import ResetPasswordPage from './components/ResetPasswordPage';
import UpdatePasswordPage from './components/UpdatePasswordPage';
import EmployeePortal from './App';
import HRDashboard from './components/HRDashboard';
import { useTheme } from './components/ui';

/* "/" diarahkan ke portal sesuai role, atau ke /login. */
function RootRedirect() {
  const { session, profile, loading } = useAuth();
  if (loading) return <FullPageLoader />;
  if (session && profile?.is_active) return <Navigate to={roleHome(profile.role)} replace />;
  return <Navigate to="/login" replace />;
}

export default function AppRouter() {
  const { isDark, toggle } = useTheme();
  const theme = { isDark, toggleTheme: toggle };

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="/login" element={<PublicOnlyRoute><LoginPage {...theme} /></PublicOnlyRoute>} />
        <Route path="/reset-password" element={<PublicOnlyRoute><ResetPasswordPage {...theme} /></PublicOnlyRoute>} />
        {/* Link reset password dan undangan dari email backend: /update-password?token=... */}
        <Route path="/update-password" element={<UpdatePasswordPage {...theme} />} />
        <Route path="/app/*" element={<ProtectedRoute role={ROLES.EMPLOYEE}><EmployeePortal {...theme} /></ProtectedRoute>} />
        <Route path="/hr/*" element={<ProtectedRoute role={ROLES.HR}><HRDashboard {...theme} /></ProtectedRoute>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
