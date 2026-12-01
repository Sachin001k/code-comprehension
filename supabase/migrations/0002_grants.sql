-- Table privileges for the Data API roles.
-- Newer Supabase projects do not grant these automatically. RLS policies in 0001 still restrict rows.

grant usage on schema public to anon, authenticated, service_role;

-- Public read
grant select on public.problems    to anon, authenticated;
grant select on public.profiles    to anon, authenticated;
grant select on public.leaderboard to anon, authenticated;

-- Signed-in users
grant update (username, display_name, target_company) on public.profiles to authenticated;
grant select, insert, update on public.problem_progress to authenticated;
grant select on public.attempts to authenticated;
grant select on public.ai_usage to authenticated;

-- Edge function (service role) manages AI quotas
grant all on public.ai_usage to service_role;
grant all on public.profiles, public.problems, public.problem_progress, public.attempts to service_role;
