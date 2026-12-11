import { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth, isTokenValidLocally } from "./contexts/AuthContext";
import { warmUpBackend } from "./config/api";
import LoginPage from "./pages/LoginPage";
import LandingPage from "./pages/LandingPage";
import DashboardPage from "./pages/DashboardPage";
import ProtectedRoute from "./components/ProtectedRoute";

function RoleDashboardRedirect() {
  const { appUser, token } = useAuth();
  if (!appUser || !token || !isTokenValidLocally(token)) {
    return <Navigate to="/login?mode=signin" replace />;
  }
  const role = appUser.role?.toLowerCase();
  if (role === "donor" || role === "ngo" || role === "volunteer") {
    return <Navigate to={`/${role}`} replace />;
  }
  return <DashboardPage />;
}

function AppRoutes() {
  // Pre-warm backend immediately on load and keep alive every 4 minutes
  useEffect(() => {
    warmUpBackend();
    const interval = setInterval(warmUpBackend, 4 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/donor"
        element={
          <ProtectedRoute requiredRole="donor">
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/ngo"
        element={
          <ProtectedRoute requiredRole="ngo">
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/volunteer"
        element={
          <ProtectedRoute requiredRole="volunteer">
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <RoleDashboardRedirect />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
