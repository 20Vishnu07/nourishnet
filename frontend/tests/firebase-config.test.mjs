import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const firebaseConfig = readFileSync(
  new URL("../src/config/firebase.ts", import.meta.url),
  "utf8",
);
const authContext = readFileSync(
  new URL("../src/contexts/AuthContext.tsx", import.meta.url),
  "utf8",
);
const loginPage = readFileSync(
  new URL("../src/pages/LoginPage.tsx", import.meta.url),
  "utf8",
);

test("missing Firebase configuration leaves public routes loadable and auth fail-closed", () => {
  assert.match(firebaseConfig, /if \(missingConfig\.length > 0\)/);
  assert.match(firebaseConfig, /let auth: Auth \| null = null/);
  assert.doesNotMatch(firebaseConfig, /throw new Error/);

  assert.match(authContext, /appUser: authAvailable \? savedUser : null/);
  assert.match(authContext, /if \(!auth\)/);
  assert.match(loginPage, /role="alert"/);
  assert.match(loginPage, /disabled=\{!authAvailable\}/);
  assert.match(loginPage, /if \(!authAvailable\)/);
});
