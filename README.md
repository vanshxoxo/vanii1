# VJ Collection / Little Loom (`vanii1`)

Multi-department retail e-commerce platform built with **React, TypeScript, Vite, Tailwind CSS, Supabase (PostgreSQL, Auth, RLS, Edge Functions), and ImageKit**.

> **Current Production Status:** Pre-launch. Core storefront, schema migrations, RLS policies, media auth endpoints, and admin console are implemented and typechecked. A read-only production catalog check recorded **0 published products**, so live checkout/payment fulfillment remains intentionally gated until verified catalog data and payment testing are completed. See `LAUNCH_READINESS.md` and `BUSINESS_CONTENT_REQUIRED.md`.

## Live & Links
- **Live Storefront:** [vjcollection.com](https://www.vjcollection.com/)
- **Owner:** Vansh Bains ([vansh.bains1@icloud.com](mailto:vansh.bains1@icloud.com))

## Key Capabilities
- **Multi-Department Catalog:** Supports `kids`, `jewellery`, `women_suits`, and `home_textiles` without leaking category-specific sizes or specs across departments.
- **Role-Based Admin Console (25 sections):** Products wizard, stock manager, media library, discounts, policies/FAQs, analytics, and support views.
- **Secure Media Pipeline (`api/`):** Server-side ImageKit upload auth, registration, and reference-locked deletion endpoints (`imagekit-auth.js`, `imagekit-delete.js`, `imagekit-register.js`).
- **Database Architecture (`supabase/SCHEMA.md`):** 9 timestamped migrations covering variants, `inventory_movements`, atomic `stock_reservations`, `orders`, `payments`, `shipments`, `audit_logs`, and role-based RLS.
- **Accessibility:** Keyboard-navigable product galleries, skip link, `:focus-visible`, and accessible drawer/dialog semantics.

## Architecture Overview
```text
React + TypeScript SPA (Vite)
  ├── Public Storefront & Department Views
  ├── Customer Account / Cart / Wishlist / Orders
  └── 25-Section Role-Gated Admin Console
         │
         ├── Supabase (PostgreSQL + RLS + Edge Functions)
         └── Vercel Serverless API (/api/imagekit-*) ──► ImageKit CDN
```

## Local Setup
```bash
npm install
cp .env.example .env.local   # Add browser-safe Supabase values only
npm run dev
```

## Verification Commands
```bash
npm run lint
npm run typecheck
npm run build
```

> Never commit `.env.local` or service-role keys. Private provider credentials belong strictly in server-side environment variables.
