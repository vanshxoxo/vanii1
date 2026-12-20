# Issues & Remediation Log

| ID | Component / File | Issue | Fix Applied |
| :--- | :--- | :--- | :--- |
| **A11Y-01** | `src/lib/useAccessibleDialog.ts` | No shared focus-trap / focus-restoration hook for modal overlays | Created `useAccessibleDialog` hook handling initial focus, `Tab`/`Shift+Tab` trap, `Escape`, scroll lock, and focus restoration. |
| **A11Y-02** | `src/components/CartDrawer.tsx` | Missing `role="dialog"`, `aria-modal`, `aria-labelledby`, focus trap, focus restoration | Wired `useAccessibleDialog`, semantic `<h2>` title, `id="cart-drawer-dialog"`, and `closeButtonRef`. |
| **A11Y-03** | `src/components/SearchOverlay.tsx` | Missing dialog semantics, search `<label>`, focus trap, and live result region | Wired `useAccessibleDialog`, `<label htmlFor="site-search-input" className="sr-only">`, and `role="status" aria-live="polite"`. |
| **A11Y-04** | `src/components/MobileNav.tsx` | Missing dialog semantics, `Escape` handler, focus trap, and `aria-expanded` on accordions | Wired `useAccessibleDialog`, `role="dialog"`, `aria-modal="true"`, `aria-label="Mobile navigation"`, and `aria-expanded={isOpen}`. |
| **A11Y-05** | `src/components/Header.tsx` | MobileNav, Search, and Cart triggers lacked `aria-expanded` / `aria-controls` | Added `aria-expanded` and `aria-controls` tied to `isMobileNavOpen`, `isSearchOpen`, and `isCartOpen`. |
| **A11Y-06** | `src/components/Toast.tsx` | Toast container lacked live region announcements | Added `role="status" aria-live="polite" aria-atomic="true"`. |
| **A11Y-07** | `src/App.tsx` | Missing skip link and main landmark target | Added Skip to main content link and `id="main-content"` on `<main>`. |
| **A11Y-08** | `src/index.css` | Global `:focus-visible` indicator only applied to `.admin-input` | Added global `2px solid #263D32` `:focus-visible` rule for links, buttons, inputs, selects, textareas, and `[tabindex]`. |
| **A11Y-09** | `src/pages/ProductPage.tsx` | Lightbox lacked dialog semantics, `Escape` close, and focus trap/restore | Wired `useAccessibleDialog`, `role="dialog"`, `aria-modal="true"`, `aria-label="Full-screen product image viewer"`. |
| **A11Y-10** | `src/pages/CheckoutPage.tsx` | Address `<label>` elements not bound via `htmlFor`/`id` | Bound `htmlFor`/`id` on recipient name, phone, street address, apartment, city, and state fields. |
