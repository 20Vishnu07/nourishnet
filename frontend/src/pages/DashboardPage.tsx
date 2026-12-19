import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { useAuth, type UserRole } from "../contexts/AuthContext";
import DonorDashboard from "./donor/DonorDashboard";
import NGODashboard from "./ngo/NGODashboard";
import VolunteerDashboard from "./volunteer/VolunteerDashboard";
import LanguageSwitcher from "../components/LanguageSwitcher";
import NourishNetLogo from "../components/NourishNetLogo";
import { colors, shadows, fonts } from "../styles/theme";

export default function DashboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { appUser, isDemoSession, logout } = useAuth();
  const [showWelcomeToast, setShowWelcomeToast] = useState(() => {
    if (typeof window !== "undefined") {
      const flag = sessionStorage.getItem("account_created");
      if (flag) {
        sessionStorage.removeItem("account_created");
        return true;
      }
    }
    return false;
  });

  useEffect(() => {
    if (showWelcomeToast) {
      const timer = setTimeout(() => setShowWelcomeToast(false), 5000);
      return () => clearTimeout(timer);
    }
  }, [showWelcomeToast]);

  if (!appUser) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: colors.surfaceSubtle,
          color: colors.textDark,
          fontFamily: fonts.body,
        }}
      >
        Loading portal...
      </div>
    );
  }

  const activeRole: UserRole = (appUser.role?.toLowerCase() as UserRole) || "donor";

  const roleEmoji: Record<string, string> = {
    donor: "🍲",
    ngo: "🏢",
    volunteer: "🚗",
  };

  const roleLabels: Record<string, string> = {
    donor: t("auth.donorRole"),
    ngo: t("auth.ngoRole"),
    volunteer: t("auth.volunteerRole"),
  };

  const roleTheme = {
    donor: {
      pageBg: "#f5faf7",
      headerBorder: colors.donorAccent,
      bg: colors.donorLight,
      color: colors.donorAccent,
      border: "rgba(13, 122, 95, 0.25)",
      gradient: `linear-gradient(135deg, ${colors.donorAccent} 0%, ${colors.primaryDark} 100%)`,
      portalTitle: "Food Donor Portal",
      portalDesc:
        "Publish surplus food, coordinate pickups, and track your environmental & community impact in real-time.",
    },
    ngo: {
      pageBg: "#f4f8fd",
      headerBorder: colors.ngoAccent,
      bg: colors.ngoLight,
      color: colors.ngoAccent,
      border: "rgba(29, 99, 184, 0.25)",
      gradient: `linear-gradient(135deg, ${colors.ngoAccent} 0%, ${colors.ngoHover} 100%)`,
      portalTitle: "NGO & Shelter Portal",
      portalDesc:
        "Scan local surplus food, claim meals for your shelter, and coordinate volunteer couriers.",
    },
    volunteer: {
      pageBg: "#fdf9f3",
      headerBorder: colors.volunteerAccent,
      bg: colors.volunteerLight,
      color: colors.volunteerAccent,
      border: "rgba(194, 109, 31, 0.25)",
      gradient: `linear-gradient(135deg, ${colors.volunteerAccent} 0%, ${colors.accentHover} 100%)`,
      portalTitle: "Volunteer Courier Portal",
      portalDesc:
        "Accept rescue missions, navigate pickup-to-shelter routes, and deliver vital food to people in need.",
    },
  };

  const currentTheme = roleTheme[activeRole] ?? roleTheme.donor;

  const handleLogout = async () => {
    await logout();
    navigate("/", { replace: true });
  };

  return (
    <div style={{ ...styles.container, background: currentTheme.pageBg }}>
      <header style={{ ...styles.header, borderBottom: `2.5px solid ${currentTheme.headerBorder}` }}>
        <div style={styles.headerContent}>
          <div style={{ display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" }}>
            <Link
              to={`/${activeRole}`}
              style={{ textDecoration: "none", color: "inherit", display: "flex", alignItems: "center", gap: "10px" }}
            >
              <NourishNetLogo
                size={38}
                accentColor={currentTheme.color}
                secondaryColor={activeRole === "ngo" ? colors.ngoHover : activeRole === "volunteer" ? colors.accentHover : colors.primaryDark}
                bgStart={currentTheme.bg}
                bgEnd={currentTheme.bg}
                borderColor={currentTheme.border}
              />
              <div>
                <h1 style={{ ...styles.title, fontFamily: fonts.brand }}>
                  <span style={{ color: colors.textDark }}>Nourish</span>
                  <span style={{ color: currentTheme.color }}>Net</span>
                </h1>
                <div style={styles.liveIndicator}>
                  <span className="pulse-dot" />
                  <span style={{ fontSize: "0.7rem", color: colors.textMuted, fontWeight: 600 }}>
                    Live Redistribution Network
                  </span>
                </div>
              </div>
            </Link>

            <Link
              to="/"
              style={{
                textDecoration: "none",
                fontSize: "0.8rem",
                fontWeight: 700,
                color: colors.textMuted,
                background: colors.surfaceSubtle,
                border: `1px solid ${colors.border}`,
                padding: "5px 11px",
                borderRadius: "8px",
              }}
            >
              ← Home
            </Link>
          </div>

          <div style={styles.userInfo}>
            <LanguageSwitcher />
            {isDemoSession && (
              <span
                style={{
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  padding: "4px 10px",
                  borderRadius: "20px",
                  background: "#fef3c7",
                  color: "#92400e",
                  border: "1px solid #fde68a",
                }}
              >
                ⚡ Demo Preview
              </span>
            )}
            <div
              style={{
                ...styles.roleBadge,
                backgroundColor: currentTheme.bg,
                color: currentTheme.color,
                border: `1px solid ${currentTheme.border}`,
              }}
            >
              <span>{roleEmoji[activeRole]}</span>
              <span>{roleLabels[activeRole] || activeRole}</span>
            </div>

            <div style={styles.userProfile}>
              <div
                style={{
                  ...styles.avatar,
                  background: currentTheme.bg,
                  color: currentTheme.color,
                  border: `1px solid ${currentTheme.border}`,
                }}
              >
                {(appUser?.name?.charAt(0) || "U").toUpperCase()}
              </div>
              <span style={styles.userName}>{appUser?.name || "User"}</span>
            </div>

            <button onClick={handleLogout} style={styles.logoutBtn} title="Sign out">
              {t("common.logout")}
            </button>
          </div>
        </div>
      </header>

      {/* Role Portal Accent Sub-bar */}
      <div
        style={{
          background: currentTheme.gradient,
          color: "#ffffff",
          padding: "1.1rem clamp(0.75rem, 3vw, 1.75rem)",
          boxShadow: "0 2px 10px rgba(20, 34, 27, 0.08)",
        }}
      >
        <div
          style={{
            maxWidth: "1360px",
            margin: "0 auto",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.75rem",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "1.4rem" }}>{roleEmoji[activeRole]}</span>
              <h2
                style={{
                  margin: 0,
                  fontSize: "1.45rem",
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  fontFamily: fonts.brand,
                }}
              >
                {currentTheme.portalTitle}
              </h2>
            </div>
            <p style={{ margin: "4px 0 0", fontSize: "0.86rem", opacity: 0.92, maxWidth: "680px" }}>
              {currentTheme.portalDesc}
            </p>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              background: "rgba(255,255,255,0.18)",
              padding: "6px 14px",
              borderRadius: "20px",
              backdropFilter: "blur(4px)",
            }}
          >
            <span style={{ fontSize: "0.8rem", fontWeight: 700 }}>
              👤 Signed in as <strong>{appUser.name}</strong> ({roleLabels[activeRole]})
            </span>
          </div>
        </div>
      </div>

      <main id="main-content" tabIndex={-1} style={styles.main}>
        {showWelcomeToast && (
          <div
            className="nn-card"
            style={{
              background: "#ffffff",
              color: colors.textDark,
              padding: "1rem 1.35rem",
              borderRadius: "14px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontWeight: 600,
              fontSize: "0.94rem",
              borderLeft: `4px solid ${currentTheme.color}`,
              marginBottom: "1.25rem",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "1.2rem" }} aria-hidden="true">🎉</span>
              <span>Welcome to your {currentTheme.portalTitle}!</span>
            </div>
            <button
              type="button"
              onClick={() => setShowWelcomeToast(false)}
              aria-label="Dismiss welcome message"
              style={{
                background: "#f3f1ec",
                border: `1px solid ${colors.border}`,
                color: colors.textDark,
                cursor: "pointer",
                borderRadius: "8px",
                padding: "5px 10px",
                fontSize: "0.82rem",
                fontWeight: 700,
              }}
            >
              ✕
            </button>
          </div>
        )}

        {activeRole === "donor" && <DonorDashboard />}
        {activeRole === "ngo" && <NGODashboard />}
        {activeRole === "volunteer" && <VolunteerDashboard />}
      </main>

      <footer
        style={{
          borderTop: `1px solid ${colors.border}`,
          background: "#ffffff",
          padding: "1rem clamp(0.75rem, 3vw, 1.75rem)",
          textAlign: "center",
          fontSize: "0.82rem",
          color: colors.textMuted,
        }}
      >
        NourishNet Redistribution Platform • Crafted by{" "}
        <a
          href="https://github.com/20Vishnu07/nourishnet"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: currentTheme.color, fontWeight: 700, textDecoration: "none" }}
        >
          Vishnu
        </a>
      </footer>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: "100vh",
    background: colors.surfaceSubtle,
    fontFamily: fonts.body,
  },
  header: {
    backgroundColor: "rgba(255, 255, 255, 0.98)",
    backdropFilter: "blur(10px)",
    boxShadow: shadows.sm,
    borderBottom: `1px solid ${colors.border}`,
    zIndex: 100,
  },
  headerContent: {
    maxWidth: "1360px",
    margin: "0 auto",
    padding: "0.75rem clamp(0.75rem, 3vw, 1.75rem)",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "0.75rem",
  },
  title: {
    margin: 0,
    fontSize: "1.45rem",
    fontWeight: 800,
    fontFamily: fonts.brand,
    color: colors.primary,
    letterSpacing: "-0.025em",
    lineHeight: 1.05,
  },
  liveIndicator: {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    marginTop: "2px",
  },
  userInfo: {
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
    flexWrap: "wrap",
  },
  roleBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    padding: "5px 12px",
    borderRadius: "20px",
    fontSize: "0.75rem",
    fontWeight: 700,
    textTransform: "uppercase",
  },
  userProfile: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
  },
  avatar: {
    width: "32px",
    height: "32px",
    borderRadius: "50%",
    fontWeight: 800,
    fontSize: "0.85rem",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  userName: {
    fontSize: "0.85rem",
    fontWeight: 600,
    color: colors.textDark,
  },
  logoutBtn: {
    padding: "0.45rem 0.85rem",
    borderRadius: "8px",
    border: `1px solid ${colors.border}`,
    background: "#ffffff",
    color: colors.textMuted,
    cursor: "pointer",
    fontSize: "0.8rem",
    fontWeight: 600,
  },
  main: {
    maxWidth: "1360px",
    margin: "1.5rem auto",
    padding: "0 clamp(0.75rem, 3vw, 1.75rem) 3.5rem",
  },
};
