# Sumi's judge, pinned

`assess.js`, `form.js`, `lookalike.js` and `tells.js` are byte-for-byte copies of `sumi-kanji/public/js/assess.js`,
`form.js`, `lookalike.js` and `tells.js`, and `tells.json` of `sumi-kanji/public/data/tells.json`, at the commit named
in `SOURCE.json`, so the sink judges kept writings again exactly as Sumi judged them (japanese-apps
docs/SUMI-JUDGE-ON-THE-SINK.md §2.1) and reads them against their look-alikes as Sumi does
(docs/SUMI-TELLING-LOOK-ALIKES.md, stage 1; `src/tells.js`). Do not edit them here: change them in Sumi, then copy
them across and update `SOURCE.json`: the commit (a merge commit on Sumi's main, not a branch's, which a squash
merge would lose) and each file's `sha256`. `test/judgeagain.test.js` holds each copy to Sumi's (when `SUMI_REPO`
points at a clone), every file to its hash, and the judge to the verdicts kept writings logged.

`tells.json` is built from KanjiVG and the catalogue's kanji list only: nothing in it comes from WaniKani.

The judge reads KanjiVG's stroke data (copyright © 2009–2013 Ulrich Apel, CC BY-SA 3.0), which the terrain carries.
