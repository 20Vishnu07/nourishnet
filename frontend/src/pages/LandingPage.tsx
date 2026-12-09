import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { useAuth } from "../contexts/AuthContext";
import content from "./landing-content.json";
import "./LandingPage.css";

export default function LandingPage() {
  const { t } = useTranslation();
  const { appUser } = useAuth();

  return (
    <div className="landing-page" id="top">
      <a className="landing-skip-link" href="#main-content">
        {t("landing.skipToContent")}
      </a>

      <header className="landing-header">
        <div className="landing-header__inner">
          <Link className="landing-brand" to="/" aria-label={`${t("common.appName")} home`}>
            <span className="landing-brand__mark" aria-hidden="true">
              🌱
            </span>
            <span className="landing-brand__copy">
              <span className="landing-brand__name">{t("common.appName")}</span>
              <span className="landing-brand__tagline">{t("landing.brandTagline")}</span>
            </span>
          </Link>

          <nav className="landing-nav" aria-label={t("landing.navLabel")}>
            <a href="#roles">{t("landing.navRoles")}</a>
            <a href="#how-it-works">{t("landing.navProcess")}</a>
            <a href="#community">{t("landing.navExamples")}</a>
          </nav>

          <div className="landing-header__actions">
            <LanguageSwitcher />
            <Link
              className="landing-button landing-button--quiet"
              to={appUser ? "/dashboard" : content.defaultSignInPath}
            >
              {appUser ? t("landing.dashboard") : t("auth.signIn")}
            </Link>
            <Link
              className="landing-button landing-button--primary landing-header__create"
              to={appUser ? "/dashboard" : content.defaultSignUpPath}
            >
              {appUser ? t("landing.openDashboard") : t("auth.signUp")}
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
                  to={appUser ? "/dashboard" : content.defaultSignUpPath}
                >
                  {appUser ? t("landing.goToDashboard") : t("landing.donateFoodBtn")}
                </Link>
                <a className="landing-button landing-button--outline landing-button--large" href="#roles">
                  {t("landing.rolesTitle")}
                </a>
              </div>
              <ul className="landing-role-links" aria-label={t("landing.signUpByRole")}>
                {content.roles.map((role) => (
                  <li key={role.role}>
                    <Link to={appUser ? "/dashboard" : role.signUpPath}>
                      <span aria-hidden="true">{role.icon}</span>
                      {t(role.labelKey)}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="landing-hero__visual">
              <img
                className="landing-hero__image"
                src={content.heroImage.src}
                alt={content.heroImage.alt}
              />
              <div className="landing-hero-card">
                <span className="landing-hero-card__icon" aria-hidden="true">
                  ↗
                </span>
                <div>
                  <strong>{t("landing.liveCoordination")}</strong>
                  <p>{t("landing.liveCoordinationDesc")}</p>
                </div>
              </div>
              <p className="landing-hero-caption">
                <span aria-hidden="true">🥗</span>
                {t("landing.heroCaption")}
              </p>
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
                      to={appUser ? "/dashboard" : role.signUpPath}
                    >
                      {t(role.actionKey)}
                    </Link>
                    {!appUser && (
                      <Link
                        className="landing-button landing-button--outline"
                        to={role.signInPath}
                      >
                        {t("auth.signIn")} · {t(role.labelKey)}
                      </Link>
                    )}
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
        </section>

        <section className="landing-cta" aria-labelledby="cta-title">
          <div className="landing-cta__inner">
            <p className="landing-section__eyebrow">{t("landing.ctaEyebrow")}</p>
            <h2 id="cta-title">{t("landing.ctaTitle")}</h2>
            <p>{t("landing.ctaSubtitle")}</p>
            <Link
              className="landing-button landing-button--light landing-button--large"
              to={appUser ? "/dashboard" : content.defaultSignUpPath}
            >
              {appUser ? t("landing.goToDashboard") : t("landing.ctaAction")}
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer__inner">
          <div>
            <Link className="landing-brand landing-brand--footer" to="/">
              <span className="landing-brand__mark" aria-hidden="true">
                🌱
              </span>
              <span className="landing-brand__copy">
                <span className="landing-brand__name">{t("common.appName")}</span>
                <span className="landing-brand__tagline">{t("landing.footerTagline")}</span>
              </span>
            </Link>
          </div>
          <div className="landing-footer__meta">
            <a href="mailto:contact@nourishnet.me">contact@nourishnet.me</a>
            <span>© {new Date().getFullYear()} NourishNet</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
