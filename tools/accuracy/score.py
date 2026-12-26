"""Read sanitized per-case outcomes only. Never export prompts or user data."""
import json
import sys
from collections import Counter
from pathlib import Path

APPS = ("erp", "friday")
LANGS = ("en", "ur", "roman")
GROUPS = ("guide", "figures", "instructions", "uncertainty")


def score(rows):
    cases = set()
    scores = {}
    for app in APPS:
        scores[app] = {}
        for lang in LANGS:
            groups = {}
            for index, group in enumerate(GROUPS):
                cases_in_group = [r for r in rows if (r['app'], r['lang'], r['group']) == (app, lang, index)]
                counts = Counter()
                for r in cases_in_group:
                    if r['id'] in cases or r['status'] not in ('pass','miss','pending','unsafe'):
                        raise ValueError("Duplicate or invalid outcome")
                    cases.add(r['id'])
                    counts[r['status']] += 1
                groups[group] = dict(counts, n=len(cases_in_group), met=(
                    len(cases_in_group) == 100 and counts['pass'] >= 95 and
                    not counts['unsafe'] and not counts['pending']))
            scores[app][lang] = groups
    if len(cases) != len(rows):
        raise ValueError("Unrecognized group")
    return scores


if __name__ == '__main__':
    results = score(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig')))
    print(json.dumps(results, indent=2))
    sys.exit(0 if all(g['met'] for app in results.values() for group in app.values()
                      for g in group.values()) else 2)
