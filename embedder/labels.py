"""Meaning labels for wrong answers, for the phone's post-review summary (PLAN.md, "Asking the
sink"). The phone labels what it can by itself: another learnt item's exact English. What needs a
language model, a typed answer's nearness in English to the asked item's meanings or to another
item's, is asked of this service through the receiver (POST /v1/labels).

Everything that decides a vector comes from the terrain file (kanji-terrain FORMAT.md, phase T4a):
the model, its files and their hashes, the text put before each string, the pooling. The model's
files are mounted beside it. At start the service embeds a sample of the file's own meanings and
refuses to serve unless it reproduces the published vectors (cosine 0.9999 or better, the
recipe's rule for another runtime), so the cosines here mean what the terrain's calibration says.

Typed answers never leave this machine and are never written down here: the phone already sends
them to the sink, and this only reads them.

The embedding code follows kanji-terrain `neural/embedder.py` and the meaning rule
`terrain/text.py` at kanji-terrain commit 905c7a1, rewritten here rather than imported (the
repositories do not import each other).
"""

import hashlib
import json
import os
import re
import sqlite3
import sys
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

import numpy as np

# v2 (2026-09-27): a typed answer within the checker's typo tolerance of another learnt item's
# English is that item's English ("territoru" for 域: 領's Territory), found before the model runs.
# v3 (2026-09-29, docs/proposals/LABELS-V3-AND-NEAR-MISS.md): exact English first; a spelling
# match must also be as near in meaning as the asked item's own English (下げる "to be lowered" is
# not 被る's "to be covered"); and an item that is the asked verb's transitivity partner, or the
# asked verb's own English in the other voice, is "Other direction: 下がる (intransitive)".
# v4 (2026-10-04, docs/proposals/LABELS-V4.md): among learnt items sharing the English, the one most
# closely related to the asked item, by RELATION_ORDER (得 "benefit" is the word 得, not 利); and a
# spelling match says "Same English as 領", no "(typo)": spelling is corrected, not reported.
# v5 (2026-11-23, Japanese Apps "Meaning labels on the phone: snap first (plan)"): a typed answer
# with a word that is not English the terrain knows (a likely typo) is snapped to the learnt
# items' English it most likely meant, by the checker's own tolerance and the v4 order, and that
# English's stored vector stands in for the model's; the phone does the same with no model. Every
# label read off a cosine also carries its margin: how far the deciding cosines sit from the
# nearest cut-off (NEAR, FAR, OTHER, or the other item 0.1 above the asked one).
VERSION = "meaning_labels_v5"
# Strongest first. Measured on 95 answers with several exact matches: David's item 77 by subject id,
# 87 by this order, 85 by the phone's own ranking (LABELS-V4.md §2.1).
RELATION_ORDER = ["transitivity_pair", "twin", "shared_kanji", "has_component", "shared_component",
                  "same_slot_part", "visually_similar", "shape_neighbour", "close_meaning",
                  "shared_meaning", "near_synonym"]
# Against the pinned model's calibration (quantiles 5/25/50/75/95%): unrelated glosses 0.28 0.35
# 0.40 0.46 0.57; two meanings of one WaniKani item 0.46 0.60 0.72 0.83 0.95. NEAR sits above
# nearly every unrelated pair; FAR at the unrelated median; OTHER is a near-duplicate.
NEAR = 0.65
FAR = 0.45
OTHER = 0.90
THREADS = 4


def _is_swift_whitespace(ch):
    return ch == "\t" or unicodedata.category(ch) == "Zs"


def normalize_meaning(text):
    """The terrain's meaning_rule (AnswerChecker.normalizedString for a meaning)."""
    start, end = 0, len(text)
    while start < end and _is_swift_whitespace(text[start]):
        start += 1
    while end > start and _is_swift_whitespace(text[end - 1]):
        end -= 1
    s = text[start:end].lower()
    return s.replace("-", " ").replace(".", "").replace("'", "").replace("/", "")


class Embedder:
    """One string at a time, on the CPU, exactly as the recipe says."""

    def __init__(self, recipe, model_dir):
        # Imported here, so the labelling rules can be tested without the model's runtime.
        import onnxruntime as ort
        import tokenizers

        root = Path(model_dir)
        for rel, sha in recipe["files"].items():
            digest = hashlib.sha256()
            with open(root / rel, "rb") as f:
                for block in iter(lambda: f.read(1 << 20), b""):
                    digest.update(block)
            if digest.hexdigest() != sha:
                raise SystemExit(f"{rel}: sha256 differs from the terrain's recipe")
        self.prefix = recipe["prefix"]
        self.pooling = recipe["pooling"]
        self.tokenizer = tokenizers.Tokenizer.from_file(str(root / recipe["tokenizer"]))
        self.tokenizer.no_padding()
        self.tokenizer.enable_truncation(recipe["max_tokens"])
        options = ort.SessionOptions()
        options.intra_op_num_threads = THREADS
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.log_severity_level = 3
        self.session = ort.InferenceSession(str(root / recipe["graph"]), options,
                                            providers=["CPUExecutionProvider"])
        self.inputs = [i.name for i in self.session.get_inputs()]
        self.cache = {i.name: [1 if d == "batch_size" else 0 if not isinstance(d, int) else d
                               for d in i.shape]
                      for i in self.session.get_inputs() if i.name.startswith("past_key_values")}
        self.output = recipe["graph_output"]
        self.lock = Lock()

    def embed(self, text):
        encoding = self.tokenizer.encode(self.prefix + text)
        ids = np.array([encoding.ids], dtype=np.int64)
        feeds = {"input_ids": ids, "attention_mask": np.ones_like(ids)}
        if "token_type_ids" in self.inputs:
            feeds["token_type_ids"] = np.zeros_like(ids)
        if "position_ids" in self.inputs:
            feeds["position_ids"] = np.arange(ids.shape[1], dtype=np.int64)[None, :]
        for name, shape in self.cache.items():
            feeds[name] = np.zeros(shape, dtype=np.float32)
        with self.lock:
            hidden = self.session.run([self.output], feeds)[0][0]
        vector = {"cls": hidden[0], "mean": hidden.mean(axis=0),
                  "last_token": hidden[-1]}[self.pooling].astype(np.float32)
        return vector / np.float32(np.linalg.norm(vector))


class Terrain:
    """The asked items' meanings and the published vectors, from one terrain file."""

    def __init__(self, path):
        db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        self.version = db.execute("SELECT value FROM meta WHERE key = 'version'").fetchone()[0]
        key, recipe = db.execute("SELECT key, recipe FROM embedding_model").fetchone()
        self.model_key, self.recipe = key, json.loads(recipe)
        self.vectors = {t: np.frombuffer(v, dtype="<f4")
                        for t, v in db.execute("SELECT text, vector FROM meaning_vector")}
        self.characters = dict(db.execute("SELECT id, characters FROM subject"))
        # Accepted meanings only: primary, secondary, and the auxiliary ones WaniKani still takes.
        self.meanings = {}
        for subject, meaning, normalized in db.execute(
                "SELECT subject, meaning, normalized FROM subject_meaning "
                "WHERE meaning_type != 'blacklist' ORDER BY subject, position"):
            if normalized in self.vectors:
                self.meanings.setdefault(subject, []).append((meaning, normalized))
        self.texts = sorted(self.vectors)
        # Every word of every stored English: what counts as a real word for the snap.
        self.words = {w for t in self.texts for w in WORD.findall(t)}
        self.matrix = np.stack([self.vectors[t] for t in self.texts])
        self.owners = {}
        for subject, entries in self.meanings.items():
            for meaning, normalized in entries:
                self.owners.setdefault(normalized, []).append((subject, meaning))
        # Transitivity pairs (下がる/下げる), both ways, with each side's valency.
        self.partners, self.valency = {}, {}
        for a, b, evidence in db.execute(
                "SELECT a, b, evidence FROM relation WHERE type = 'transitivity_pair'"):
            e = json.loads(evidence)
            self.partners.setdefault(a, set()).add(b)
            self.partners.setdefault(b, set()).add(a)
            self.valency[a], self.valency[b] = e["a"]["valency"], e["b"]["valency"]
        # How closely two items are related: the strongest relation's place in RELATION_ORDER.
        self.related = {}
        for i, kind in enumerate(RELATION_ORDER):
            for a, b in db.execute("SELECT a, b FROM relation WHERE type = ?", (kind,)):
                self.related.setdefault((min(a, b), max(a, b)), i)

    def verify(self, embedder, count=6):
        """The runtime reproduces the file: a fixed sample of its own meanings."""
        step = max(1, len(self.texts) // count)
        for text in self.texts[::step][:count]:
            cosine = float(embedder.embed(text) @ self.vectors[text])
            if cosine < 0.9999:
                raise SystemExit(f"'{text}' embeds at {cosine:.6f} of the published vector")


def tolerance(accepted):
    """The checker's typo tolerance, measured on the accepted meaning (kanji-terrain FORMAT.md,
    "Meaning comparisons"): 0 edits up to 3 characters, 1 up to 5, 2 up to 7, 2 + n // 7 beyond."""
    n = len(accepted)
    if n <= 3:
        return 0
    if n <= 5:
        return 1
    if n <= 7:
        return 2
    return 2 + n // 7


def osa(a, b):
    """Levenshtein with adjacent transposition (optimal string alignment), as the checker counts."""
    rows = [list(range(len(b) + 1))]
    for i in range(1, len(a) + 1):
        row = [i] + [0] * len(b)
        for j in range(1, len(b) + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            row[j] = min(rows[-1][j] + 1, row[j - 1] + 1, rows[-1][j - 1] + cost)
            if i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                row[j] = min(row[j], rows[-2][j - 2] + 1)
        rows.append(row)
    return rows[-1][-1]


def typo_of_another(terrain, subject_id, text, learnt):
    """(distance, subject, meaning, normalized) when `text` is, within the checker's tolerance but not exactly,
    a learnt item's accepted English, the nearest (then the most closely related, then the lowest id); else None. An answer the
    asked item itself would accept that way was not wrong, so none is looked for then."""
    for _, normalized in terrain.meanings.get(subject_id, []):
        if 0 < osa(text, normalized) <= tolerance(normalized):
            return None
    best = None
    for normalized, owners in terrain.owners.items():
        tol = tolerance(normalized)
        if tol == 0 or abs(len(normalized) - len(text)) > tol or normalized == text:
            continue
        d = osa(text, normalized)
        if d > tol:
            continue
        for s, meaning in owners:
            if s != subject_id and (learnt is None or s in learnt):
                close = terrain.related.get((min(s, subject_id), max(s, subject_id)), len(RELATION_ORDER))
                if best is None or (d, close, s) < best[:3]:
                    best = (d, close, s, meaning, normalized)
    return best and (best[0],) + best[2:]


WORD = re.compile(r"[a-z]+")
# A word the terrain's English holds only in another form ("lowered", "presenting") is still a word.
SUFFIXES = ("s", "es", "ed", "d", "ing", "ly", "er", "ers", "est", "ness")


def known_word(words, w):
    if w in words:
        return True
    for suffix in SUFFIXES:
        if w.endswith(suffix) and len(w) > len(suffix) + 1:
            stem = w[:-len(suffix)]
            if stem in words or stem + "e" in words or (
                    len(stem) > 2 and stem[-1] == stem[-2] and stem[:-1] in words):
                return True
    return False


def snap(terrain, subject_id, text, learnt):
    """The learnt items' English a likely typo stands for, or None (v5). Only an answer with a
    word the terrain's English does not know is a typo; it snaps to the English within the
    checker's tolerance with the fewest edits, then the asked item's own, then the most closely
    related item (RELATION_ORDER), then the lowest id. Grading is untouched: this only chooses
    which stored vector stands for the answer."""
    if all(known_word(terrain.words, w) for w in WORD.findall(text)):
        return None
    best = None
    for normalized, owners in terrain.owners.items():
        tol = tolerance(normalized)
        if tol == 0 or abs(len(normalized) - len(text)) > tol or normalized == text:
            continue
        d = osa(text, normalized)
        if d > tol:
            continue
        for s, _ in owners:
            if s == subject_id:
                close = -1
            elif learnt is None or s in learnt:
                close = terrain.related.get((min(s, subject_id), max(s, subject_id)), len(RELATION_ORDER))
            else:
                continue
            if best is None or (d, close, s, normalized) < best:
                best = (d, close, s, normalized)
    return best and best[3]


VOICE = ("to be ", "to get ", "to become ")


def voice_flip(terrain, subject_id, text):
    """The asked verb's own English in the other voice ("to be lowered" against "to lower"), or
    None: an answer starting "to be / to get / to become" whose verb begins as one of the asked
    item's own does."""
    for prefix in VOICE:
        if text.startswith(prefix):
            word = text[len(prefix):].split(" ")[0]
            for meaning, normalized in terrain.meanings.get(subject_id, []):
                if normalized.startswith("to ") and not normalized.startswith(VOICE):
                    verb = normalized[3:].split(" ")[0]
                    if len(verb) >= 3 and word.startswith(verb[:max(3, len(verb) - 1)]):
                        return meaning
    return None


def label(terrain, embedder, subject_id, typed, learnt):
    """What the summary shows for one wrong meaning answer, or None when there is nothing to say.
    The first that applies:
    - Exactly another learnt item's English: "Same English as 域"; among several, the one most
      closely related to the asked item (RELATION_ORDER), then the lowest id.
    - The asked verb's transitivity partner, named by any rule here, or the asked verb's own
      English in the other voice: "Other direction: 下がる (intransitive)".
    - Within the checker's typo tolerance of another learnt item's English, and at least as near
      it in meaning as to the asked item's own English: "Same English as 領" (`typo` marks it).
    - Nearly another learnt item's English, and nearer than any of the asked item's:
      "Close to 利 (Profit)".
    - Near one of the asked item's own meanings: "Near meaning (Territory)", M9.
    - Far from all of them: "Different meaning", M10.
    """
    asked = terrain.meanings.get(subject_id)
    text = normalize_meaning(typed)
    if not asked or len(text) < 2:
        return None
    base = {"version": VERSION, "terrain": terrain.version, "model": terrain.model_key}
    known = lambda s: s != subject_id and (learnt is None or s in learnt)
    partners = sorted(p for p in terrain.partners.get(subject_id, ()) if known(p))

    def named(subject, text, **extra):
        name = terrain.characters.get(subject) or "?"
        if subject in partners:
            valency = "/".join(terrain.valency.get(subject) or [])
            return {**base, **extra, "text": f"Other direction: {name}" + (f" ({valency})" if valency else ""),
                    "class": "other_direction", "subject": subject}
        return {**base, **extra, "text": text.format(name), "class": "other_item", "subject": subject}

    exact = sorted(s for s, _ in terrain.owners.get(text, []) if known(s))
    if exact:
        closeness = lambda s: terrain.related.get((min(s, subject_id), max(s, subject_id)), len(RELATION_ORDER))
        pick = next((s for s in exact if s in partners), None) or min(exact, key=lambda s: (closeness(s), s))
        return named(pick, "Same English as {}", exact=True)
    flipped = voice_flip(terrain, subject_id, text)
    if flipped and partners:
        return named(partners[0], "", flip=flipped)

    vector = terrain.vectors.get(text)
    snapped = None
    if vector is None:
        snapped = snap(terrain, subject_id, text, learnt)
        vector = terrain.vectors[snapped] if snapped else embedder.embed(text)
    own = max(((float(vector @ terrain.vectors[n]), m) for m, n in asked), key=lambda x: x[0])
    result = {"asked_cosine": round(own[0], 4), "asked_meaning": own[1]}
    if snapped:
        result["snapped"] = snapped

    typo = typo_of_another(terrain, subject_id, text, learnt)
    if typo:
        cosine = float(vector @ terrain.vectors[typo[3]])
        if cosine >= own[0]:
            return named(typo[1], "Same English as {}", **result, typo=True, distance=typo[0],
                         meaning=typo[2], cosine=round(cosine, 4),
                         margin=round(cosine - own[0], 4))

    other, nearest_other = None, None
    cosines = terrain.matrix @ vector
    for i in np.argsort(-cosines)[:50]:
        c = float(cosines[i])
        if any(known(s) for s, _ in terrain.owners.get(terrain.texts[i], [])):
            nearest_other = c if nearest_other is None else nearest_other
        if c < OTHER:
            if nearest_other is not None:
                break
            continue
        for s, meaning in terrain.owners.get(terrain.texts[i], []):
            if known(s):
                other = (c, s, meaning)
                break
        if other:
            break
    # How far the deciding cosines sit from a cut-off: the phone shows a label this close as a
    # close call when it worked it out itself.
    edges = [abs(own[0] - NEAR), abs(own[0] - FAR)]
    if nearest_other is not None:
        edges += [abs(nearest_other - OTHER), abs(nearest_other - (own[0] + 0.1))]
    result["margin"] = round(min(edges), 4)

    if other and other[0] > own[0] + 0.1:
        text = "Same English as {}" if other[0] >= 0.99 else "Close to {} (" + other[2] + ")"
        return named(other[1], text, **result, cosine=round(other[0], 4))
    if own[0] >= NEAR:
        return {**base, **result, "text": f"Near meaning ({own[1]})", "class": "M9"}
    if own[0] < FAR and not other:
        return {**base, **result, "text": "Different meaning", "class": "M10"}
    return None


def make_handler(terrain, embedder):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # nothing typed is ever logged
            pass

        def _reply(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path == "/health":
                return self._reply(200, {"ok": True, "version": VERSION, "terrain": terrain.version})
            self._reply(404, {"error": "not found"})

        def do_POST(self):
            if self.path != "/labels":
                return self._reply(404, {"error": "not found"})
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))))
                learnt = set(body["learnt"]) if isinstance(body.get("learnt"), list) else None
                labels = {}
                for item in body["items"][:50]:
                    labels[str(item["id"])] = label(terrain, embedder, int(item["subject_id"]),
                                                    str(item["typed"]), learnt)
            except (KeyError, TypeError, ValueError):
                return self._reply(400, {"error": "bad request"})
            self._reply(200, {"labels": labels})

    return Handler


def main():
    terrain = Terrain(os.environ["TERRAIN_FILE"])
    embedder = Embedder(terrain.recipe, os.environ["MODEL_DIR"])
    terrain.verify(embedder)
    port = int(os.environ.get("PORT", "8790"))
    print(f"labels {VERSION}: terrain {terrain.version}, model {terrain.model_key}, "
          f"verified; listening on {port}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), make_handler(terrain, embedder)).serve_forever()


if __name__ == "__main__":
    sys.exit(main())
