# NourishNet frontend

The React/Vite frontend includes public role pathways, account registration and sign-in, and role-specific dashboards. The landing page uses the existing `/login?mode=...&role=...` routes and does not create demo users or display unverified impact totals. Community gallery cards are illustrative examples, not measured outcomes.

## Local setup

```bash
npm ci
cp .env.example .env
npm run dev
```

Set the `VITE_FIREBASE_*` values for the Firebase web app, plus the API and WebSocket base URLs. These browser configuration values are not Firebase Admin credentials; keep Admin service-account keys on the backend only. Do not copy production credentials or real user data into frontend source, examples, screenshots, or tests.

If Firebase configuration is missing or Firebase cannot initialize, public pages still render, while login, registration, and password recovery are disabled with an explicit configuration message. Supply the correct values in the frontend deployment environment to enable authentication; never add them to Git.

## Checks

```bash
npm test
npm run lint
npm run build
```

The landing page keeps role content in `src/pages/landing-content.json`, uses the existing translation resources, and uses the existing backend registration/sign-in routes. It does not display impact numbers unless the application later has a verified data source for them.

Accessibility basics include a skip link, semantic landmarks and headings, descriptive image alternatives, labelled language selection, keyboard focus styling, reduced-motion support, and responsive layouts that stack on narrow viewports.
