-- Hide automated test accounts (usernames starting with "e2e_") from the public leaderboard.
create or replace view public.leaderboard with (security_invoker = true) as
  select id, username, display_name, rating, best_rating, solved_count, streak, target_company
  from public.profiles
  where rated_count > 0
    and username !~ '^e2e_?bot' and username !~ '^e2e_'
  order by rating desc;

grant select on public.leaderboard to anon, authenticated;
