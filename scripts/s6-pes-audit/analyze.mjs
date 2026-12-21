#!/usr/bin/env node
/**
 * PES-only large-scale balance audit (read-only statistics, no engine edits).
 *
 * Usage: node analyze.mjs matches.jsonl
 *
 * Input line schema:
 *   {id, pair, leg, seed, home, away, xgH, xgA, shotsH, shotsA, sotH, sotA}
 *   - mirror65 / world* / stadium25: one game per seed, leg = 0; stadium25 reuses mirror seeds
 *   - gap-<factor>      : one independent pair per seed, leg 0 = strong A at home,
 *                         leg 1 = strong A away (B scaled by the factor)
 *
 * Output: one JSON object on stdout keyed by plan scenario id + realAll + mirrorAll.
 * Validation errors go to stderr and exit code 1 (no report is written then).
 */
import { readFileSync } from 'node:fs';

const matchesPath = process.argv[2];
if (!matchesPath) {
  console.error('usage: node analyze.mjs <matches.jsonl>');
  process.exit(2);
}

// Expected independent seed counts, always resolved next to this script.
const PLAN = JSON.parse(readFileSync(new URL('./plan.json', import.meta.url), 'utf8'));

const Z95 = 1.959963984540054;
const isPairScenario = (id) => id.startsWith('gap-');
const isWorldScenario = (id) => id.startsWith('world');
const kindOf = (id) => (isPairScenario(id) ? 'pair' : 'single');

const errors = [];
const warnings = [];

/* ------------------------------ statistics ------------------------------ */

const round = (v, d = 4) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sampleSd = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};
const pct = (k, n) => (n > 0 ? (100 * k) / n : null);

// Two-sided 95% Student-t critical value (Cornish-Fisher expansion around z;
// error < 1e-4 for the sample sizes used here, df = independentSamples - 1).
const tCrit95 = (df) => {
  const z = Z95;
  const v = df;
  return (
    z +
    (z ** 3 + z) / (4 * v) +
    (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * v ** 2) +
    (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * v ** 3) +
    (79 * z ** 9 + 776 * z ** 7 + 1482 * z ** 5 - 1920 * z ** 3 - 945 * z) / (92160 * v ** 4)
  );
};

// t-interval on independent unit means (never on pooled individual legs).
const ciMean95 = (unitValues) => {
  const n = unitValues.length;
  if (n < 2) return [null, null];
  const m = mean(unitValues);
  const half = (tCrit95(n - 1) * sampleSd(unitValues)) / Math.sqrt(n);
  return [m - half, m + half];
};

// Wilson score interval: stays inside [0, 1] even when the observed rate is 0% or 100%,
// where the Wald/normal interval collapses or overshoots.
const wilson95 = (p, n) => {
  if (p === null || !(n > 0)) return [null, null];
  const z2 = Z95 * Z95;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
};

/* ------------------------------ input parsing ---------------------------- */

// "pair" is only mandatory for gap-* scenarios (checked during structural validation).
const REQUIRED = ['id', 'leg', 'seed', 'home', 'away', 'xgH', 'xgA', 'shotsH', 'shotsA', 'sotH', 'sotA'];
const NUMERIC = ['xgH', 'xgA', 'shotsH', 'shotsA', 'sotH', 'sotA'];

const rows = [];
readFileSync(matchesPath, 'utf8')
  .split('\n')
  .forEach((line, i) => {
    const text = line.trim();
    if (!text) return;
    const where = `line ${i + 1}`;
    let r;
    try {
      r = JSON.parse(text);
    } catch (e) {
      errors.push(`${where}: invalid JSON (${e.message})`);
      return;
    }
    if (!r || typeof r !== 'object') {
      errors.push(`${where}: not a JSON object`);
      return;
    }
    let ok = true;
    for (const f of REQUIRED) {
      if (r[f] === undefined || r[f] === null) {
        errors.push(`${where}: missing field "${f}"`);
        ok = false;
      }
    }
    if (typeof r.id !== 'string' || !r.id) {
      errors.push(`${where}: "id" must be a non-empty string`);
      ok = false;
    }
    if (!Number.isInteger(r.leg) || r.leg < 0) {
      errors.push(`${where}: "leg" must be a non-negative integer`);
      ok = false;
    }
    for (const f of ['home', 'away']) {
      if (!Number.isInteger(r[f]) || r[f] < 0) {
        errors.push(`${where}: "${f}" must be a non-negative integer`);
        ok = false;
      }
    }
    if (!Number.isInteger(r.pair) || r.pair < 0 || r.pair >= PLAN[r.id]) {
      errors.push(where + ": invalid pair index");
      ok = false;
    }
    if (!Number.isInteger(r.seed) || r.seed <= 0) {
      errors.push(`${where}: "seed" must be a positive integer`);
      ok = false;
    }
    for (const f of NUMERIC) {
      if (!Number.isFinite(r[f])) {
        errors.push(`${where}: "${f}" must be a finite number`);
        ok = false;
      } else if (r[f] < 0) {
        warnings.push(`${where}: "${f}" is negative`);
      }
    }
    if (Number.isFinite(r.sotH) && Number.isFinite(r.shotsH) && r.sotH > r.shotsH) {
      warnings.push(`${where}: sotH > shotsH`);
    }
    if (Number.isFinite(r.sotA) && Number.isFinite(r.shotsA) && r.sotA > r.shotsA) {
      warnings.push(`${where}: sotA > shotsA`);
    }
    if (ok) rows.push(r);
  });

/* --------------------------- structural validation ----------------------- */

const planIds = Object.keys(PLAN);
const byId = new Map(planIds.map((id) => [id, []]));
for (const r of rows) {
  if (!byId.has(r.id)) {
    errors.push(`unknown scenario id "${r.id}" (not in plan.json)`);
    continue;
  }
  byId.get(r.id).push(r);
}

// scenarios: id -> {kind, unitMap: unitKey -> {rows, seeds}}
const scenarios = new Map();
for (const id of planIds) {
  const kind = kindOf(id);
  const expectedLegs = kind === 'pair' ? [0, 1] : [0];
  const unitMap = new Map();
  const seen = new Set();

  for (const r of byId.get(id)) {
    const unitKey = kind === 'pair' ? r.pair : r.seed;
    if (unitKey === undefined || unitKey === null || unitKey === '') {
      errors.push(`${id}: missing ${kind === 'pair' ? 'pair' : 'seed'} on leg ${r.leg}`);
      continue;
    }
    const key = `${unitKey}#${r.leg}`;
    if (seen.has(key)) {
      errors.push(`${id}: duplicate game for unit ${unitKey}, leg ${r.leg}`);
      continue;
    }
    seen.add(key);
    if (!expectedLegs.includes(r.leg)) {
      errors.push(`${id}: unexpected leg ${r.leg} (expected ${expectedLegs.join(',')})`);
      continue;
    }
    const u = unitMap.get(unitKey) ?? { rows: [], seeds: new Set() };
    u.rows.push(r);
    u.seeds.add(r.seed);
    unitMap.set(unitKey, u);
  }

  for (const [unitKey, u] of unitMap) {
    const legs = u.rows.map((r) => r.leg).sort((a, b) => a - b);
    if (legs.length !== expectedLegs.length || expectedLegs.some((l) => !legs.includes(l))) {
      errors.push(`${id}: unit ${unitKey} has legs [${legs.join(',')}] but needs [${expectedLegs.join(',')}]`);
    }
    if (kind === 'pair' && u.seeds.size !== 1) {
      errors.push(`${id}: pair ${unitKey} legs must share one seed, got ${[...u.seeds].join(' / ')}`);
    }
  }

  if (new Set(byId.get(id).map(r => r.seed)).size !== PLAN[id] || new Set(byId.get(id).map(r => r.pair)).size !== PLAN[id]) {
    errors.push(id + ": seed or pair count mismatch");
  }
  if (unitMap.size !== PLAN[id]) {
    errors.push(`${id}: found ${unitMap.size} independent units, plan.json expects ${PLAN[id]}`);
  }
  scenarios.set(id, { kind, unitMap });
}

if (errors.length) {
  for (const e of errors) console.error(`ERROR ${e}`);
  for (const w of warnings) console.error(`WARN  ${w}`);
  console.error(`validation failed: ${errors.length} error(s); no report written`);
  process.exit(1);
}

/* ------------------------------- aggregation ----------------------------- */

function summarizeStrong(unitRows, nPairs) {
  const games = unitRows.flatMap((u) => u.rows);
  const strongWins = (g) => (g.leg === 0 ? g.home > g.away : g.away > g.home);
  const strongLosses = (g) => (g.leg === 0 ? g.home < g.away : g.away < g.home);

  const wins = games.filter(strongWins).length;
  const losses = games.filter(strongLosses).length;
  const draws = games.length - wins - losses;
  const homeLeg = games.filter((g) => g.leg === 0);
  const awayLeg = games.filter((g) => g.leg === 1);
  const homeWins = homeLeg.filter(strongWins).length;
  const awayWins = awayLeg.filter(strongWins).length;

  const winPct = pct(wins, games.length);
  const homeWinPct = pct(homeWins, homeLeg.length);
  const awayWinPct = pct(awayWins, awayLeg.length);

  // Approximation: a seed pair is one independent sampling unit, so the strong side's
  // rate is tested with n_eff = pairs, not 2 * pairs. Wilson keeps the bounds in [0, 100]%
  // and stays informative at 100%, unlike the Wald interval.
  const overall = wilson95(winPct === null ? null : winPct / 100, nPairs);
  const home = wilson95(homeWinPct === null ? null : homeWinPct / 100, nPairs);
  const away = wilson95(awayWinPct === null ? null : awayWinPct / 100, nPairs);

  return {
    strongSide: 'A (home in leg 0, away in leg 1)',
    games: games.length,
    wins,
    draws,
    losses,
    winPct: round(winPct, 2),
    winCi95Pct: [round(overall[0] * 100, 2), round(overall[1] * 100, 2)],
    homeWinPct: round(homeWinPct, 2),
    homeWinCi95Pct: [round(home[0] * 100, 2), round(home[1] * 100, 2)],
    awayWinPct: round(awayWinPct, 2),
    awayWinCi95Pct: [round(away[0] * 100, 2), round(away[1] * 100, 2)],
    ciMethod:
      'Wilson score interval, n_eff = independent pairs (one cluster per pair overall; one leg per pair for home/away)',
  };
}

function summarize(ids, unitMap, kind) {
  const unitRows = [...unitMap.values()];
  const games = unitRows.flatMap((u) => u.rows);
  const nUnits = unitRows.length;
  const n = games.length;
  if (n === 0) throw new Error(`no games for group ${ids.join('+')}`);

  const homeWins = games.filter((g) => g.home > g.away).length;
  const draws = games.filter((g) => g.home === g.away).length;
  const awayWins = games.filter((g) => g.home < g.away).length;
  const homeWinPct = pct(homeWins, n);
  const awayWinPct = pct(awayWins, n);

  const sumOf = (fn) => games.reduce((a, g) => a + fn(g), 0);
  const totalGoals = sumOf((g) => g.home + g.away);
  const block = (fn) => {
    const total = sumOf(fn);
    return { meanPerGame: round(total / n), total: round(total, 2) };
  };

  // Independent units: one game per seed, or one pair mean for gap scenarios.
  const unitTotals = unitRows.map((u) => mean(u.rows.map((g) => g.home + g.away)));
  const unitWinDiff = unitRows.map((u) =>
    mean(u.rows.map((g) => (g.home > g.away ? 1 : 0) - (g.home < g.away ? 1 : 0))),
  );
  const goalCi = ciMean95(unitTotals);
  const diffCi = ciMean95(unitWinDiff);

  return {
    scenarios: ids,
    kind,
    independentUnit: kind === 'pair' ? 'seed pair (leg 0 + leg 1)' : 'seed (single game)',
    independentSamples: nUnits,
    games: n,
    results: { homeWins, draws, awayWins },
    ratesPct: { homeWin: round(homeWinPct), draw: round(pct(draws, n)), awayWin: round(awayWinPct) },
    homeMinusAwayWinPp: round(homeWinPct - awayWinPct),
    homeMinusAwayWinCi95Pp: [round(diffCi[0] * 100), round(diffCi[1] * 100)],
    goals: {
      meanTotal: round(totalGoals / n),
      ci95: [round(goalCi[0]), round(goalCi[1])],
      total: totalGoals,
      meanHomeMinusAway: round(sumOf((g) => g.home - g.away) / n),
    },
    xg: block((g) => g.xgH + g.xgA),
    shots: block((g) => g.shotsH + g.shotsA),
    shotsOnTarget: block((g) => g.sotH + g.sotA),
    scorelines: {
      nilNil: games.filter((g) => g.home + g.away === 0).length,
      sixPlus: games.filter((g) => g.home + g.away >= 6).length,
    },
    strong: kind === 'pair' ? summarizeStrong(unitRows, nUnits) : null,
    ciMethod:
      'goals and home-minus-away win difference: 95% Student t interval on independent unit means (pair means for gap scenarios); strong win rates: Wilson score interval',
  };
}

const mergeUnits = (ids) => {
  const merged = new Map();
  for (const id of ids) {
    for (const [unitKey, u] of scenarios.get(id).unitMap) merged.set(`${id}#${unitKey}`, u);
  }
  return merged;
};

const assertSameKind = (ids, label) => {
  const kinds = new Set(ids.map(kindOf));
  if (kinds.size > 1) throw new Error(`${label} mixes ${[...kinds].join(' and ')} scenarios`);
};

/* --------------------------------- report -------------------------------- */

const worldIds = planIds.filter(isWorldScenario);
const mirrorIds = planIds.filter((id) => id === 'mirror65' || isWorldScenario(id));
assertSameKind(worldIds, 'realAll');
assertSameKind(mirrorIds, 'mirrorAll');

const summarizeOrStub = (ids, unitMap, kind) =>
  unitMap.size === 0
    ? { scenarios: ids, kind, independentSamples: 0, games: 0, note: 'plan declares zero independent seeds' }
    : summarize(ids, unitMap, kind);

const report = {};
for (const id of planIds) {
  const { kind, unitMap } = scenarios.get(id);
  report[id] = summarizeOrStub([id], unitMap, kind);
}
report.realAll = summarizeOrStub(worldIds, mergeUnits(worldIds), 'single');
report.mirrorAll = summarizeOrStub(mirrorIds, mergeUnits(mirrorIds), 'single');

for (const w of warnings) console.error(`WARN  ${w}`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
