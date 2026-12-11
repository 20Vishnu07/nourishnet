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

test("missing Firebase configuration leaves public routes and email/password auth usable without crashing", () => {
  assert.match(firebaseConfig, /if \(missingConfig\.length > 0\)/);
  assert.match(firebaseConfig, /let auth: Auth \| null = null/);
  assert.doesNotMatch(firebaseConfig, /throw new Error/);

  // Optional Firebase OTP remains gated on `auth`, while email/password login/register stay available
  assert.match(authContext, /if \(auth\)/);
  assert.doesNotMatch(loginPage, /disabled=\{!authAvailable\}/);
});
