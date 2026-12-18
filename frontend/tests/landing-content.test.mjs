import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const landingContent = JSON.parse(
  readFileSync(new URL("../src/pages/landing-content.json", import.meta.url), "utf8"),
);
const english = JSON.parse(
  readFileSync(new URL("../src/locales/en.json", import.meta.url), "utf8"),
);
const tamil = JSON.parse(
  readFileSync(new URL("../src/locales/ta.json", import.meta.url), "utf8"),
);
const hindi = JSON.parse(
  readFileSync(new URL("../src/locales/hi.json", import.meta.url), "utf8"),
);
const kannada = JSON.parse(
  readFileSync(new URL("../src/locales/kn.json", import.meta.url), "utf8"),
);
const landingPage = readFileSync(
  new URL("../src/pages/LandingPage.tsx", import.meta.url),
  "utf8",
);
const loginPage = readFileSync(
  new URL("../src/pages/LoginPage.tsx", import.meta.url),
  "utf8",
);
const publicSurplusMap = readFileSync(
  new URL("../src/components/Map/PublicSurplusMap.tsx", import.meta.url),
  "utf8",
);
const ngoDashboard = readFileSync(
  new URL("../src/pages/ngo/NGODashboard.tsx", import.meta.url),
  "utf8",
);
const volunteerDashboard = readFileSync(
  new URL("../src/pages/volunteer/VolunteerDashboard.tsx", import.meta.url),
  "utf8",
);

test("role cards link to the supported role-specific sign-up and sign-in routes", () => {
  assert.deepEqual(
    landingContent.roles.map(({ role }) => role),
    ["donor", "ngo", "volunteer"],
  );

  for (const role of landingContent.roles) {
    assert.equal(role.signUpPath, `/login?mode=signup&role=${role.role}`);
    assert.equal(role.signInPath, `/login?mode=signin&role=${role.role}`);
    assert.ok(role.imageAlt.trim());
  }
});

test("landing content references keys present in the translation catalog", () => {
  const contentKeys = [
    ...landingContent.roles.flatMap((role) => [
      role.labelKey,
      role.titleKey,
      role.descriptionKey,
      role.actionKey,
    ]),
    ...landingContent.steps.flatMap((step) => [step.titleKey, step.descriptionKey]),
    ...landingContent.useCases.flatMap((useCase) => [
      useCase.titleKey,
      useCase.descriptionKey,
    ]),
  ];

  const locales = [
    ["en", english],
    ["ta", tamil],
    ["hi", hindi],
    ["kn", kannada],
  ];

  for (const [lang, catalog] of locales) {
    for (const key of contentKeys) {
      const [namespace, translationKey] = key.split(".");
      assert.ok(
        namespace in catalog && translationKey in catalog[namespace],
        `Missing ${lang} translation: ${key}`,
      );
    }
  }
});

test("landing page exposes live map preview, counters, and food-safety showcase without disclaimers", () => {
  assert.equal(landingContent.useCases.length, 4);
  assert.doesNotMatch(english.landing.impactShowcaseSubtitle, /illustrative|not measured/i);
  assert.ok(
    landingContent.useCases.some((u) => u.titleKey === "landing.gallerySafety"),
  );
  assert.ok(landingPage.includes("PublicSurplusMap"));
  assert.ok(landingPage.includes("/donations/public-preview"));
  assert.ok(landingPage.includes("/donations/public-stats"));
  assert.equal("impactMetrics" in landingContent, false);
});

test("landing and login pages do not offer demo-login shortcuts", () => {
  const source = `${landingPage}\n${loginPage}`;
  assert.doesNotMatch(source, /handleQuickDemo|quickDemoLogin|Instant Evaluation Shortcuts|Demo Donor/i);
});

test("landing page renders exact database stats and public surplus map filters expired pins with empty-state invite", () => {
  for (const field of [
    "meals_rescued",
    "kg_saved",
    "available_now",
    "active_ngos",
    "active_volunteers",
  ]) {
    assert.ok(
      landingPage.includes(`stats.${field}.toLocaleString()`),
      `LandingPage should render raw ${field}.toLocaleString() without fabricated minimums`,
    );
  }

  assert.match(publicSurplusMap, /const visiblePins = useMemo/);
  assert.match(
    publicSurplusMap,
    /p\.status === "available" && formatExpiryCountdown\(p\.expiry_time\)\.expired/,
  );
  assert.match(
    publicSurplusMap,
    /className="public-map-empty-overlay"[\s\S]*?<Link to="\/login\?mode=signup&role=donor"/,
  );
});

test("NGO and Volunteer pickup flows enforce 4-digit handoff PIN via has_handoff_pin without leaking PIN in volunteer WhatsApp links", () => {
  for (const [name, source] of [
    ["NGODashboard", ngoDashboard],
    ["VolunteerDashboard", volunteerDashboard],
  ]) {
    assert.match(
      source,
      /has_handoff_pin\s*\?\?\s*claim\.handoff_pin/,
      `${name} should check has_handoff_pin ?? claim.handoff_pin`,
    );
    assert.match(
      source,
      /verify_pin:\s*true/,
      `${name} should send verify_pin: true when confirming picked_up`,
    );
  }

  const volunteerWhatsappMatch = volunteerDashboard.match(
    /buildWhatsAppHandoffUrl\(\{[\s\S]*?\}\)/,
  );
  assert.ok(volunteerWhatsappMatch, "VolunteerDashboard should call buildWhatsAppHandoffUrl");
  assert.doesNotMatch(
    volunteerWhatsappMatch[0],
    /handoffPin|handoff_pin/,
    "VolunteerDashboard WhatsApp handoff link must not leak handoff_pin",
  );
});
