"""Validate PES results and reproduce the Pi summary using only Node and Python stdlib."""
import collections
import json
import math
import statistics as st
import subprocess
import sys
from pathlib import Path

if len(sys.argv) < 2:
    sys.exit('Usage: python verify.py OUT_DIR [--collect]')
scripts = Path(__file__).resolve().parent
root = Path(sys.argv[1])
plan = json.loads((scripts / 'plan.json').read_text())
raw = root / 'matches.jsonl'


def seed_for(scenario, pair):
    h = 2166136261
    if scenario == 'stadium25':
        scenario = 'mirror65'
    for byte in f'670161:{scenario}:{pair}'.encode():
        h = ((h ^ byte) * 16777619) & 0xffffffff
    return h % 0x7fffffff or 1


def check(test, note):
    if not test:
        raise ValueError(note)


def save_or_check(path, data):
    if path.exists():
        check(path.read_bytes() == data, f'Mismatch: {path}')
    else:
        with path.open('xb') as f:
            f.write(data)


def key(r):
    return (r['id'], r['pair'], r['leg'])


def interval(xs):
    z = 1.95996398454
    df = len(xs) - 1
    t = z + (z**3 + z) / (4 * df) + (5 * z**5 + 16 * z**3 + 3 * z) / (96 * df**2)
    width = t * st.stdev(xs) / math.sqrt(len(xs))
    return [st.mean(xs) - width, st.mean(xs) + width]


def margin(r):
    return r['home'] - r['away']


def outcome(r):
    return (margin(r) > 0) - (margin(r) < 0)


def near(a, b, label, tol=0.0001):
    check(abs(a - b) < tol, f'{label}: {a} vs {b}')


def pct_interval(k, n):
    p, z = k / n, 1.95996398454
    return [100 * (n * p + z * z / 2 + s * z * math.sqrt(n * p * (1 - p) + z * z / 4)) / (n + z * z) for s in (-1, 1)]


if '--collect' in sys.argv:
    inputs = list(root.glob('part-*.jsonl'))
else:
    inputs = [raw]
rows = sorted((json.loads(line) for f in inputs for line in f.read_bytes().splitlines()), key=key)
wanted = {(s, p, leg): seed_for(s, p) for s, n in plan.items() for p in range(n)
          for leg in range(2 if s.startswith('gap-') else 1)}
check(len(rows) == len(wanted) == 2100, f'Incomplete run: {len(rows)} games')
check({key(r): r['seed'] for r in rows} == wanted, 'Missing, duplicate or wrong seed')
check(len(set(wanted.values())) == 1500, 'Seed collision')
groups = collections.defaultdict(list)
for r in rows:
    for side in 'HA':
        check(0 <= r['sot' + side] <= r['shots' + side] and r['xg' + side] >= 0, key(r))
    s = r['id']
    groups[s].append(r)
    if s.startswith('world'):
        groups['realAll'].append(r)
    if s.startswith('world') or s == 'mirror65':
        groups['mirrorAll'].append(r)
if '--collect' in sys.argv:
    save_or_check(raw, b''.join((json.dumps(r, separators=(',', ':')) + '\n').encode() for r in rows))

result = subprocess.check_output(['node', str(scripts / 'analyze.mjs'), str(raw)])
stats = json.loads(result)
check(set(stats) == set(groups), 'Scenario mismatch')
for s, games in groups.items():
    u = stats[s]
    step = 2 if s.startswith('gap-') else 1
    n = len(games)
    check(u['games'] == n and u['independentSamples'] == n//step, s)
    wdl = [sum(outcome(r) == i for r in games) for i in (1, 0, -1)]
    check(wdl == [u['results'][k] for k in ('homeWins', 'draws', 'awayWins')], s)
    totals = [r['home'] + r['away'] for r in games]
    near(st.mean(totals), u['goals']['meanTotal'], s)
    near(st.mean(map(margin, games)), u['goals']['meanHomeMinusAway'], s)
    near(100 * (wdl[0] - wdl[2]) / n, u['homeMinusAwayWinPp'], s)
    for col, field in [('xg', 'xg'), ('shots', 'shots'), ('sot', 'shotsOnTarget')]:
        near(st.mean(r[col + 'H'] + r[col + 'A'] for r in games), u[field]['meanPerGame'], s)
    check(u['scorelines'] == {'nilNil': totals.count(0), 'sixPlus': sum(g>=6 for g in totals)}, s)
    for values, bounds in [(totals, u['goals']['ci95']),
                           ([100 * outcome(r) for r in games], u['homeMinusAwayWinCi95Pp'])]:
        units = [st.mean(values[i: i + step]) for i in range(0, n, step)]
        for a, b in zip(interval(units), bounds):
            near(a, b, s, 0.0002)
    if step == 2:
        v = u['strong']
        strong = [outcome(r) * (-1)**r['leg'] for r in games]
        check([strong.count(i) for i in (1, 0, - 1)] == [v[k] for k in ('wins', 'draws', 'losses')], s)
        for unit, prefix in [(strong, ''), (strong[::2], 'home'), (strong[1::2], 'away')]:
            rate = unit.count(1) / len(unit)
            near(rate * 100, v[prefix + 'WinPct' if prefix else 'winPct'], s, 0.00501)
            bounds = v[prefix + 'WinCi95Pct' if prefix else 'winCi95Pct']
            for a, b in zip(pct_interval(rate * (n//2), n//2), bounds):
                near(a, b, s, 0.00501)
    print(s, n, 'goals', u['goals']['meanTotal'], 'H/D/A', wdl, 'H-A pp', u['homeMinusAwayWinPp'],
          'strong %', u['strong']['winPct'] if step == 2 else '-')
save_or_check(root / 'summary.json', result)


def estimate(values):
    return [round(x, 5) for x in [st.mean(values), *interval(values)]]


def details(s, games):
    gap = s.startswith('gap-')
    total = [r['home'] + r['away'] for r in games]

    def oriented(g):
        return -1 if gap and g['leg'] else 1

    a = [r['away'] if oriented(r) < 0 else r['home'] for r in games]
    b = [t - x for x, t in zip(a, total)]

    def units(v):
        return [(x + y) / 2 for x, y in zip(v[::2], v[1::2])] if gap else v

    data = {
        'sides': 'strong/weak' if gap else 'home/away',
        'goalsFor': round(st.mean(a), 5), 'goalsAgainst': round(st.mean(b), 5),
        'goalDifference': estimate(units([x - y for x, y in zip(a, b)])),
        'goalsLessXG': estimate(units([t - r['xgH'] - r['xgA'] for t, r in zip(total, games)])),
        'maxTotal': max(total), 'tenPlus': sum(x>=10 for x in total),
        'fivePlusMargin': sum(abs(margin(r))>=5 for r in games),
    }
    if gap:
        data['strongWinHomeLessAwayPp'] = estimate([
            100 * ((outcome(h) > 0) - (outcome(a) < 0)) for h, a in zip(games[::2], games[1::2])
        ])
    else:
        for k, fn in [('homeWinPct', lambda r: 100 * (outcome(r) > 0)), ('awayWinPct', lambda r: 100 * (outcome(r) < 0))]:
            data[k] = estimate(list(map(fn, games)))
    return data


diag = {s: details(s, g) for s, g in groups.items()}
control = groups['mirror65'][:len(groups['stadium25'])]
treatment = groups['stadium25']
check([g['seed'] for g in treatment] == [g['seed'] for g in control], 'Mismatched controls')
diag['stadiumControl'] = details('control', control)
diag['stadiumEffect'] = {
    k: estimate([fn(t) - fn(c) for t, c in zip(treatment, control)])
    for k, fn in [('homeWinPp', lambda g: 100 * (outcome(g) > 0)), ('awayWinPp', lambda g: 100 * (outcome(g) < 0)),
                 ('winGapPp', lambda g: 100 * outcome(g)), ('goalDifference', margin),
                 ('goals', lambda g: g['home'] + g['away'])]
}
save_or_check(root / 'details.json', (json.dumps(diag, indent=2) + '\n').encode())
print('Paired stadium changes [mean, lower, upper]', diag['stadiumEffect'])
print('PASS: 2100 PES games; 1500 unique seeds; all paired legs, stadium controls and statistics verified.')
