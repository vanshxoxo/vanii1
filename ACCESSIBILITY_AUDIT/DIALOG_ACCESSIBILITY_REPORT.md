# Dialog & Overlay Accessibility Report

All modal overlays now share `src/lib/useAccessibleDialog.ts`, which:
1. Captures `document.activeElement` before opening and restores focus on close.
2. Locks background body scrolling (`document.body.style.overflow = 'hidden'`).
3. Moves initial focus inside the dialog (`closeButtonRef` or `inputRef`).
4. Traps `Tab` and `Shift+Tab` strictly within focusable descendants of the dialog.
5. Dismisses the dialog cleanly on `Escape`.

| Component | `role="dialog"` & `aria-modal="true"` | Accessible Name | Focus Trap & Restore | Escape Close |
| :--- | :--- | :--- | :--- | :--- |
| `CartDrawer.tsx` | Yes (`#cart-drawer-dialog`) | `aria-labelledby="cart-drawer-title"` | Yes (`closeButtonRef`) | Yes |
| `SearchOverlay.tsx` | Yes (`#search-overlay-dialog`) | `aria-labelledby="search-overlay-title"` | Yes (`inputRef`) | Yes |
| `MobileNav.tsx` | Yes (`#mobile-nav-drawer`) | `aria-label="Mobile navigation"` | Yes (`closeButtonRef`) | Yes |
| `ProductPage.tsx` (Lightbox) | Yes | `aria-label="Full-screen product image viewer"` | Yes (`lightboxCloseRef`) | Yes |
