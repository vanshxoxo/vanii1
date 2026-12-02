# Pending Migration (Approval Required)

`202612020010_harden_return_and_notification_rls.sql` is prepared for final review and has **not** been applied to `ctcphbbfycvqdipcqhbi`.

Keeping unapplied SQL here preserves 1:1 synchronization between `supabase/migrations/` (`202611090001`–`202612010009`) and the remote database until approved.

## To apply when approved
1. Move the file into `supabase/migrations/`:
   ```powershell
   git mv supabase/migrations_pending/202612020010_harden_return_and_notification_rls.sql supabase/migrations/
   ```
2. Review and execute the SQL in the Supabase Dashboard SQL Editor (or run targeted migration push), then verify `npx supabase migration list --remote` and `npx supabase db advisors --remote`.
