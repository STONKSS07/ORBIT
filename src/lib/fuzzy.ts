/** Simple ranked fuzzy match: prefix > word-start > substring > subsequence. */
export function score(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 100 - t.length / 100;
  const idx = t.indexOf(q);
  if (idx > 0 && /\W/.test(t[idx - 1])) return 80 - idx / 100;
  if (idx >= 0) return 60 - idx / 100;
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) if (t[i] === q[qi]) qi++;
  return qi === q.length ? 20 - t.length / 1000 : 0;
}

