-- ============================================================================
-- SAM analytics — revoke default PUBLIC execute on privileged functions
--
-- Run after 0003_realtime.sql. Idempotent.
--
-- Postgres grants EXECUTE on new functions to PUBLIC by default. 0002 revoked
-- anon and authenticated from the SECURITY DEFINER writers, but PUBLIC still
-- included those roles unless it was revoked too. Anyone holding the public
-- anon key could otherwise call sam_bump_session or sam_rollup_and_prune.
-- ============================================================================

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated, service_role;

revoke all on function public.sam_bump_session(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.sam_bump_session(uuid, integer, integer)
  to service_role;

revoke all on function public.sam_rollup_and_prune(integer)
  from public, anon, authenticated;
grant execute on function public.sam_rollup_and_prune(integer)
  to service_role;

revoke all on function public.sam_overview(integer) from public, anon;
revoke all on function public.sam_timeseries(integer) from public, anon;
revoke all on function public.sam_top_pages(integer, integer) from public, anon;
revoke all on function public.sam_breakdown(text, integer, integer) from public, anon;
revoke all on function public.sam_crawlers(integer) from public, anon;
revoke all on function public.sam_conversions(integer) from public, anon;
revoke all on function public.sam_live_viewers(integer) from public, anon;

grant execute on function public.sam_overview(integer) to authenticated, service_role;
grant execute on function public.sam_timeseries(integer) to authenticated, service_role;
grant execute on function public.sam_top_pages(integer, integer) to authenticated, service_role;
grant execute on function public.sam_breakdown(text, integer, integer) to authenticated, service_role;
grant execute on function public.sam_crawlers(integer) to authenticated, service_role;
grant execute on function public.sam_conversions(integer) to authenticated, service_role;
grant execute on function public.sam_live_viewers(integer) to authenticated, service_role;

-- Verify (as a non-owner role in the SQL editor, or with the anon key):
--   select public.sam_bump_session('00000000-0000-0000-0000-000000000000'::uuid, 1, 0);
-- Expect: permission denied.
