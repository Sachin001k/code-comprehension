-- Streaks: count any practice (problems and drills) and use the user's local calendar day.
--
-- The client sends its local date. The server accepts it only if it is within one day of the
-- UTC date (every real time zone is), otherwise it falls back to the UTC date, so a user cannot
-- backfill or skip ahead to fake a streak.

-- Clamp a client-supplied day to a plausible local date.
create or replace function public.cc_local_day(p_day date) returns date
language sql stable as $$
  select case
    when p_day between (now() at time zone 'utc')::date - 1 and (now() at time zone 'utc')::date + 1 then p_day
    else (now() at time zone 'utc')::date
  end
$$;

-- Advance the caller's streak for day d (internal; callers must have set cc.trusted and locked the row).
create or replace function public.cc_bump_streak(uid uuid, d date) returns integer
language plpgsql security definer set search_path = public as $$
declare
  prof public.profiles;
  n integer;
begin
  select * into prof from public.profiles where id = uid;
  if prof.last_active is not null and d <= prof.last_active then
    return prof.streak;  -- already counted today, or a stale/out-of-order day
  end if;
  n := case when prof.last_active = d - 1 then prof.streak + 1 else 1 end;
  update public.profiles set streak = n, last_active = d where id = uid;
  return n;
end $$;
revoke all on function public.cc_bump_streak(uuid, date) from public, anon, authenticated;

-- Record that the signed-in user practised today (drills, stages). Cheap and idempotent per day.
create or replace function public.record_activity(p_day date default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  d date := public.cc_local_day(coalesce(p_day, (now() at time zone 'utc')::date));
  n integer;
  la date;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  perform 1 from public.profiles where id = uid for update;
  perform set_config('cc.trusted', 'on', true);
  n := public.cc_bump_streak(uid, d);
  select last_active into la from public.profiles where id = uid;
  return jsonb_build_object('streak', n, 'last_active', la);
end $$;
revoke all on function public.record_activity(date) from public, anon;
grant execute on function public.record_activity(date) to authenticated;

-- submit_problem: same rating logic as 0001, plus the local day for the streak.
drop function if exists public.submit_problem(text, real, jsonb, integer, text);
create or replace function public.submit_problem(p_problem_id text, p_score real, p_stages jsonb, p_time_sec integer, p_mode text default 'practice', p_day date default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  prof public.profiles;
  prob public.problems;
  prev public.problem_progress;
  s real := greatest(0, least(1, coalesce(p_score, 0)));
  k integer;
  e double precision;
  new_rating integer;
  already boolean;
  d date := public.cc_local_day(coalesce(p_day, (now() at time zone 'utc')::date));
  new_streak integer;
  la date;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select * into prob from public.problems where id = p_problem_id;
  if not found then raise exception 'unknown problem %', p_problem_id; end if;
  select * into prof from public.profiles where id = uid for update;
  select * into prev from public.problem_progress where user_id = uid and problem_id = p_problem_id;
  already := coalesce(prev.completed, false);

  perform set_config('cc.trusted', 'on', true);

  k := case when prof.rated_count < 10 then 48 when prof.rated_count < 30 then 32 else 20 end;
  e := 1.0 / (1.0 + power(10.0, (prob.rating - prof.rating) / 400.0));
  new_rating := case when already then prof.rating else greatest(100, round(prof.rating + k * (s - e))::integer) end;

  update public.profiles set
    rating = new_rating,
    best_rating = greatest(best_rating, new_rating),
    rated_count = rated_count + case when already then 0 else 1 end,
    solved_count = solved_count + case when already then 0 else 1 end
  where id = uid;

  new_streak := public.cc_bump_streak(uid, d);
  select last_active into la from public.profiles where id = uid;

  insert into public.problem_progress as pp (user_id, problem_id, stages, completed, best_score, rating_delta, attempts, completed_at)
  values (uid, p_problem_id, coalesce(p_stages, '{}'::jsonb), true, s, new_rating - prof.rating, 1, now())
  on conflict (user_id, problem_id) do update set
    stages = coalesce(p_stages, pp.stages),
    completed = true,
    best_score = greatest(coalesce(pp.best_score, 0), s),
    rating_delta = coalesce(pp.rating_delta, excluded.rating_delta),
    attempts = pp.attempts + 1,
    completed_at = coalesce(pp.completed_at, now());

  insert into public.attempts (user_id, problem_id, score, time_sec, mode, rating_before, rating_after)
  values (uid, p_problem_id, s, p_time_sec, coalesce(p_mode, 'practice'), prof.rating, new_rating);

  return jsonb_build_object('rating', new_rating, 'delta', new_rating - prof.rating, 'alreadyRated', already, 'streak', new_streak, 'last_active', la);
end $$;
revoke all on function public.submit_problem(text, real, jsonb, integer, text, date) from public, anon;
grant execute on function public.submit_problem(text, real, jsonb, integer, text, date) to authenticated;
