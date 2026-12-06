# Spike: explanation sources (whys, whens, dos and don'ts)

Status: answered 2026-12-06 (ES-Q1–Q7; choices are the founder's) · Started 2026-12-06 after the Task 14 review · Runs alongside Phase 2 Tasks 15–16; it changes nothing in Milestone 0 by itself.

Founder's request:
- On the Wikibooks panel: "Do not render the whole page... Only show the relevant comment to the move that was made".
- "something that could explain the whys and whens to the user in a direct, succinct manner".
- "Can't we mine movement descriptions and rationales from other free resources? If not, then find a way to generate peer-reviewed descriptions and rationales, dos and don'ts for possible movements and sequences."

## Context

Principle 3 and D5 (DIRECTIVES §2, §3) say explanations come from people, not AI. Sentences filled in from game data are allowed when labelled "from game data". Today the only public source is Wikibooks "Chess Opening Theory" (§6). DIRECTIVES 1.12 shows a short excerpt of the page for the move: its first sentences, about 300 characters, and a link to the rest.

Wikibooks has three limits:
- Its pages are written as articles, not as short notes per move.
- Many deep positions have only a stub or no page: 139 stubs, and no page for most positions past move 8.
- Its first sentences are not always about why or when to play the move.

A first search on 2026-12-06 found:

| Source | Licence | What it offers | Limits |
|---|---|---|---|
| Wikipedia articles on named openings | CC BY-SA 4.0 | Edited lead paragraphs, one per opening (e.g. "Sicilian Defence") | One per opening, not per move |
| Public-domain books (Project Gutenberg: [Staunton, *The Blue Book of Chess*](https://www.gutenberg.org/ebooks/16377); [Capablanca, *Chess Fundamentals*](https://www.gutenberg.org/ebooks/33870); [Edward Lasker, *Chess Strategy*](https://www.gutenberg.org/etext/5614)) | Public domain in the US; other countries differ (Edward Lasker died in 1981) | Notes on individual moves, written by people | 1860s–1920s theory, descriptive notation; few lines played at 800–999 today |
| Lichess studies | Authors keep their rights; the [terms of service](https://lichess.org/terms-of-service) license content to Lichess, not to third parties | Comments on each move from many authors | Only usable when an author opts in (§6, "later") |
| Ready-made datasets of opening explanations | None found under an open licence | — | The [ChessGPT data](https://huggingface.co/datasets/Waterhorse/chess_data/raw/main/README.md) withholds its annotated commercial sources and draws on Lichess studies |

## Goal

For each way of giving short whys, whens, dos and don'ts, learn:
- how much of the founder's repertoires it covers;
- what its licence and credit require;
- what it would take to build.

That gives the founder the facts to choose. Choosing is not part of the spike.

## Questions

| # | Question |
|---|----------|
| **ES-Q1** | **Data-derived dos and don'ts.** Using only the committed bundle (`data/bundles/2025-09-800-rapid.sqlite.gz`, 800–999 rapid; nothing from Hugging Face), how is a "common mistake at your level" defined? For example: a move played in at least X% of games from a position, whose win% after the move is at least Y below the best move's (Lichess's win-probability formula), and whose game score is below Z. How is a "good alternative" defined, and a "when" (the continuations people play next, with their shares)? For each definition, how many cards in White 1.e4, White 1.d4 and Black 1.e4 c5 at the defaults get at least one line? Which X, Y and Z keep these lines rare enough to matter? |
| **ES-Q2** | **Sentence templates.** What fixed templates turn ES-Q1's numbers into short lines? Each template states numbers only (share, score, evaluation, the next moves) and never a reason (no "because", no tempo or threats; D5). Each line ends "(from game data)". Show 10 real lines from the bundle, filled in by code, for review. |
| **ES-Q3** | **Wikipedia.** How many lesson names (deepest ECO names) in the three repertoires have a Wikipedia article of their own? How long is each lead? Is there a title-matching rule that never gives a wrong article? The MediaWiki API, credit line and request rules are the same as for Wikibooks (`origin=*`, `Api-User-Agent`). |
| **ES-Q4** | **Public-domain books.** Which books have per-move notes on openings? In which countries is each public domain: the US, plus the countries the founder names? Of the positions in the three repertoires, how many have a note in them once the notation is converted? What would converting descriptive notation cost? Is any of it still useful at 800–999? |
| **ES-Q5** | **Opt-in studies.** How would a Lichess study author grant a licence (for example CC BY-SA 4.0, by a line in the study or a form)? How would the app read a study's comments by position (study PGN export)? How would credit appear? This is §6 "later"; the question is only what it would take. |
| **ES-Q6** | **Reviewed writing.** If the founder chose to reopen D5, what would "peer-reviewed" text need? Who writes and who reviews (the founder, titled players, community votes as in §6 "later")? How is the review recorded and shown? What licence would the text carry? How would it be marked in the app? What is the cost per 100 positions? This question describes the path only; whether to reopen D5 is the founder's decision. |
| **ES-Q7** | **Where each fits.** For each source, what does it need from the pipeline, the bundle (new tables or meta) and the app? Could it fit after Milestone 0 (Phase 3), or does it need the public version? |

## Rules for the spike itself

- No AI-written chess text anywhere: not in this document, the report, sample lines or test fixtures. Sample lines are templates filled by code from bundle numbers. Quotes from sources are short, credited, and used only to show their form.
- Data comes from the committed bundle. The real bundle build and Hugging Face are never touched locally (CLAUDE.md).
- Analysis code lives under `tools/pipeline/research/` (like the practical-evaluation spike) or in a throwaway script. Its outputs are tables and numbers.

## Acceptance

The spike is complete when we can describe:
- the definitions of a common mistake, a good alternative and a when, with their thresholds, the number of cards in the three repertoires that would show a line, and 10 sample lines filled in from the bundle;
- for Wikipedia, public-domain books and opt-in studies: their coverage of the three repertoires, their licence and credit, and the work needed;
- what a reviewed-writing path would require, if the founder reopens D5;
- where each source fits in the phases (§13).

## Findings (2026-12-06; tables in `spike-explanation-sources-report.md`)

Repertoires at the plan's defaults (coverage 1 in 100, minGames 50, depth 12, advantage stop 60%): White 1.e4 has 65 cards, White 1.d4 59, Black 1.e4 c5 46. All numbers below come from the committed bundle or from the sources named; no chess text was written.

| # | Answer | Tables |
|---|---|---|
| ES-Q1 | **Common mistake at your level:** a move other than yours, played in ≥ 5% of the position's games, ≥ 10 win% points below the best move (the size Lichess's own code calls a "Mistake": 0.2 on its [−1, 1] scale), with ≥ 50 games behind it (minGames applied to the move) and a score below 45%. **Good alternative:** a move within 4 win% of the best (§5.1 "sound"), played in ≥ 10% of games, ≥ 50 games, scoring above your move by more than two standard errors; never at a move your pick sets. **When:** after your move, the replies that are cards, most played first, each with your next move; shown when ≥ 2 replies of ≥ 10% lead to different next moves. Optional: **their common mistake**, the same mistake rule applied to the reply that led to the card. Cards with a line (1.e4 / 1.d4 / 1.e4 c5): mistake **8 / 3 / 3**, alternative **8 / 3 / 0**, when **11 / 7 / 6**, their mistake 4 / 0 / 0; any line **26 of 65 (40%) / 12 of 59 (20%) / 9 of 46 (20%)**. Why these thresholds: looser rules put a line on almost every other card (mistake at 5 points with no score rule: 28 of 65 1.e4 cards; alternative scoring "≥ yours": 27 / 24 / 14), tighter ones leave the Sicilian with none (mistake at 15 points: 0 of 46). The mistakes found are backed by a median of 446 / 170 / 77 games and score 37% / 32% / 40% on average. Games are the limit for the Sicilian: only 30 of its 46 cards have ≥ 50 games behind your move (1.e4: 64 of 65), median 290 games at a card (1.e4: 3,231). | Q1.1–Q1.9 |
| ES-Q2 | Four fixed templates (T1 mistake, T2 alternative, T3 their mistake, T4 when) state only shares, engine evaluations, scores, game counts and next moves, and end "(from game data)". Ten lines filled in by code from the bundle are in Q2.1. The word "mistake" would appear only as a heading for the rule (Lichess's term for its size); the lines themselves hold numbers only. | T1–T4, Q2.1 |
| ES-Q3 | Of the 48 lesson names, **17 have a Wikipedia article of their own** (1.e4: 11 of 27 names, 13 of 34 lessons, 24 of 65 cards; 1.d4: 5 of 15, 6 of 34, 9 of 59; 1.e4 c5: 3 of 9, 6 of 24, 13 of 46). Every name has a family article (the part before the colon). Leads: own articles 233–2,192 characters (median 653), family articles 85–2,364 (median 974). **Rule:** candidates only from the name's own parts ("Family: V1, …, Vn" → the full name, "Family, Vn", "Vn"; Defense/Defence; hyphen/en dash), resolved through redirects; reject disambiguation pages, redirects to a section and pages without a "chess opening" category; then accept only if the article's lead contains the ECO line's moves. **Check:** without the last step the rule matched 21 names, 2 of them wrong (a general "Exchange variation" article; the article on another position for Petrov's Defense: Three Knights Game); the lead check removed both, and also 2 right matches whose lead has no moves (English Defence, London System). The 17 kept titles were read against their names by hand. Credit as for Wikibooks: title, link, history, CC BY-SA 4.0. | Q3.1–Q3.3 |
| ES-Q4 | Best candidate: ***The Blue Book of Chess*** (revised edition 1910, Gutenberg #16377): public domain in the US (published before 1931) and in life + 70 countries (Staunton died 1874; the 1910 reviser is not named, and an anonymous work runs 70 years from publication). Lines by opening with text between moves. Converted automatically: 5,402 of 5,538 moves (97.5%) with a ~350-line converter. It reaches **26 of 65 / 8 of 59 / 7 of 46 cards**, plays your move at 18 / 5 / 5 of them, and has a note detected at 8 / 1 / 1. Cost left: the 136 moves not converted, and each note's own moves (written in the same verbose notation inside the text) rewritten or glossed by hand, about 1–2 days for this book (estimate: 136 moves and 224 notes at 1–2 min each). Other books: *Chess Strategy* (Edward Lasker, 1915) reaches 5 / 4 / 1 cards and is **not** public domain in life + 70 countries until 2052 (Lasker died 1981); *Chess Fundamentals* (Capablanca, died 1942) is public domain in both but has little opening theory; *Modern Chess Openings* 1911–1916 (Griffith died 1955, White 1920) is public domain in both since 2026, but exists only as scans (OCR and tables). Whether 1870–1910 prose helps at 800–999 is for the founder to judge; the coverage numbers say where it would appear. | Q4.1–Q4.3 |
| ES-Q5 | Reading: `GET lichess.org/api/study/{id}.pgn` returns every chapter with comments (`comments=true`) and side lines, CORS open, no token for public studies; comments are keyed by the position after their move, as Wikibooks pages are. Grant: **A)** a fixed licence line written by the author in the study (e.g. "CC BY-SA 4.0" and their username), accepted only from a list in the repository that the founder checks; or **B)** a form behind Lichess sign-in on the later backend, storing username, study, licence and date. Credit under each comment: author (linked), study and chapter (linked), licence. Without a grant, D15 applies. | Q5.1 |
| ES-Q6 | Path only. Human-written notes with a second reviewer fit D5 as it stands (§6 "community comments … later"); machine drafts reviewed by people need principle 3 and D5 reopened and a label of their own. Both need: a record per note (position key, text, author, reviewer, date; plus model and draft for the second), CC BY-SA 4.0 text, "Written by X, reviewed by Y" in the app. Estimated (not measured) cost per 100 positions: ~12 hours for writing and review, ~5–8 hours for checking machine drafts plus building the drafting step. The three repertoires have 170 cards. | Q6.1 |
| ES-Q7 | Data lines need no pipeline or bundle change (the `moves` and `positions` tables hold every number), only core functions and display: Phase 3, right after Milestone 0. Wikipedia needs a committed name → title index and a live fetch like Wikibooks, plus a line in §6 and §10: Phase 5. Blue Book notes need a one-off conversion and hand review, stored as a public-domain file by position: Phase 5. Opt-in studies: option A in Phase 5, option B in Phase 9. Reviewed writing: Phase 9; the founder's own notes already fit §6 (own PGNs). | Q7.1 |

**For the founder to decide:**
1. Data lines: which of T1–T4 to show, at these thresholds or others, and whether the heading "mistake" is acceptable under D5.
2. Wikipedia: add it as a source (17 of 48 lesson names, plus family articles for all) with the matching rule above.
3. Books: whether the Blue Book's coverage (notes at 8 / 1 / 1 cards) is worth about 1–2 days of conversion, and which countries count for public domain.
4. Opt-in studies: option A or B, and when.
5. Reviewed writing: whether to reopen D5 at all (this spike does not recommend either way).

## Decision (founder, 2026-12-06)

- **Lines from game data** (ES-Q1/Q2: common mistake, good alternative, when, their mistake, at the thresholds above) come in **Phase 3**, after Milestone 0.
- **Studies whose authors opt in** come in **Phase 5**, by option A: a licence line in the study, accepted only from a list in the repository that the founder approves.
- **Wikipedia** and **public-domain books** are not planned.
- **D5 stays closed**: no reviewed machine drafts.

`DIRECTIVES.md` §6 and §13 updated (1.13).
