import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "../components/LanguageSwitcher";
import NourishNetLogo from "../components/NourishNetLogo";
import PublicSurplusMap, { type PublicSurplusPin } from "../components/Map/PublicSurplusMap";
import { apiFetch } from "../config/api";
import content from "./landing-content.json";
import "./LandingPage.css";

interface PublicStats {
  meals_rescued: number;
  kg_saved: number;
  available_now: number;
  active_ngos: number;
  active_volunteers: number;
  partner_kitchens: number;
  total_donations: number;
}

export default function LandingPage() {
  const { t } = useTranslation();
  const [publicPins, setPublicPins] = useState<PublicSurplusPin[]>([]);
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [loadingLive, setLoadingLive] = useState(true);

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const loadPublicLive = (allowRetry: boolean) => {
      Promise.allSettled([
        apiFetch<PublicSurplusPin[]>("/donations/public-preview"),
        apiFetch<PublicStats>("/donations/public-stats"),
      ])
        .then(([pinsRes, statsRes]) => {
          if (!active) return;
          const pinsOk = pinsRes.status === "fulfilled" && Array.isArray(pinsRes.value);
          const statsOk = statsRes.status === "fulfilled" && Boolean(statsRes.value);
          if (pinsOk) {
            setPublicPins(pinsRes.value);
          }
          if (statsOk) {
            setStats(statsRes.value);
          }
          if (allowRetry && (!pinsOk || !statsOk)) {
            retryTimer = setTimeout(() => {
              if (active) loadPublicLive(false);
            }, 4500);
          }
        })
        .finally(() => {
          if (active) setLoadingLive(false);
        });
    };

    loadPublicLive(true);

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  return (
    <div className="landing-page" id="top">
      <a className="landing-skip-link" href="#main-content">
        {t("landing.skipToContent")}
      </a>

      <header className="landing-header">
        <div className="landing-header__inner">
          <Link className="landing-brand" to="/" aria-label={`${t("common.appName")} home`}>
            <span className="landing-brand__mark" aria-hidden="true">
              <NourishNetLogo size={42} />
            </span>
            <span className="landing-brand__copy">
              <span className="landing-brand__name">
                Nourish<span className="landing-brand__accent">Net</span>
              </span>
              <span className="landing-brand__tagline">{t("landing.brandTagline")}</span>
            </span>
          </Link>

          <nav className="landing-nav" aria-label={t("landing.navLabel")}>
            <a href="#live-map">{t("landing.navLiveMap", "Live Map")}</a>
            <a href="#roles">{t("landing.navRoles")}</a>
            <a href="#how-it-works">{t("landing.navProcess")}</a>
            <a href="#community">{t("landing.navExamples")}</a>
          </nav>

          <div className="landing-header__actions">
            <LanguageSwitcher />
            <Link
              className="landing-button landing-button--quiet"
              to={content.defaultSignInPath}
            >
              {t("auth.signIn")}
            </Link>
            <Link
              className="landing-button landing-button--primary landing-header__create"
              to={content.defaultSignUpPath}
            >
              {t("auth.signUp")}
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero__inner">
            <div className="landing-hero__copy">
              <p className="landing-eyebrow">
                <span className="landing-eyebrow__dot" aria-hidden="true" />
                {t("landing.badge")}
              </p>
              <h1 id="landing-title">{t("landing.heroTitle")}</h1>
              <p className="landing-hero__description">{t("landing.heroSubtitle")}</p>
              <div className="landing-hero__actions">
                <Link
                  className="landing-button landing-button--primary landing-button--large"
                  to={content.defaultSignUpPath}
                >
                  {t("landing.donateFoodBtn")}
                </Link>
                <a className="landing-hero__secondary-link" href="#live-map">
                  {t("landing.navLiveMap", "View Live Surplus Map")} ↓
                </a>
              </div>
              <p className="landing-hero__join-line">
                {t("landing.joinNgoOrVolunteerPrompt", "Are you an NGO or Volunteer?")}{" "}
                <a href="#roles">{t("landing.joinNgoOrVolunteerLink", "Join here")}</a>
                {" · "}
                <Link to="/login?mode=signup&role=ngo">{t("auth.ngoRole")}</Link>
                {" · "}
                <Link to="/login?mode=signup&role=volunteer">{t("auth.volunteerRole")}</Link>
              </p>

              <div className="landing-hero-trust-strip" aria-label={t("landing.safetyBadge3Title", "Food safety guardrails")}>
                <div className="landing-trust-pill-card">
                  <span className="landing-trust-pill-card__eyebrow">🔐 {t("landing.safetyBadge1Title", "4-Digit Handoff PIN")}</span>
                  <p>{t("landing.safetyBadge1Desc", "Every pickup uses a live 4-digit verification OTP between donor and volunteer.")}</p>
                </div>
                <div className="landing-trust-pill-card">
                  <span className="landing-trust-pill-card__eyebrow">🌡️ {t("landing.safetyBadge2Title", "Freshness & Diet Tags")}</span>
                  <p>{t("landing.safetyBadge2Desc", "Cooked, raw, veg/non-veg status and expiry timers shown on every post.")}</p>
                </div>
              </div>
            </div>

            <div className="landing-hero__visual landing-hero__visual--live" id="live-map" aria-labelledby="live-map-title">
              <div
                className="landing-metrics-bar"
                aria-label={t("landing.liveCountersTitle", "Live Community Rescue Stats")}
              >
                <div className="landing-metric-tile">
                  <span className="landing-metric-tile__label">{t("landing.statMealsRescued", "Meals Rescued")}</span>
                  <strong className="landing-metric-tile__value">{stats ? stats.meals_rescued.toLocaleString() : "—"}</strong>
                </div>
                <div className="landing-metric-tile">
                  <span className="landing-metric-tile__label">{t("landing.statKgSaved", "Kg Food Saved")}</span>
                  <strong className="landing-metric-tile__value landing-metric-tile__value--primary">{stats ? stats.kg_saved.toLocaleString() : "—"}</strong>
                </div>
                <div className="landing-metric-tile">
                  <span className="landing-metric-tile__label">{t("landing.statAvailableNow", "Live Drops Now")}</span>
                  <strong className="landing-metric-tile__value">{stats ? stats.available_now.toLocaleString() : "—"}</strong>
                </div>
                <div className="landing-metric-tile">
                  <span className="landing-metric-tile__label">{t("landing.statActiveNgos", "Partner NGOs")}</span>
                  <strong className="landing-metric-tile__value landing-metric-tile__value--ngo">{stats ? stats.active_ngos.toLocaleString() : "—"}</strong>
                </div>
                <div className="landing-metric-tile">
                  <span className="landing-metric-tile__label">{t("landing.statActiveVolunteers", "Active Volunteers")}</span>
                  <strong className="landing-metric-tile__value landing-metric-tile__value--volunteer">{stats ? stats.active_volunteers.toLocaleString() : "—"}</strong>
                </div>
              </div>

              <div className="landing-hero-map-frame">
                <div className="landing-hero-map-frame__header">
                  <div>
                    <span className="landing-hero-map-frame__badge">{t("landing.liveMapEyebrow", "Live surplus radar")}</span>
                    <h2 id="live-map-title" className="landing-hero-map-frame__title">
                      {t("landing.liveMapTitle", "See Active Surplus & Rescues Right Now")}
                    </h2>
                  </div>
                  <span className="landing-hero-map-frame__pill">
                    {t("landing.liveCoordination", "Live coordination")}
                  </span>
                </div>
                <PublicSurplusMap pins={publicPins} loading={loadingLive} />
                <p className="landing-hero-map-frame__note">
                  {t(
                    "landing.liveMapSubtitle",
                    "Browse live food drops and completed community rescues across your city before creating an account."
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-section landing-roles" id="roles" aria-labelledby="roles-title">
          <header className="landing-section__heading">
            <p className="landing-section__eyebrow">{t("landing.rolesEyebrow")}</p>
            <h2 id="roles-title">{t("landing.rolesTitle")}</h2>
            <p>{t("landing.rolesSubtitle")}</p>
          </header>

          <div className="landing-role-grid">
            {content.roles.map((role) => (
              <article className={`landing-role-card landing-role-card--${role.role}`} key={role.role}>
                <div className="landing-role-card__media">
                  <img src={role.image} alt={role.imageAlt} loading="lazy" decoding="async" />
                  <span className="landing-role-card__badge">
                    <span aria-hidden="true">{role.icon}</span>
                    {t(role.labelKey)}
                  </span>
                </div>
                <div className="landing-role-card__body">
                  <h3>{t(role.titleKey)}</h3>
                  <p>{t(role.descriptionKey)}</p>
                  <div className="landing-role-card__actions">
                    <Link
                      className="landing-button landing-button--primary"
                      to={role.signUpPath}
                    >
                      {t(role.actionKey)}
                    </Link>
                    <Link
                      className="landing-button landing-button--outline"
                      to={role.signInPath}
                    >
                      {t("auth.signIn")} · {t(role.labelKey)}
                    </Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section
          className="landing-section landing-process"
          id="how-it-works"
          aria-labelledby="process-title"
        >
          <header className="landing-section__heading">
            <p className="landing-section__eyebrow">{t("landing.processEyebrow")}</p>
            <h2 id="process-title">{t("landing.howItWorksTitle")}</h2>
            <p>{t("landing.howItWorksSubtitle")}</p>
          </header>

          <ol className="landing-step-grid">
            {content.steps.map((step) => (
              <li className="landing-step-card" key={step.number}>
                <span className="landing-step-card__number" aria-hidden="true">
                  {String(step.number).padStart(2, "0")}
                </span>
                <span className="landing-step-card__icon" aria-hidden="true">
                  {step.icon}
                </span>
                <h3>{t(step.titleKey)}</h3>
                <p>{t(step.descriptionKey)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="landing-section landing-use-cases" id="community" aria-labelledby="community-title">
          <header className="landing-section__heading">
            <p className="landing-section__eyebrow">{t("landing.examplesEyebrow")}</p>
            <h2 id="community-title">{t("landing.impactShowcaseTitle")}</h2>
            <p>{t("landing.impactShowcaseSubtitle")}</p>
          </header>

          <div className="landing-use-case-grid">
            {content.useCases.map((useCase) => (
              <article className="landing-use-case" key={useCase.titleKey}>
                <img src={useCase.image} alt={useCase.imageAlt} loading="lazy" decoding="async" />
                <div className="landing-use-case__copy">
                  <h3>{t(useCase.titleKey)}</h3>
                  <p>{t(useCase.descriptionKey)}</p>
                </div>
              </article>
            ))}
          </div>

          <div className="landing-safety-strip">
            <div className="landing-safety-pill">
              <span aria-hidden="true">🥗</span>
              <div>
                <strong>{t("landing.trustFreshnessTitle", "Freshness & Storage Tags")}</strong>
                <p>
                  {t(
                    "landing.trustFreshnessDesc",
                    "Every drop marks Cooked/Raw/Packaged, Veg/Non-Veg/Vegan, and Hot/Chilled/Ambient status."
                  )}
                </p>
              </div>
            </div>
            <div className="landing-safety-pill">
              <span aria-hidden="true">🔐</span>
              <div>
                <strong>{t("landing.trustPinTitle", "4-Digit Pickup Handoff PIN")}</strong>
                <p>
                  {t(
                    "landing.trustPinDesc",
                    "Each claim generates a 4-digit OTP so donors confirm food goes to the verified courier."
                  )}
                </p>
              </div>
            </div>
            <div className="landing-safety-pill">
              <span aria-hidden="true">💬</span>
              <div>
                <strong>{t("landing.trustWhatsappTitle", "Instant WhatsApp Alerts")}</strong>
                <p>
                  {t(
                    "landing.trustWhatsappDesc",
                    "One-tap Click-to-WhatsApp handoffs share the map pin, portions, and PIN in seconds."
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-cta" aria-labelledby="cta-title">
          <div className="landing-cta__inner">
            <p className="landing-section__eyebrow">{t("landing.ctaEyebrow")}</p>
            <h2 id="cta-title">{t("landing.ctaTitle")}</h2>
            <p>{t("landing.ctaSubtitle")}</p>
            <Link
              className="landing-button landing-button--light landing-button--large"
              to={content.defaultSignUpPath}
            >
              {t("landing.ctaAction")}
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer__inner">
          <div>
            <Link className="landing-brand landing-brand--footer" to="/">
              <span className="landing-brand__mark" aria-hidden="true">
                <NourishNetLogo size={40} />
              </span>
              <span className="landing-brand__copy">
                <span className="landing-brand__name">
                  Nourish<span className="landing-brand__accent">Net</span>
                </span>
                <span className="landing-brand__tagline">{t("landing.footerTagline")}</span>
              </span>
            </Link>
          </div>
          <div className="landing-footer__meta">
            <a
              className="landing-creator-badge"
              href="https://github.com/20Vishnu07/nourishnet"
              target="_blank"
              rel="noopener noreferrer"
            >
              ✨ Created by <strong>Vishnu</strong>
            </a>
            <a href="mailto:contact@nourishnet.me">contact@nourishnet.me</a>
            <span>© {new Date().getFullYear()} NourishNet • Built by Vishnu</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
