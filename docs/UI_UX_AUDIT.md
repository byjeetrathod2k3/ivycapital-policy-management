# Ivy Capital IBOS — UI/UX & Responsive Browser Audit

## Visual System & Branding
- **Brand Identity:** Ivy Capital (`logo.png`, tagline *Investing in Values with You*) integrated in the login page, collapsible sidebar, invoice/receipt/quote PDFs, and company settings.
- **Minimal Enterprise Direction:** White primary surfaces, `#F8FAFC` neutral canvas, `#0F172A` slate typography, restrained `#1D4ED8` primary actions, `#0F766E` telecalling/renewal accents, minimal grouped navigation (`WORKSPACE`, `SALES`, `INSURANCE`, `AFTER-SALES`, `FINANCE`, `RESOURCES`, `ADMINISTRATION`).

## Browser Audit Evidence
- **Captured Screenshots (Chrome):**
  - `tests/audit-overview-1440.png` (Minimal role-aware Dashboard with Today's Work, Clickable Case Pipeline, Upcoming Renewals, Trends)
  - `tests/audit-role-matrix-1440.png` (Role Permission Checkbox Matrix with module-level indeterminate select-all, dependency resolution, and scope selector)
  - `tests/audit-case360-1440.png` (Universal Insurance Case 360 Workspace with `INS-2026-000012` header, 13 connected tabs, Chronological Lifecycle Timeline, and Document Readiness Checklist)
  - `tests/audit-overview-390.png` (Mobile `390x844` responsive stacked KPIs, Today's Work, Pipeline, and mobile Upcoming Renewals cards with zero horizontal overflow)
- **Viewport Overflow Verification:** Passed in Playwright across `320px`, `360px`, `375px`, `390px`, `768px`, `1024px`, `1280px`, and `1920px` (`scrollWidth <= innerWidth + 4`).
- **iPhone / Safari Readiness:** `viewport-fit=cover` + `env(safe-area-inset-bottom)` + `16px` mobile input font-size rule applied in CSS. *Note: Physical iOS Safari device testing was not available in this Windows environment; Chromium responsive verification passed.*
