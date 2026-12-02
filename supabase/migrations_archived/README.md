# Archived Migrations (Intentionally Not Applied)

## `202611100004_catalog_intake_and_admin_tools.sql`

* **Why archived:** This historical file combined schema/RPC updates (`products.price` nullable for drafts, `products_compare_at_price_check`, `products_published_price_required`, and `admin_dashboard_summary()`) with a placeholder seed block (`owner-intake-*` empty draft products across every active category).
* **How VJ Collection (`ctcphbbfycvqdipcqhbi`) was reconciled:**
  * The placeholder seed section (`lines 14–37`) was **intentionally skipped** so existing draft products were preserved without inserting duplicate empty intake records.
  * `202611100004` was **never marked as applied** in `supabase_migrations.schema_migrations`.
  * Only the required nullable draft pricing changes, product constraints, and `admin_dashboard_summary()` RPC were applied and recorded cleanly via [../migrations/202612010008_reconcile_draft_pricing_and_admin_dashboard_summary.sql](../migrations/202612010008_reconcile_draft_pricing_and_admin_dashboard_summary.sql).
