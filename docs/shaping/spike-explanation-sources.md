# Spike: explanation sources (whys, whens, dos and don'ts)

Status: open · Started 2026-12-06 after the Task 14 review · Runs alongside Phase 2 Tasks 15–16; it changes nothing in Milestone 0 by itself.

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

## Findings

(empty)
