import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { useStore, today, type ProblemProgress, type StageProgress } from './store';

interface AuthCtx {
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>({ session: null, loading: false, signOut: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!!supabase);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    void pullRemote(session.user.id);
    // Any practice (a finished stage or a drill card) keeps the server streak alive.
    return useStore.subscribe((st, prev) => {
      if (st.activity !== prev.activity) void recordActivity();
    });
  }, [session?.user.id]);

  const signOut = async () => {
    await supabase?.auth.signOut();
    setSession(null);
    // Clear this browser's copy so the next person on this device starts clean (keep theme).
    const { settings } = useStore.getState();
    useStore.getState().resetAll();
    useStore.setState({ settings, username: undefined, remote: undefined });
  };

  return <Ctx.Provider value={{ session, loading, signOut }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

async function pullRemote(uid: string) {
  if (!supabase) return;
  const [{ data: prof }, { data: rows }] = await Promise.all([
    supabase.from('profiles').select('username, rating, rated_count, streak, last_active').eq('id', uid).single(),
    supabase.from('problem_progress').select('problem_id, stages, completed, best_score, rating_delta, attempts, completed_at').eq('user_id', uid),
  ]);
  if (!prof) return;
  const progress: Record<string, ProblemProgress> = {};
  for (const r of rows ?? []) {
    progress[r.problem_id] = {
      stages: (r.stages ?? {}) as Record<string, StageProgress>,
      completed: r.completed,
      score: r.best_score ?? undefined,
      ratingDelta: r.rating_delta ?? undefined,
      attempts: r.attempts ?? 0,
      completedAt: r.completed_at ? Date.parse(r.completed_at) : undefined,
    };
  }
  useStore.getState().hydrateRemote({
    rating: prof.rating, ratedCount: prof.rated_count, progress, username: prof.username,
    remote: { streak: prof.streak ?? 0, lastActive: prof.last_active ?? null },
  });
}

let activityUnsupported = false;

/** Tell the server the user practised today (their local day). At most one call per day. */
async function recordActivity() {
  if (!supabase) return;
  const day = today();
  if (useStore.getState().remote?.lastActive === day) return;
  if (activityUnsupported) return;
  const { data, error } = await supabase.rpc('record_activity', { p_day: day });
  if (error) {
    if (error.code === 'PGRST202') activityUnsupported = true; // migration 0004 not run yet
    console.warn('record_activity failed', error.message);
    return;
  }
  const r = data as { streak: number; last_active: string | null };
  useStore.getState().setRemoteStreak({ streak: r.streak, lastActive: r.last_active });
}

/** Persist in-progress stage state (best effort). */
export async function pushStages(pid: string) {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) return;
  const stages = useStore.getState().progress[pid]?.stages ?? {};
  await supabase.from('problem_progress').upsert({ user_id: uid, problem_id: pid, stages }, { onConflict: 'user_id,problem_id' });
}

/** Server-authoritative rating update. Returns null when offline/guest. */
export async function submitRemote(pid: string, score: number, timeSec: number, mode: 'practice' | 'mock') {
  if (!supabase) return null;
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return null;
  const stages = useStore.getState().progress[pid]?.stages ?? {};
  const args = { p_problem_id: pid, p_score: score, p_stages: stages, p_time_sec: Math.round(timeSec), p_mode: mode };
  let { data, error } = await supabase.rpc('submit_problem', { ...args, p_day: today() });
  // Database without migration 0004: fall back to the original signature.
  if (error?.code === 'PGRST202') ({ data, error } = await supabase.rpc('submit_problem', args));
  if (error) {
    console.warn('submit_problem failed', error.message);
    return null;
  }
  const r = data as { rating: number; delta: number; alreadyRated: boolean; streak: number; last_active?: string | null };
  useStore.setState((st) => {
    const pp = st.progress[pid];
    return {
      remote: { streak: r.streak, lastActive: r.last_active ?? today() },
      // Now counted on the server: drop the guest "unrated" label and record the real rating change.
      progress: pp ? { ...st.progress, [pid]: { ...pp, unrated: undefined, ratingDelta: r.alreadyRated ? pp.ratingDelta : r.delta } } : st.progress,
    };
  });
  return r;
}
