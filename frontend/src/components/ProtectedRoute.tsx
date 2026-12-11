import { Navigate, useLocation } from "react-router-dom";
import { useAuth, isTokenValidLocally, type UserRole } from "../contexts/AuthContext";
import type { ReactNode } from "react";

interface ProtectedRouteProps {
  children: ReactNode;
  requiredRole?: UserRole;
}

export default function ProtectedRoute({ children, requiredRole }: ProtectedRouteProps) {
  const { appUser, token, isInitialLoading } = useAuth();
  const location = useLocation();

  if (isInitialLoading) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#faf8f4",
          color: "#14221b",
          fontFamily: "var(--font-main, sans-serif)",
          fontWeight: 600,
        }}
      >
        Verifying your session...
      </div>
    );
  }

  if (!appUser || !token || !isTokenValidLocally(token)) {
    const roleQuery = requiredRole ? `?role=${requiredRole}&mode=signin` : "?mode=signin";
    return <Navigate to={`/login${roleQuery}`} state={{ from: location.pathname }} replace />;
  }

  const userRole = (appUser.role?.toLowerCase() as UserRole) || "donor";
  if (requiredRole && userRole !== requiredRole) {
    return <Navigate to={`/${userRole}`} replace />;
  }

  return <>{children}</>;
}
