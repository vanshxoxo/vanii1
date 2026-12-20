# WCAG 2.2 AA Audit Summary — VJ Collection

| Criterion | Area | Status | Notes |
| :--- | :--- | :--- | :--- |
| **1.1.1 Non-text Content** | Product cards, PDP, Header icons | **Code Verified** | `alt` attributes on product images; decorative icons marked `aria-hidden="true"` inside dialogs/controls. |
| **1.3.1 Info & Relationships** | Landmarks, forms, dialogs | **Remediated** | Added `<main id="main-content">`, `role="dialog"` + `aria-modal="true"` + `aria-labelledby`, and `htmlFor`/`id` bindings in `CheckoutPage.tsx`. |
| **1.4.3 / 1.4.11 Contrast** | Ivory `#F6F2E9`, Espresso `#302821`, Forest `#263D32` | **Needs Manual / Browser Check** | Primary palette verified in CSS; full per-page automated axe contrast scan not executed due to browser/Chrome DevTools unavailability. |
| **2.1.1 Keyboard** | Header, MobileNav, Search, Cart, PDP gallery | **Remediated** | Click-only dropdowns, `Escape` & `Tab`/`Shift+Tab` trap via `useAccessibleDialog`, arrow keys in PDP gallery. |
| **2.4.1 Bypass Blocks** | Global layout (`App.tsx`) | **Remediated** | Added "Skip to main content" link targeting `#main-content`. |
| **2.4.7 / 2.4.11 Focus Visible** | Global interactive controls | **Remediated** | Added `:focus-visible` 2px `#263D32` outline with 2px offset in `src/index.css`. |
| **2.5.8 Target Size (Minimum)** | Header, MobileNav, CartDrawer, SearchOverlay | **Code Verified** | Icon buttons use `min-h-10 min-w-10` / `min-h-11 min-w-11` (`40px`–`44px`). |
| **4.1.2 Name, Role, Value** | Dialogs, accordions, triggers | **Remediated** | Added `aria-expanded`, `aria-controls`, `role="dialog"`, `aria-modal="true"`, and accessible labels. |
| **4.1.3 Status Messages** | ToastContainer, Search results | **Remediated** | Added `role="status"` and `aria-live="polite"`. |

*Note: Automated checks alone do not establish full WCAG 2.2 AA conformance. Screen-reader and live browser testing remain manual/untested in this run.*
