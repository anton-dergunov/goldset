# Past labelling tasks

These are the labelling pages Anton built before goldset, one per task, inside each research project. They show the range goldset must cover (R10) and which parts recur (R12). They were surveyed on 2026-12-07; paths are relative to each repo.

Almost all of them have the same shape:
- a Python stdlib `ThreadingHTTPServer`, or a single offline HTML file;
- vanilla JS with a tiny `el()`/`$()` helper;
- CSS variables with a dark mode;
- labels saved as JSON after every tap;
- reached from an iPad over the tailnet while the laptop stays awake.

That last point is the friction goldset removes.

## Catalogue

| # | Repo · path | Data | How Anton answers | Storage | Status |
|---|---|---|---|---|---|
| 1 | task-concept-retrieval · `labeller/index.html` + `server.py` | text task + icon grid (30 + 70 more) | pick and rank the icons that fit, or "no good icon"; search the whole set | JSONL event log per dataset | **pending** (T2) |
| 2 | task-concept-retrieval · `labeller/curate.html` | 3,900 icon glyphs in look-alike groups | 3-level brush (useful/somewhat/reject) with bulk "rest →" and undo | JSONL event log | done |
| 3 | acervo-llm-dictionary · `experiments/character-pictures/review.py --choose` | 6 pictures per character, strokes overlay | ★ best, or redraw with a note | `choices.json` | **pending** (T1) |
| 4 | acervo · `character-pictures/review.py --round` | pictures, blind letters | 1–5 score, two yes/partly/no questions, best, redraw | `labels.json` + hidden `key.json` | done |
| 5 | acervo · `experiments/starter-pictures/review.py` | one picture per concept | good / redraw + note | `labels.json` | done |
| 6 | acervo · `experiments/story-picture-reference/review.py` | sets of pictures per story | blind A/B/n comparison | `ratings.json` | done |
| 7 | acervo · `experiments/image_benchmark/review.py` | images embedded in static HTML | ratings | `ratings.json` (download) | done |
| 8 | acervo · `experiments/ipa-sounds/review.py` | audio + text | pick one of N recordings or none; wording fine/unclear/wrong; revisit flag | `labels.json` | done |
| 9 | acervo · `experiments/ipa-sounds/compare.py` | audio, 3 processed versions | blind best-of-3 or "same" | `processing-labels.json` | done |
| 10 | acervo · `experiments/take-verification/review.py` | audio | does it say what was asked; transcript hidden until after listening | `labels.json` | done |
| 11 | acervo · `experiments/expressive-voice/review.py` | audio takes side by side | blind ratings | `labels.json` | done |
| 12 | acervo · `experiments/expressive-voice/pairs.py` | audio pairs | blind "which sounds more X" | `pairs-labels.json` | done |
| 13 | acervo · `experiments/learner-context/review.py` | text, one sentence at a time | two questions; Cohen's κ against an LLM judge | `labels.json` | done |
| 14 | acervo · `experiments/compose-lesson-line/review.py` | text pairs | blind pairwise, to calibrate an LLM judge | `ratings.json` | done |
| 15 | lexibeat · `scripts/listening/serve.py` + `page.html`, kind `pairs` | music clips | blind A/B/same + note, switching sides keeps the position | `labels.json` (whole-file PUT) | done |
| 16 | lexibeat · same, kind `parts` | music clips | per-part rubric (6 parts × fine/meh/dislike + reason chips) + overall keep/ok/reject | `labels.json` | built |
| 17 | lexibeat · `experiments/programme_blocks/page.py` + `serve.py` | mixed text and audio cards | 1–5 per card/clip/item, tap again to clear, notes | `labels.json` | done |
| 18 | lexibeat · `out/**/ratings.csv` | audio | multi-criterion 1–5 sheet filled by hand | CSV | superseded by 15–17 |
| 19 | spoken-usage-retrieval · `experiments/target-language-speech-spans/label_server.py` | audio units, play with ±2 s context | single choice of 5 with anchors; keys 1–5 label and advance | versioned JSON with checksum | done |
| 20 | spoken-usage-retrieval · `experiments/audio-caption-reliability/review_app.py` | audio + caption | gated rubric: verdict → comparison → error and acoustic tags → corrected text | localStorage → download → import | done |
| 21 | spoken-usage-retrieval · `experiments/forced-alignment/alignment_review_app.py` | audio + karaoke highlight | 3 systems shown as blind A/B/C, each 3-level + tags, revealed after submit; repeats measure self-consistency | localStorage → download → import | done |

A further task is planned but not built: `spoken-usage-retrieval/docs/plans/11-evaluation-labeling-and-llm-judge.md`, query–clip relevance rated bad/usable/excellent with flags. It is the most complete written spec of a labelling UI and worth checking goldset against.

## What recurs, and so belongs in goldset

| Pattern | Seen in | goldset part |
|---|---|---|
| persist every tap, revisit and change | all | event log, `t.save` |
| offline draft / queue + "saved / kept on device" status | 1–2, 15, 17, 19–21 | SDK pending queue, header status |
| N / M progress, resume at the first unlabelled item | all | header, `nextUnlabelled` |
| blind letters from a hidden, seeded key | 4, 6, 9, 11, 12, 14, 15, 21 | `goldset.shuffle` |
| anti-anchoring: hide the reference or metric until the first answer | 10, 20, 21 | `rubric.js` gating |
| choice options with anchor text and a guide | 8, 19–21 | `rubric.js`, `.seg` |
| 1–5 scale, tap again to clear | 4, 17, 18 | `.scale` |
| reason chips / tags | 16, 20, 21 | `.chips` |
| free-text note | most | SDK note field convention |
| audio: segment, context, A/B switching keeping the position, Range serving | 8–12, 15–21 | `audio.js`, server Range |
| image grid, size toggle, zoom, overlay | 1–7 | `images.js` |
| ranking | 1 | `rank.js` |
| keyboard: digits label and advance, Space, J/K | 19, 1 | `goldset.keys` |
| export → page → import cycle | 19–21 | `goldset push` / `pull` |

Every one of these tasks needed a page written for it. goldset keeps that (R11) but makes each page cheaper and more consistent.
