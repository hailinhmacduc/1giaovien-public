-- Teacher profile data is account-scoped but must not be client-mutable.
-- The validated settings RPC is the sole authenticated mutation path so it
-- can preserve school/levels/subjects while changing only full_name.
-- Rollback before use: restore direct writes only after reintroducing their
-- validation and ownership contract; do not drop teacher_profiles data.

revoke insert, update, delete on table public.teacher_profiles from anon, authenticated;
