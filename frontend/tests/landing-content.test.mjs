import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const landingContent = JSON.parse(
  readFileSync(new URL("../src/pages/landing-content.json", import.meta.url), "utf8"),
);
const english = JSON.parse(
  readFileSync(new URL("../src/locales/en.json", import.meta.url), "utf8"),
);
const landingPage = readFileSync(
  new URL("../src/pages/LandingPage.tsx", import.meta.url),
  "utf8",
);
const loginPage = readFileSync(
  new URL("../src/pages/LoginPage.tsx", import.meta.url),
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

  for (const key of contentKeys) {
    const [namespace, translationKey] = key.split(".");
    assert.ok(
      namespace in english && translationKey in english[namespace],
      `Missing translation: ${key}`,
    );
  }
});

test("community gallery is presented as illustrative, not measured impact", () => {
  assert.equal(landingContent.useCases.length, 4);
  assert.match(english.landing.impactShowcaseSubtitle, /illustrative/i);
  assert.match(english.landing.impactShowcaseSubtitle, /not measured/i);
  assert.equal("impactMetrics" in landingContent, false);
});

test("landing and login pages do not offer demo-login shortcuts", () => {
  const source = `${landingPage}\n${loginPage}`;
  assert.doesNotMatch(source, /handleQuickDemo|quickDemoLogin|Instant Evaluation Shortcuts|Demo Donor/i);
});
