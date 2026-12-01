// All-pairs (2-way) covering set builder. Greedy and deterministic: every pair of values from any two
// factors appears together in at least one row. Method: NIST combinatorial testing (Kuhn, Kacker, Lei).
export function allPairs(factors, isValid = () => true) {
  const names = Object.keys(factors);
  const uncovered = new Set();
  const key = (a, i, b, j) => `${a}=${i}|${b}=${j}`;
  for (let x = 0; x < names.length; x += 1) for (let y = x + 1; y < names.length; y += 1)
    for (let i = 0; i < factors[names[x]].length; i += 1) for (let j = 0; j < factors[names[y]].length; j += 1)
      uncovered.add(key(names[x], i, names[y], j));
  const rows = [];
  const pairsOf = row => {
    const out = [];
    for (let x = 0; x < names.length; x += 1) for (let y = x + 1; y < names.length; y += 1) out.push(key(names[x], row[names[x]], names[y], row[names[y]]));
    return out;
  };
  let guard = 0;
  while (uncovered.size && guard < 1000) {
    guard += 1;
    const [first] = uncovered;
    const [, a, i, b, j] = first.match(/^(.+?)=(\d+)\|(.+?)=(\d+)$/);
    const row = { [a]: Number(i), [b]: Number(j) };
    for (const name of names) {
      if (name in row) continue;
      let best = 0; let bestGain = -1;
      for (let v = 0; v < factors[name].length; v += 1) {
        const trial = { ...row, [name]: v };
        let gain = 0;
        for (const other of Object.keys(row)) {
          const [p, q] = names.indexOf(other) < names.indexOf(name) ? [other, name] : [name, other];
          if (uncovered.has(key(p, trial[p], q, trial[q]))) gain += 1;
        }
        if (gain > bestGain) { best = v; bestGain = gain; }
      }
      row[name] = best;
    }
    const values = Object.fromEntries(names.map(name => [name, factors[name][row[name]]]));
    if (!isValid(values)) { uncovered.delete(first); continue; }
    for (const pair of pairsOf(row)) uncovered.delete(pair);
    rows.push(values);
  }
  return rows;
}
