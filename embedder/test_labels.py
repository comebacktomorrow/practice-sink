"""The labelling rules of labels.py, without the model: python -m unittest test_labels."""

import json
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

from labels import RELATION_ORDER, WORD, known_word, label, osa, snap, tolerance, voice_flip


class NoModel:
    def embed(self, text):
        raise AssertionError(f"the model was asked about {text!r}: this label needs none")


class Model:
    """Answers from a fixed table, as the pinned model would, and fails on anything else."""

    def __init__(self, table):
        self.table = table

    def embed(self, text):
        if text not in self.table:
            raise AssertionError(f"the model was asked about {text!r}")
        return self.table[text]


DIM = 16


def axis(i, *mix):
    v = np.zeros(DIM, dtype=np.float32)
    v[i] = 1.0
    for j, w in mix:
        v[j] += w
    return v / np.linalg.norm(v)


def terrain():
    # 域 (21510): Region, Boundary. 領 (21490): Territory, Reason's 由 (900) one letter from Region's
    # neighbour. 犯 (21390): Crime. 海 (500): Sea. 下げる (21800): To Lower. 下がる (21790): To Get
    # Lower, To Go Down; 下る (2000) To Go Down too. 被る (3000): To Be Covered. 倒す (22390) and
    # 倒れる (22560): To Knock Over, To Fall. 下がる/下げる and 倒す/倒れる are transitivity pairs.
    meanings = {
        21510: [("Region", "region"), ("Boundary", "boundary")], 21490: [("Territory", "territory")],
        900: [("Reason", "reason")], 21390: [("Crime", "crime")], 500: [("Sea", "sea")],
        21800: [("To Lower", "to lower")], 21790: [("To Get Lower", "to get lower"), ("To Go Down", "to go down")],
        2000: [("To Go Down", "to go down")], 3000: [("To Be Covered", "to be covered")],
        22390: [("To Knock Over", "to knock over")], 22560: [("To Fall", "to fall")],
        50: [("Head", "head")], 20970: [("Head", "head")],
    }
    owners = {}
    for s, ms in meanings.items():
        for m, n in ms:
            owners.setdefault(n, []).append((s, m))
    texts = sorted(owners)
    # Every English its own direction: nothing is near anything else unless a test says so.
    vectors = {t: axis(i) for i, t in enumerate(texts)}
    return SimpleNamespace(
        meanings=meanings, owners=owners, texts=texts, vectors=vectors,
        words={w for t in texts for w in WORD.findall(t)},
        matrix=np.stack([vectors[t] for t in texts]), version="v1-test", model_key="m",
        characters={21510: "域", 21490: "領", 900: "由", 21390: "犯", 500: "海", 21800: "下げる",
                    21790: "下がる", 2000: "下る", 3000: "被る", 22390: "倒す", 22560: "倒れる",
                    50: "冂", 20970: "頭"},
        # 領 and 頭 share a part (頁); 冂 is only a radical called Head.
        related={(20970, 21490): RELATION_ORDER.index("shared_component")},
        partners={21800: {21790}, 21790: {21800}, 22390: {22560}, 22560: {22390}},
        valency={21800: ["transitive"], 21790: ["intransitive"], 22390: ["transitive"], 22560: ["intransitive"]})


ALL = {21510, 21490, 900, 21390, 500, 21800, 21790, 2000, 3000, 22390, 22560, 50, 20970}


def near(t, text, weight, own=None):
    """A vector for `text` that is `weight` of the way to its own direction and the rest to `own`."""
    v = t.vectors[text] * weight
    if own is not None:
        v = v + t.vectors[own] * (1 - weight)
    return (v / np.linalg.norm(v)).astype(np.float32)


class Typo(unittest.TestCase):
    def test_the_checkers_tolerance_and_distance(self):
        self.assertEqual([tolerance("a" * n) for n in (3, 4, 5, 6, 7, 8, 14)], [0, 1, 1, 2, 2, 3, 4])
        self.assertEqual(osa("territoru", "territory"), 1)
        self.assertEqual(osa("teritroy", "territory"), 2)  # a dropped letter and a transposition

    def test_a_typo_of_another_learnt_items_english_is_that_item(self):
        # 域 answered "territoru" (2026-09-27): 領's Territory, one letter off, and it means that.
        # v5: "territoru" is no word, so it snaps to "territory" and needs no model at all.
        t = terrain()
        got = label(t, NoModel(), 21510, "territoru", ALL)
        self.assertEqual(got["text"], "Same English as 領", "spelling is corrected, not reported")
        self.assertEqual((got["class"], got["subject"], got["typo"], got["distance"], got["snapped"]),
                         ("other_item", 21490, True, 1, "territory"))

    def test_a_spelling_match_must_also_be_as_near_in_meaning(self):
        # 下げる answered "to be lowered" (2026-09-29), with 下がる not learnt: two letters from
        # 被る's "to be covered", but it means 下げる's own "to lower". v2 said 被る.
        t = terrain()
        model = Model({"to be lowered": near(t, "to lower", 0.9, "to be covered")})
        got = label(t, model, 21800, "to be lowered", ALL - {21790})
        self.assertEqual((got["text"], got["class"]), ("Near meaning (To Lower)", "M9"))

    def test_not_when_that_item_is_not_learnt_or_too_far_or_too_short(self):
        t = terrain()
        # 領 not learnt; "tent" five letters short of "territory"; "sea" has no tolerance at all.
        for typed, learnt in (("territoru", {21390}), ("tent", {21490}), ("sae", {500})):
            with self.subTest(typed=typed):
                with self.assertRaises(AssertionError):  # falls through to the model
                    label(t, NoModel(), 21510, typed, learnt)


class Snap(unittest.TestCase):
    def test_only_an_answer_with_a_word_that_is_not_english_snaps(self):
        t = terrain()
        self.assertEqual(snap(t, 21510, "territoru", ALL), "territory")
        # Every word real, even if only in another form: the model decides, as before.
        self.assertTrue(known_word(t.words, "lowered"))
        self.assertIsNone(snap(t, 21800, "to be lowered", ALL - {21790}))
        self.assertIsNone(snap(t, 21510, "to be covered", ALL))

    def test_only_to_learnt_english_or_the_asked_items_own(self):
        t = terrain()
        self.assertIsNone(snap(t, 21510, "territoru", {21390}), "領 not learnt")
        self.assertEqual(snap(t, 21490, "territoru", set()), "territory", "the asked item's own")

    def test_the_fewest_edits_then_the_closest_relation(self):
        t = terrain()
        # "hesd" is one letter from Head, which 冂 (50) and 頭 (20970) share; 頭 shares a part with 領.
        self.assertEqual(snap(t, 21490, "hesd", ALL), "head")
        got = label(t, NoModel(), 21490, "hesd", ALL)
        self.assertEqual((got["text"], got["snapped"]), ("Same English as 頭", "head"))

    def test_every_label_read_off_a_cosine_carries_its_margin(self):
        t = terrain()
        # Snapped typo: decided by its cosine to the typo's English against the asked item's.
        self.assertEqual(label(t, NoModel(), 21510, "territoru", ALL)["margin"], 1.0)
        # Mostly Region, a little Crime: Near meaning, and the nearest cut-off is NEAR (0.65).
        v = near(t, "region", 0.7, "crime")
        got = label(t, Model({"bordr zone": v}), 21510, "bordr zone", ALL)
        own = float(v @ t.vectors["region"])
        self.assertEqual(got["class"], "M9")
        self.assertAlmostEqual(got["margin"], round(min(abs(own - 0.65), abs(own - 0.45),
                                                        abs(float(v @ t.vectors["crime"]) - 0.90),
                                                        abs(float(v @ t.vectors["crime"]) - (own + 0.1))), 4), 4)


class Exact(unittest.TestCase):
    def test_exact_english_comes_before_spelling(self):
        # 領 answered "region": 域's English exactly. v2 went on to 由's Reason by spelling.
        got = label(terrain(), NoModel(), 21490, "region", ALL)
        self.assertEqual((got["text"], got["subject"], got["exact"]), ("Same English as 域", 21510, True))

    def test_among_several_owners_the_most_closely_related(self):
        # 領 answered "head": 冂 (id 50) and 頭 (20970) are both Head; 頭 shares a part with 領.
        got = label(terrain(), NoModel(), 21490, "head", ALL)
        self.assertEqual((got["text"], got["subject"]), ("Same English as 頭", 20970))
        # With nothing related, the lowest id, as before.
        self.assertEqual(label(terrain(), NoModel(), 500, "head", ALL)["subject"], 50)


class Direction(unittest.TestCase):
    def test_the_partners_exact_english_is_the_other_direction(self):
        # 倒れる answered "to knock over", eight times: 倒す's English.
        got = label(terrain(), NoModel(), 22560, "to knock over", ALL)
        self.assertEqual((got["text"], got["class"], got["subject"]),
                         ("Other direction: 倒す (transitive)", "other_direction", 22390))

    def test_among_several_owners_the_partner_is_named(self):
        # 下げる answered "to go down": 下る's English and 下がる's. 下がる is the partner.
        got = label(terrain(), NoModel(), 21800, "to go down", ALL)
        self.assertEqual(got["text"], "Other direction: 下がる (intransitive)")

    def test_the_asked_verbs_own_english_in_the_other_voice(self):
        # 下げる answered "to be lowered": no one's English, but "to lower" turned around.
        t = terrain()
        self.assertEqual(voice_flip(t, 21800, "to be lowered"), "To Lower")
        self.assertIsNone(voice_flip(t, 21800, "to be covered"))
        self.assertIsNone(voice_flip(t, 21800, "to lower"))
        got = label(t, NoModel(), 21800, "to be lowered", ALL)
        self.assertEqual((got["text"], got["flip"]), ("Other direction: 下がる (intransitive)", "To Lower"))

    def test_not_when_the_partner_is_not_learnt(self):
        got = label(terrain(), NoModel(), 22560, "to knock over", ALL - {22390})
        self.assertEqual(got["text"], "Different meaning")  # no partner to name, and no model needed

    def test_not_a_partner_is_just_another_item(self):
        got = label(terrain(), NoModel(), 21800, "to be covered", ALL)
        self.assertEqual((got["text"], got["class"]), ("Same English as 被る", "other_item"))


FIXTURE = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "meaning-labels.json"


@unittest.skipUnless(FIXTURE.exists(), "the shared fixture lives in the repository, not the image")
class Fixture(unittest.TestCase):
    """The shared cases (test/fixtures/meaning-labels.json), read as the fork's Swift copy reads them."""

    def test_every_case_gives_its_label(self):
        data = json.loads(FIXTURE.read_text())
        t = data["terrain"]
        meanings = {int(s): [tuple(m) for m in ms] for s, ms in t["meanings"].items()}
        owners = {}
        for s, ms in meanings.items():
            for m, n in ms:
                owners.setdefault(n, []).append((s, m))
        vectors = {k: np.array(v, dtype=np.float32) for k, v in t["vectors"].items()}
        texts = sorted(vectors)
        partners = {}
        for a, b in t["partners"]:
            partners.setdefault(a, set()).add(b)
            partners.setdefault(b, set()).add(a)
        terrain_ = SimpleNamespace(
            meanings=meanings, owners=owners, texts=texts, vectors=vectors,
            words={w for x in texts for w in WORD.findall(x)},
            matrix=np.stack([vectors[x] for x in texts]), version="fixture", model_key="m",
            characters={int(s): c for s, c in t["characters"].items()},
            related={(a, b): k for a, b, k in t["related"]}, partners=partners,
            valency={int(s): v for s, v in t["valency"].items()})
        for case in data["cases"]:
            with self.subTest(case=case["why"]):
                model = Model({k: np.array(v, dtype=np.float32)
                               for k, v in (case["model"] or {}).items()})
                got = label(terrain_, model, case["subject"], case["typed"], set(case["learnt"]))
                want = case["expected"]
                if want is None:
                    self.assertIsNone(got)
                    continue
                for k, v in want.items():
                    if k == "margin":
                        self.assertAlmostEqual(got[k], v, places=4)
                    else:
                        self.assertEqual(got[k], v, k)


if __name__ == "__main__":
    unittest.main()
