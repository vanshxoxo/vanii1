# VJ Collection — Accessibility Baseline Report

**Date:** 2026-12-18
**Repository:** `vanshxoxo/vanii1` (branch `main`, baseline `ce5ebe8`)

## 1. Existing Reports Check
- Searched the repository (excluding `node_modules`, `.git`, `dist`) for `*lighthouse*`, `*a11y*`, `*audit*`, and `*report*` files.
- **Finding:** No pre-existing Lighthouse JSON/HTML or accessibility audit reports existed in the repository prior to this audit.

## 2. Baseline Source-Code Findings (Before Remediation)
1. **CartDrawer (`src/components/CartDrawer.tsx`):** Rendered as a `<div>` without `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trap, initial focus placement, or focus restoration on close.
2. **SearchOverlay (`src/components/SearchOverlay.tsx`):** Rendered without `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `<label>` for the search `<input>`, focus trap, focus restoration, or `aria-live="polite"` result announcements.
3. **MobileNav (`src/components/MobileNav.tsx`):** Rendered without `role="dialog"`, `aria-modal="true"`, `Escape`-key dismissal, focus trap, focus restoration, or `aria-expanded` on department accordion buttons.
4. **Header (`src/components/Header.tsx`):** MobileNav, Search, and Cart trigger buttons lacked `aria-expanded` / `aria-controls`.
5. **ProductPage Lightbox (`src/pages/ProductPage.tsx`):** Full-screen image modal lacked `role="dialog"`, `aria-modal="true"`, `aria-label`, `Escape` dismissal, and focus restoration.
6. **Toast Notifications (`src/components/Toast.tsx`):** Lacked `role="status"` and `aria-live="polite"`.
7. **Skip Link & Main Landmark (`src/App.tsx`):** `<main>` lacked `id="main-content"` and there was no "Skip to main content" link.
8. **Global Focus Indicator (`src/index.css`):** Focus-visible ring was scoped only to `.admin-input:focus-visible`.
9. **Checkout Form Labels (`src/pages/CheckoutPage.tsx`):** Address `<label>` elements were not programmatically bound via `htmlFor`/`id`.
