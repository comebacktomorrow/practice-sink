"""Writes test/fixtures/meaning-labels.json: a small terrain and a set of typed answers with the
labels labels.py gives them, so the phone's Swift copy of the rules can be checked against the same
cases (test_labels.Fixture checks this copy). Rerun after a rule change, and look at the diff:

    cd embedder && python3 make_label_fixture.py
"""

import json
from pathlib import Path

import numpy as np

from labels import VERSION, label
from test_labels import ALL, terrain

OUT = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "meaning-labels.json"


def vec(t, parts):
    """A unit vector mixing stored English directions: parts = [(text, weight), ...]."""
    v = sum(t.vectors[text] * w for text, w in parts)
    return [round(float(x), 6) for x in v / np.linalg.norm(v)]


CASES = [
    # (why, subject, typed, learnt left out, model vector parts or None)
    ("exact English of another learnt item", 21490, "region", [], None),
    ("exact English, two owners: the more closely related", 21490, "head", [], None),
    ("exact English of the partner verb", 22560, "to knock over", [], None),
    ("partner's English, partner not learnt: no model needed", 22560, "to knock over", [22390], None),
    ("the asked verb's English in the other voice", 21800, "to be lowered", [], None),
    ("snap: a non-word one letter from learnt English", 21510, "territoru", [], None),
    ("snap: tie on edits broken by relation", 21490, "hesd", [], None),
    ("no snap: that English's item not learnt, so the model decides", 21510, "territoru", [21490],
     [("territory", 0.9), ("region", 0.1)]),
    ("no snap: every word real, the model decides (v3's 'to be lowered')", 21800, "to be lowered",
     [21790], [("to lower", 0.9), ("to be covered", 0.1)]),
    ("model: near one of the asked item's meanings", 21510, "bordr zone", [],
     [("region", 0.7), ("crime", 0.3)]),
    ("model: far from everything", 21510, "a blue whale", [], [("sea", 0.5), ("crime", 0.5)]),
    ("model: close to another learnt item's English", 21510, "felony act", [],
     [("crime", 0.75), ("region", 0.25)]),
    ("too short to label", 21510, "r", [], None),
]


def main():
    t = terrain()
    cases = []
    for why, subject, typed, left_out, parts in CASES:
        learnt = sorted(ALL - set(left_out))
        model = {}
        if parts:
            from labels import normalize_meaning
            model[normalize_meaning(typed)] = vec(t, parts)

        class Model:
            def embed(self, text):
                if text not in model:
                    raise AssertionError(f"{why}: the model was asked about {text!r}")
                return np.array(model[text], dtype=np.float32)

        got = label(t, Model(), subject, typed, set(learnt))
        keep = ("text", "class", "subject", "snapped", "exact", "typo", "flip", "margin")
        cases.append({"why": why, "subject": subject, "typed": typed, "learnt": learnt,
                      "model": model or None,
                      "expected": None if got is None else {k: got[k] for k in keep if k in got}})
    fixture = {
        "about": ("Meaning-label rules (practice-sink embedder/labels.py) on a small terrain: every "
                  "English is its own direction in 16 dimensions unless a case's `model` vector mixes "
                  "them. Each case gives the typed answer, the asked subject, the learnt subjects, the "
                  "vector the model would give (only where the rules ask the model), and the label. "
                  "Written by embedder/make_label_fixture.py; checked by embedder/test_labels.py and "
                  "by the fork's Swift copy of the rules."),
        "version": VERSION,
        "cutoffs": {"near": 0.65, "far": 0.45, "other": 0.90, "other_over_asked": 0.1},
        "terrain": {
            "meanings": {str(s): [list(m) for m in ms] for s, ms in t.meanings.items()},
            "characters": {str(s): c for s, c in t.characters.items()},
            "vectors": {text: [round(float(x), 6) for x in v] for text, v in t.vectors.items()},
            "related": [[a, b, k] for (a, b), k in t.related.items()],
            "relation_order": __import__("labels").RELATION_ORDER,
            "partners": [[a, b] for a, bs in t.partners.items() for b in sorted(bs) if a < b],
            "valency": {str(s): v for s, v in t.valency.items()},
        },
        "cases": cases,
    }
    OUT.write_text(json.dumps(fixture, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(cases)} cases -> {OUT}")


if __name__ == "__main__":
    main()
