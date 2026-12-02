import type { Problem, Stage, Level, Company, ProblemMeta } from './types';
import { META } from './meta.generated';

/** Listing metadata for every problem (small, loaded with the app). */
export const PROBLEMS: ProblemMeta[] = META.slice().sort((a, b) => a.level - b.level || a.rating - b.rating);

export const PROBLEM_BY_ID: Record<string, ProblemMeta> = Object.fromEntries(PROBLEMS.map((p) => [p.id, p]));

export const problemsByLevel = (l: Level) => PROBLEMS.filter((p) => p.level === l);

/* ---------- full problems, loaded on demand (one chunk per content file) ---------- */
const loaders = import.meta.glob<{ default: Problem[] }>('./problems/*.ts');
const fileCache = new Map<string, Promise<Problem[]>>();

function loadFile(file: string): Promise<Problem[]> {
  let p = fileCache.get(file);
  if (!p) {
    const load = loaders[`./problems/${file}.ts`];
    if (!load) return Promise.resolve([]);
    p = load().then((m) => m.default ?? []);
    fileCache.set(file, p);
  }
  return p;
}

export async function loadProblem(id: string): Promise<Problem | undefined> {
  const meta = PROBLEM_BY_ID[id];
  if (!meta) return undefined;
  return (await loadFile(meta.file)).find((p) => p.id === id);
}

export async function loadAllProblems(): Promise<Problem[]> {
  const files = [...new Set(PROBLEMS.map((p) => p.file))];
  const all = (await Promise.all(files.map(loadFile))).flat();
  const order = new Map(PROBLEMS.map((p, i) => [p.id, i]));
  return all.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

export interface StageRef { problem: Problem; stage: Stage }

export async function loadAllStages(): Promise<StageRef[]> {
  return (await loadAllProblems()).flatMap((problem) => problem.stages.map((stage) => ({ problem, stage })));
}

export const COMPANY_LABEL: Record<Company, string> = {
  google: 'Google', meta: 'Meta', atlassian: 'Atlassian', canva: 'Canva', apple: 'Apple', amazon: 'Amazon',
  microsoft: 'Microsoft', uber: 'Uber', stripe: 'Stripe', blackrock: 'BlackRock', goldman: 'Goldman Sachs',
  jpmorgan: 'JPMorgan', 'jane-street': 'Jane Street', citadel: 'Citadel', 'two-sigma': 'Two Sigma',
  'de-shaw': 'D. E. Shaw', hrt: 'HRT', optiver: 'Optiver', generic: 'General',
};

export const LANG_LABEL: Record<string, string> = {
  javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', java: 'Java', cpp: 'C++',
};

export const ALL_DOMAINS = [...new Set(PROBLEMS.map((p) => p.domain))].sort();
export const ALL_COMPANIES = [...new Set(PROBLEMS.flatMap((p) => p.companies))].sort() as Company[];
export const ALL_LANGS = [...new Set(PROBLEMS.map((p) => p.lang))];

export function totalTimeSec(p: { stages: { timeLimitSec: number }[] }) {
  return p.stages.reduce((n, s) => n + s.timeLimitSec, 0);
}
