import { useState, useEffect, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth, isTokenValidLocally, type UserRole } from "../contexts/AuthContext";
import LanguageSwitcher from "../components/LanguageSwitcher";
import NourishNetLogo from "../components/NourishNetLogo";
import { colors, shadows, fonts } from "../styles/theme";
import { apiFetch, warmUpBackend } from "../config/api";

type AuthMode = "signin" | "signup" | "forgot";

const ROLE_ACCENTS: Record<
  UserRole,
  { main: string; hover: string; light: string; border: string; text: string }
> = {
  donor: {
    main: colors.donorAccent,
    hover: colors.primaryHover,
    light: colors.donorLight,
    border: colors.donorBorder,
    text: colors.primaryDark,
  },
  ngo: {
    main: colors.ngoAccent,
    hover: colors.ngoHover,
    light: colors.ngoLight,
    border: colors.ngoBorder,
    text: colors.ngoHover,
  },
  volunteer: {
    main: colors.volunteerAccent,
    hover: colors.accentHover,
    light: colors.volunteerLight,
    border: colors.volunteerBorder,
    text: colors.accentHover,
  },
};

export default function LoginPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    appUser,
    token,
    login,
    register,
    logout,
    error,
    clearError,
    isLoading,
    savedAccounts,
    removeSavedAccount,
  } = useAuth();

  const parseRoleParam = (val: string | null): UserRole =>
    val === "ngo" || val === "volunteer" || val === "donor" ? val : "donor";

  const parseModeParam = (val: string | null): AuthMode =>
    val === "signup" || val === "forgot" || val === "signin" ? val : "signin";

  const [mode, setMode] = useState<AuthMode>(() => parseModeParam(searchParams.get("mode")));
  const [role, setRole] = useState<UserRole>(() => parseRoleParam(searchParams.get("role")));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [orgName, setOrgName] = useState("");
  const [address, setAddress] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const [signupSuccessData, setSignupSuccessData] = useState<{
    name: string;
    email: string;
    role: UserRole;
  } | null>(null);

  // Forgot password state
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [resetStep, setResetStep] = useState<1 | 2>(1);
  const [isResetSubmitting, setIsResetSubmitting] = useState(false);
  const [isRegistering, setIsRegistering] = useState(false);

  const displayError = localError || error;
  const roleAccent = ROLE_ACCENTS[role];

  const hasActiveRealSession = Boolean(appUser && token && isTokenValidLocally(token));

  // Sync state with URL query params when navigating between /login?role=...&mode=...
  useEffect(() => {
    const paramRole = searchParams.get("role");
    const paramMode = searchParams.get("mode");
    if (paramRole === "donor" || paramRole === "ngo" || paramRole === "volunteer") {
      setRole(paramRole);
    }
    if (paramMode === "signin" || paramMode === "signup" || paramMode === "forgot") {
      setMode(paramMode);
    }
  }, [searchParams]);

  useEffect(() => {
    warmUpBackend();
  }, []);

  const updateRouteParams = (nextRole: UserRole, nextMode: AuthMode) => {
    setRole(nextRole);
    setMode(nextMode);
    setSearchParams({ mode: nextMode, role: nextRole }, { replace: true });
  };

  const roleTitles = {
    donor: { title: "Food Donor", icon: "🍲", desc: "Donate surplus meals to local communities" },
    ngo: { title: "NGO & Shelter", icon: "🏢", desc: "Claim food donations & dispatch volunteer couriers" },
    volunteer: { title: "Volunteer Courier", icon: "🚗", desc: "Deliver food with step-by-step live tracking" },
  };

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);
    clearError();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setLocalError("⚠️ Please enter both your email ID and password.");
      return;
    }

    const currentRoleTitle = roleTitles[role]?.title || "Account";

    try {
      await login(cleanEmail, password, role);
      navigate(`/${role}`, { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sign in failed";
      const lower = msg.toLowerCase();

      let errMsg = `⚠️ ${msg}`;
      if (lower.includes("role mismatch") || lower.includes("registered as") || lower.includes("403")) {
        errMsg = `🚫 ${msg}`;
      } else if (
        lower.includes("incorrect password") ||
        lower.includes("wrong password") ||
        lower.includes("unauthorized") ||
        lower.includes("401")
      ) {
        errMsg = `⚠️ Wrong password entered for ${currentRoleTitle}. Please check your password and try again.`;
      } else if (lower.includes("no account") || lower.includes("not found") || lower.includes("404")) {
        errMsg = `⚠️ Wrong email ID. No account found with "${cleanEmail}". Please check your email ID or sign up.`;
      }

      setLocalError(errMsg);
    }
  };

  const handleSignUp = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);
    clearError();

    if (!name.trim()) {
      setLocalError("⚠️ Please enter your name.");
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setLocalError("⚠️ Please enter a valid email address.");
      return;
    }
    if (!password || password.length < 6) {
      setLocalError("⚠️ Password must be at least 6 characters.");
      return;
    }
    if (role === "ngo" && !orgName.trim()) {
      setLocalError("⚠️ Please enter your Organization / NGO name.");
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    setIsRegistering(true);
    try {
      await register(
        {
          name: name.trim(),
          email: cleanEmail,
          password,
          role,
          phone: phone.trim() || undefined,
          org_name: orgName.trim() || undefined,
          address: address.trim() || undefined,
          language_pref: i18n.language || "en",
        },
        false
      );

      setSignupSuccessData({
        role,
        email: cleanEmail,
        name: name.trim(),
      });
      setPassword("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      let errMsg = msg;
      if (
        msg.toLowerCase().includes("already registered") ||
        msg.toLowerCase().includes("already exists")
      ) {
        errMsg = "⚠️ This email ID is already registered. Please switch to Sign In or use another email.";
      }
      setLocalError(errMsg);
    } finally {
      setIsRegistering(false);
    }
  };

  // Forgot Password Step 1: Request verification code
  const handleRequestResetCode = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);
    clearError();

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setLocalError("⚠️ Please enter a valid registered email address.");
      return;
    }

    setIsResetSubmitting(true);
    try {
      const res = await apiFetch<{ status: string; message: string; reset_code: string; email: string }>(
        "/auth/forgot-password",
        {
          method: "POST",
          body: { email: cleanEmail },
        }
      );
      setRecoveryEmail(cleanEmail);
      setResetStep(2);
      if (res.reset_code) {
        setResetCode(res.reset_code);
      }
      setLocalSuccess(`✅ Verification code generated for ${cleanEmail}!`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to generate reset code.");
    } finally {
      setIsResetSubmitting(false);
    }
  };

  // Forgot Password Step 2: Confirm new password
  const handleConfirmResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setLocalSuccess(null);
    clearError();

    const targetEmail = recoveryEmail.trim().toLowerCase();
    if (!targetEmail) {
      setLocalError("⚠️ No active recovery request found. Please request a new verification code.");
      setResetStep(1);
      return;
    }

    if (!resetCode.trim()) {
      setLocalError("⚠️ Please enter the 6-digit verification code.");
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setLocalError("⚠️ New password must be at least 6 characters long.");
      return;
    }

    setIsResetSubmitting(true);
    try {
      await apiFetch<{ status: string; message: string }>("/auth/reset-password", {
        method: "POST",
        body: {
          email: targetEmail,
          code: resetCode.trim(),
          new_password: newPassword,
        },
      });

      setLocalSuccess("🎉 Password reset successfully! Please sign in with your new password.");
      updateRouteParams(role, "signin");
      setEmail(targetEmail);
      setPassword("");
      setResetStep(1);
      setRecoveryEmail("");
      setResetCode("");
      setNewPassword("");
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Password reset failed.");
    } finally {
      setIsResetSubmitting(false);
    }
  };

  return (
    <div style={styles.container}>
      <div style={styles.card} className="modal-card-responsive">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
          <Link
            to="/"
            style={{
              textDecoration: "none",
              color: colors.primary,
              fontSize: "0.85rem",
              fontWeight: 700,
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
            }}
          >
            ← Back to Home
          </Link>
          <LanguageSwitcher />
        </div>

        {/* Optional Banner when an active session is already signed in */}
        {hasActiveRealSession && appUser && (
          <div
            style={{
              background: ROLE_ACCENTS[appUser.role]?.light || colors.primaryLight,
              border: `1px solid ${ROLE_ACCENTS[appUser.role]?.border || colors.primaryBorder}`,
              borderRadius: "10px",
              padding: "10px 12px",
              marginBottom: "1rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "8px",
              fontSize: "0.8rem",
            }}
          >
            <span style={{ color: colors.textDark }}>
              Signed in as <strong>{appUser.name}</strong> ({roleTitles[appUser.role]?.title || appUser.role})
            </span>
            <div style={{ display: "flex", gap: "6px" }}>
              <button
                type="button"
                onClick={() => navigate(`/${appUser.role}`)}
                style={{
                  background: ROLE_ACCENTS[appUser.role]?.main || colors.primary,
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "6px",
                  padding: "4px 10px",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Open Portal →
              </button>
              <button
                type="button"
                onClick={logout}
                style={{
                  background: "#ffffff",
                  color: colors.textMuted,
                  border: `1px solid ${colors.border}`,
                  borderRadius: "6px",
                  padding: "4px 8px",
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Sign Out
              </button>
            </div>
          </div>
        )}

        <div style={{ textAlign: "center", marginBottom: "1.25rem" }}>
          <div style={{ display: "inline-flex", justifyContent: "center", marginBottom: "8px" }}>
            <NourishNetLogo size={54} />
          </div>
          <h1 style={styles.title}>
            <span style={{ color: colors.textDark }}>Nourish</span>
            <span style={{ color: colors.primary }}>Net</span>
          </h1>
          <p style={styles.subtitle}>{t("common.subtitle")}</p>
        </div>

        {/* ROLE SELECTION TABS */}
        <div style={{ marginBottom: "1.15rem" }}>
          <label style={{ ...styles.label, display: "block", marginBottom: "6px" }}>
            Select Your Portal Role:
          </label>
          <div style={styles.roleGroup} role="tablist" aria-label={t("auth.selectRole", "Select your role")}>
            {(["donor", "ngo", "volunteer"] as const).map((r) => {
              const active = role === r;
              const acc = ROLE_ACCENTS[r];
              return (
                <button
                  key={r}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    updateRouteParams(r, mode);
                    setLocalError(null);
                    clearError();
                  }}
                  style={{
                    ...styles.roleBtn,
                    ...(active
                      ? {
                          borderColor: acc.main,
                          backgroundColor: acc.main,
                          color: "#ffffff",
                          boxShadow: shadows.sm,
                        }
                      : {}),
                  }}
                >
                  {r === "donor" && `🍲 ${t("auth.donorRole")}`}
                  {r === "ngo" && `🏢 ${t("auth.ngoRole")}`}
                  {r === "volunteer" && `🚗 ${t("auth.volunteerRole")}`}
                </button>
              );
            })}
          </div>
          <div
            style={{
              marginTop: "10px",
              fontSize: "0.82rem",
              color: roleAccent.text,
              textAlign: "left",
              background: roleAccent.light,
              padding: "10px 14px",
              borderRadius: "10px",
              border: `1px solid ${roleAccent.main}33`,
              lineHeight: 1.45,
            }}
          >
            {roleTitles[role].icon} <strong>{roleTitles[role].title}</strong>: {roleTitles[role].desc}
          </div>
        </div>

        {/* MODE TABS (Sign In / Sign Up) */}
        <div style={styles.modeTabs}>
          <button
            type="button"
            onClick={() => {
              updateRouteParams(role, "signin");
              setLocalError(null);
              clearError();
            }}
            style={{
              ...styles.modeTab,
              ...(mode === "signin" ? { ...styles.modeTabActive, color: roleAccent.main } : {}),
            }}
          >
            {t("auth.signIn")}
          </button>
          <button
            type="button"
            onClick={() => {
              updateRouteParams(role, "signup");
              setLocalError(null);
              clearError();
            }}
            style={{
              ...styles.modeTab,
              ...(mode === "signup" ? { ...styles.modeTabActive, color: roleAccent.main } : {}),
            }}
          >
            {t("auth.signUp")}
          </button>
        </div>

        {displayError && (
          <div style={styles.error}>
            <span>
              {displayError.startsWith("⚠️") || displayError.startsWith("🚫")
                ? displayError
                : `⚠️ ${displayError}`}
            </span>
            <button
              onClick={() => {
                setLocalError(null);
                clearError();
              }}
              style={styles.dismissBtn}
            >
              ✕
            </button>
          </div>
        )}

        {localSuccess && (
          <div
            style={{
              background: colors.primaryLight,
              border: `1px solid ${colors.primaryBorder}`,
              borderRadius: "8px",
              padding: "0.75rem 1rem",
              color: colors.primaryDark,
              fontSize: "0.85rem",
              fontWeight: 600,
              marginBottom: "1rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>{localSuccess}</span>
            <button
              onClick={() => setLocalSuccess(null)}
              style={{
                background: "none",
                border: "none",
                cursor: "pointer",
                color: colors.primaryDark,
                fontSize: "0.9rem",
              }}
            >
              ✕
            </button>
          </div>
        )}

        {/* SIGN IN FORM */}
        {mode === "signin" && (
          <form onSubmit={handleSignIn} style={styles.form}>
            <div
              style={{
                background: roleAccent.light,
                border: `1px solid ${roleAccent.border}`,
                borderRadius: "8px",
                padding: "7px 10px",
                fontSize: "0.8rem",
                color: roleAccent.text,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span>{roleTitles[role].icon}</span>
              <span>
                Signing in as: <strong>{roleTitles[role].title}</strong>
              </span>
            </div>

            {savedAccounts && savedAccounts.length > 0 && (
              <div style={{ marginTop: "0.25rem", marginBottom: "0.25rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                  <span style={{ fontSize: "0.76rem", fontWeight: 700, color: colors.textDark }}>
                    💾 Saved Accounts on this Device:
                  </span>
                  <span style={{ fontSize: "0.68rem", color: colors.textMuted }}>(Click to autofill)</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  {savedAccounts.slice(0, 3).map((acc) => (
                    <div
                      key={acc.email}
                      onClick={() => {
                        setEmail(acc.email);
                        updateRouteParams(acc.role, "signin");
                        setLocalSuccess(
                          `Loaded account for ${acc.name} (${roleTitles[acc.role]?.title || acc.role})`
                        );
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        background:
                          email.toLowerCase() === acc.email.toLowerCase()
                            ? colors.primaryLight
                            : colors.surfaceSubtle,
                        border: `1px solid ${
                          email.toLowerCase() === acc.email.toLowerCase()
                            ? colors.primary
                            : colors.border
                        }`,
                        borderRadius: "8px",
                        padding: "6px 10px",
                        cursor: "pointer",
                        fontSize: "0.8rem",
                        transition: "all 0.15s ease",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0, overflow: "hidden" }}>
                        <span>{roleTitles[acc.role]?.icon || "👤"}</span>
                        <div style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          <strong style={{ color: colors.textDark }}>{acc.name}</strong>
                          <span style={{ color: colors.textMuted, marginLeft: "6px", fontSize: "0.75rem" }}>
                            {acc.email}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSavedAccount(acc.email);
                        }}
                        title="Remove saved account"
                        style={{
                          background: "none",
                          border: "none",
                          color: colors.textLight,
                          cursor: "pointer",
                          fontSize: "0.75rem",
                          padding: "2px 6px",
                          flexShrink: 0,
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <label style={styles.label}>{t("auth.emailLabel")}</label>
            <input
              type="email"
              placeholder={t("auth.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={styles.input}
              disabled={isLoading}
              required
            />

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <label style={{ ...styles.label, marginBottom: 0 }}>{t("auth.passwordLabel")}</label>
              <button
                type="button"
                onClick={() => {
                  updateRouteParams(role, "forgot");
                  setLocalError(null);
                  setLocalSuccess(null);
                  setResetStep(1);
                }}
                style={{
                  background: "none",
                  border: "none",
                  color: roleAccent.main,
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                Forgot Password?
              </button>
            </div>
            <input
              type="password"
              placeholder={t("auth.passwordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={styles.input}
              disabled={isLoading}
              required
            />

            <button
              type="submit"
              style={{ ...styles.button, backgroundColor: roleAccent.main }}
              disabled={isLoading}
            >
              {isLoading ? t("auth.signingIn") : `Sign In as ${roleTitles[role].title}`}
            </button>

            <button
              type="button"
              onClick={() => {
                updateRouteParams(role, "signup");
                setLocalError(null);
              }}
              style={{ ...styles.linkBtn, color: roleAccent.text }}
            >
              Need an account? Sign up as {roleTitles[role].title}
            </button>
          </form>
        )}

        {/* FORGOT PASSWORD FORM */}
        {mode === "forgot" && (
          <div style={styles.form}>
            <div
              style={{
                background: colors.volunteerLight,
                border: `1px solid ${colors.volunteerBorder}`,
                borderRadius: "8px",
                padding: "8px 12px",
                fontSize: "0.82rem",
                color: colors.accentHover,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span>🔑</span>
              <span>
                Reset Password for: <strong>{roleTitles[role].title}</strong>
              </span>
            </div>

            {resetStep === 1 ? (
              <form onSubmit={handleRequestResetCode} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <p style={{ fontSize: "0.82rem", color: colors.textMuted, margin: 0, lineHeight: 1.4 }}>
                  Enter your registered email address to receive a secure 6-digit verification code.
                </p>

                <label style={styles.label}>{t("auth.emailLabel")}</label>
                <input
                  type="email"
                  placeholder={t("auth.emailPlaceholder")}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={styles.input}
                  disabled={isResetSubmitting}
                  required
                />

                <button
                  type="submit"
                  style={{ ...styles.button, backgroundColor: roleAccent.main }}
                  disabled={isResetSubmitting}
                >
                  {isResetSubmitting ? "Generating Code..." : "Get Reset Code →"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleConfirmResetPassword} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div
                  style={{
                    backgroundColor: colors.primaryLight,
                    border: `1px solid ${colors.primaryBorder}`,
                    borderRadius: "8px",
                    padding: "8px",
                    fontSize: "0.82rem",
                    color: colors.primaryDark,
                    textAlign: "center",
                    fontWeight: 600,
                  }}
                >
                  Verification code generated for <strong>{recoveryEmail || email}</strong>!
                </div>

                <label style={styles.label}>6-Digit Verification Code *</label>
                <input
                  type="text"
                  placeholder="e.g. 123456"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  style={{
                    ...styles.input,
                    fontSize: "1.1rem",
                    letterSpacing: "4px",
                    textAlign: "center",
                    fontWeight: 700,
                  }}
                  maxLength={6}
                  disabled={isResetSubmitting}
                  required
                />

                <label style={styles.label}>New Password * (Min 6 characters)</label>
                <input
                  type="password"
                  placeholder="Enter new strong password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  style={styles.input}
                  disabled={isResetSubmitting}
                  required
                />

                <button
                  type="submit"
                  style={{ ...styles.button, backgroundColor: colors.primary }}
                  disabled={isResetSubmitting}
                >
                  {isResetSubmitting ? "Updating Password..." : "Set New Password & Sign In →"}
                </button>

                <button
                  type="button"
                  onClick={() => setResetStep(1)}
                  style={{
                    background: "none",
                    border: "none",
                    color: colors.textMuted,
                    fontSize: "0.8rem",
                    cursor: "pointer",
                    marginTop: "2px",
                  }}
                >
                  Resend code or change email
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => {
                updateRouteParams(role, "signin");
                setLocalError(null);
                setLocalSuccess(null);
                setResetStep(1);
              }}
              style={{ ...styles.linkBtn, color: roleAccent.text }}
            >
              ← Back to Sign In
            </button>
          </div>
        )}

        {/* SIGN UP FORM */}
        {mode === "signup" && (
          <form onSubmit={handleSignUp} style={styles.form}>
            <div
              style={{
                background: roleAccent.light,
                border: `1px solid ${roleAccent.border}`,
                borderRadius: "8px",
                padding: "7px 10px",
                fontSize: "0.8rem",
                color: roleAccent.text,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span>{roleTitles[role].icon}</span>
              <span>
                Creating account as: <strong>{roleTitles[role].title}</strong>
              </span>
            </div>

            <label style={styles.label}>
              {role === "ngo" ? "Contact Person / Representative Name *" : t("auth.yourName")}
            </label>
            <input
              type="text"
              placeholder={role === "ngo" ? "e.g. Sarah Jenkins (Coordinator)" : t("auth.namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={styles.input}
              required
            />

            <label style={styles.label}>{t("auth.emailLabel")}</label>
            <input
              type="email"
              placeholder={t("auth.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={styles.input}
              disabled={isLoading || isRegistering}
              required
            />

            <label style={styles.label}>{t("auth.passwordLabel")}</label>
            <input
              type="password"
              placeholder={t("auth.passwordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={styles.input}
              disabled={isLoading || isRegistering}
              required
            />

            {(role === "ngo" || role === "donor") && (
              <>
                <label style={styles.label}>
                  {role === "ngo" ? "Organization / NGO Name *" : t("auth.orgLabel")}
                </label>
                <input
                  type="text"
                  placeholder={role === "ngo" ? "e.g. Care & Share Shelter" : t("auth.orgPlaceholder")}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  style={styles.input}
                  disabled={isLoading || isRegistering}
                  required={role === "ngo"}
                />
              </>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              <div>
                <label style={styles.label}>{t("auth.phoneOptional")}</label>
                <input
                  type="tel"
                  placeholder={t("auth.phoneOptionalPlaceholder")}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  style={styles.input}
                  disabled={isLoading || isRegistering}
                />
              </div>
              <div>
                <label style={styles.label}>{t("auth.addressLabel")}</label>
                <input
                  type="text"
                  placeholder={t("auth.addressPlaceholder")}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  style={styles.input}
                  disabled={isLoading || isRegistering}
                />
              </div>
            </div>

            <button
              type="submit"
              style={{
                ...styles.button,
                backgroundColor: roleAccent.main,
                opacity: isLoading || isRegistering ? 0.8 : 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
              }}
              disabled={isLoading || isRegistering}
            >
              {(isLoading || isRegistering) && (
                <span
                  style={{
                    width: "16px",
                    height: "16px",
                    border: "2px solid #ffffff",
                    borderTopColor: "transparent",
                    borderRadius: "50%",
                    display: "inline-block",
                    animation: "spin 0.8s linear infinite",
                  }}
                />
              )}
              <span>
                {isRegistering || isLoading
                  ? "⚡ Creating Account..."
                  : `Sign Up as ${roleTitles[role].title}`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                updateRouteParams(role, "signin");
                setLocalError(null);
              }}
              style={{ ...styles.linkBtn, color: roleAccent.text }}
            >
              {t("auth.haveAccount")}
            </button>
          </form>
        )}

        <div
          style={{
            marginTop: "1.25rem",
            paddingTop: "0.85rem",
            borderTop: `1px solid ${colors.border}`,
            textAlign: "center",
            fontSize: "0.75rem",
            color: colors.textMuted,
          }}
        >
          ✨ NourishNet • Created by <strong style={{ color: colors.primary }}>Vishnu</strong>
        </div>
      </div>

      {/* CELEBRATION / ACCOUNT CREATED SUCCESS POPUP MODAL */}
      {signupSuccessData && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(20, 34, 27, 0.72)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1200,
            padding: "1rem",
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSignupSuccessData(null);
            }
          }}
        >
          <div
            style={{
              backgroundColor: "#ffffff",
              borderRadius: "24px",
              padding: "2.5rem 2rem",
              maxWidth: "460px",
              width: "100%",
              textAlign: "center",
              boxShadow: shadows.xl,
              position: "relative",
              border: `2px solid ${colors.primaryBorder}`,
            }}
          >
            <button
              onClick={() => setSignupSuccessData(null)}
              style={{
                position: "absolute",
                top: "16px",
                right: "16px",
                background: colors.surfaceMuted,
                border: "none",
                borderRadius: "50%",
                width: "34px",
                height: "34px",
                cursor: "pointer",
                fontSize: "1.1rem",
                color: colors.textMuted,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                lineHeight: 1,
              }}
              title="Close"
            >
              ✕
            </button>

            <div
              style={{
                width: "80px",
                height: "80px",
                borderRadius: "50%",
                backgroundColor: colors.primaryLight,
                color: colors.primary,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "2.75rem",
                margin: "0 auto 1.25rem",
                boxShadow: `0 0 0 10px ${colors.surfaceSubtle}`,
              }}
            >
              🎉
            </div>

            <h2
              style={{
                fontSize: "1.55rem",
                fontWeight: 800,
                fontFamily: fonts.display,
                color: colors.textDark,
                margin: "0 0 0.5rem",
              }}
            >
              Account Successfully Created!
            </h2>

            <p style={{ fontSize: "0.95rem", color: colors.textMuted, lineHeight: 1.5, margin: "0 0 1.25rem" }}>
              Welcome to NourishNet, <strong>{signupSuccessData.name}</strong>! Your account has been registered. Please sign in to open your portal.
            </p>

            <div
              style={{
                backgroundColor: colors.surfaceSubtle,
                border: `1px solid ${colors.border}`,
                borderRadius: "14px",
                padding: "1rem",
                marginBottom: "1.5rem",
                textAlign: "left",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem", fontSize: "0.85rem" }}>
                <span style={{ color: colors.textMuted }}>Registered Role:</span>
                <span
                  style={{
                    fontWeight: 700,
                    color: ROLE_ACCENTS[signupSuccessData.role]?.main || colors.primary,
                    backgroundColor: ROLE_ACCENTS[signupSuccessData.role]?.light || colors.primaryLight,
                    padding: "2px 8px",
                    borderRadius: "6px",
                  }}
                >
                  {signupSuccessData.role === "donor" && "🍲 Food Donor"}
                  {signupSuccessData.role === "ngo" && "🏢 NGO & Shelter"}
                  {signupSuccessData.role === "volunteer" && "🚗 Volunteer Courier"}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.5rem", fontSize: "0.85rem" }}>
                <span style={{ color: colors.textMuted }}>Email ID:</span>
                <span style={{ fontWeight: 600, color: colors.textDark }}>{signupSuccessData.email}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.85rem" }}>
                <span style={{ color: colors.textMuted }}>Status:</span>
                <span style={{ fontWeight: 700, color: colors.primary }}>● Ready to Sign In</span>
              </div>
            </div>

            <button
              onClick={() => {
                const targetEmail = signupSuccessData.email;
                const targetRole = signupSuccessData.role;
                setSignupSuccessData(null);
                setEmail(targetEmail);
                updateRouteParams(targetRole, "signin");
                setLocalSuccess("Account created! Enter your password to sign in.");
              }}
              style={{
                width: "100%",
                padding: "0.9rem",
                borderRadius: "12px",
                border: "none",
                backgroundColor: ROLE_ACCENTS[signupSuccessData.role]?.main || colors.primary,
                color: "#ffffff",
                fontSize: "1rem",
                fontWeight: 700,
                cursor: "pointer",
                boxShadow: shadows.md,
              }}
            >
              👉 Proceed to Sign In →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    minHeight: "100vh",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceSubtle,
    padding: "1rem",
    fontFamily: fonts.body,
  },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: "18px",
    boxShadow: "0 12px 32px -6px rgba(20, 34, 27, 0.09), 0 3px 8px -2px rgba(20, 34, 27, 0.04)",
    padding: "clamp(1.35rem, 3.5vw, 2.2rem)",
    width: "100%",
    maxWidth: "500px",
    border: `1px solid ${colors.border}`,
    boxSizing: "border-box",
  },
  title: {
    fontSize: "1.8rem",
    fontWeight: 800,
    fontFamily: fonts.brand,
    color: colors.primary,
    letterSpacing: "-0.025em",
    margin: "0 0 0.25rem 0",
  },
  subtitle: {
    fontSize: "0.86rem",
    color: colors.textMuted,
    margin: 0,
  },
  modeTabs: {
    display: "flex",
    background: "#f3f1ec",
    padding: "4px",
    borderRadius: "999px",
    border: `1px solid ${colors.border}`,
    marginBottom: "1.25rem",
    gap: "4px",
  },
  modeTab: {
    flex: 1,
    padding: "9px 12px",
    minHeight: "42px",
    border: "none",
    background: "transparent",
    borderRadius: "999px",
    fontFamily: fonts.display,
    fontWeight: 700,
    fontSize: "0.86rem",
    color: colors.textMuted,
    cursor: "pointer",
    transition: "all 0.2s",
  },
  modeTabActive: {
    background: "#ffffff",
    color: colors.primary,
    boxShadow: shadows.sm,
  },
  form: {
    display: "flex",
    flexDirection: "column",
    gap: "0.75rem",
  },
  label: {
    fontSize: "0.8rem",
    fontWeight: 700,
    color: colors.textDark,
    marginBottom: "-0.35rem",
  },
  input: {
    padding: "0.75rem 1rem",
    minHeight: "46px",
    borderRadius: "10px",
    border: "1px solid #d4d0c7",
    fontSize: "max(1rem, 1em)",
    outline: "none",
    transition: "border-color 0.2s, box-shadow 0.2s",
    width: "100%",
    boxSizing: "border-box",
    backgroundColor: "#faf8f4",
  },
  button: {
    padding: "0.85rem",
    borderRadius: "10px",
    border: "none",
    backgroundColor: colors.primary,
    color: "#ffffff",
    fontSize: "1rem",
    fontWeight: 700,
    cursor: "pointer",
    marginTop: "0.25rem",
    boxShadow: shadows.md,
  },
  linkBtn: {
    background: "none",
    border: "none",
    color: colors.primaryDark,
    fontSize: "0.82rem",
    fontWeight: 600,
    cursor: "pointer",
    textAlign: "center",
    padding: "4px",
    marginTop: "2px",
  },
  roleGroup: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr 1fr",
    gap: "0.55rem",
    padding: "5px",
    backgroundColor: "#f3f1ec",
    borderRadius: "12px",
    border: `1px solid ${colors.border}`,
  },
  roleBtn: {
    padding: "0.65rem 0.5rem",
    minHeight: "44px",
    borderRadius: "9px",
    border: "1px solid transparent",
    backgroundColor: "transparent",
    color: colors.textMuted,
    fontFamily: fonts.display,
    fontSize: "0.82rem",
    fontWeight: 700,
    cursor: "pointer",
    textAlign: "center",
    transition: "all 0.16s ease",
  },
  roleBtnActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
    color: colors.primaryDark,
  },
  error: {
    backgroundColor: colors.dangerLight,
    border: "1px solid #fecaca",
    color: "#b91c1c",
    padding: "0.65rem 0.85rem",
    borderRadius: "8px",
    fontSize: "0.82rem",
    marginBottom: "1rem",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
  },
  dismissBtn: {
    background: "none",
    border: "none",
    color: "#b91c1c",
    cursor: "pointer",
    fontWeight: 700,
  },
};
