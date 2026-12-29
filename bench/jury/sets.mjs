// Our own sets of cases, by number. Each was committed before its first run: first-fresh*.txt.
export const SETS = await Promise.all(['fresh', 'fresh-2', 'fresh-3', 'fresh-4', 'fresh-5', 'fresh-6', 'fresh-7', 'fresh-8', 'fresh-9', 'fresh-10', 'fresh-11', 'fresh-12'].map(async (f) => (await import(`./${f}.mjs`)).CASES));
