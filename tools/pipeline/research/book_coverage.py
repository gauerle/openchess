"""Explanation-sources spike, ES-Q4: how much of the three repertoires a public-domain book covers.

Reads a Project Gutenberg plain-text chess book (kept outside the repository), finds its numbered
move lines in descriptive notation, converts them to moves with python-chess, and replays them into
position keys (`board.epd()`, as `opening_pipeline.keys.position_key`). Then counts the repertoire
positions and cards (from the JSON written by packages/core/scripts/research/explanation-lines.ts)
that the book's lines reach, and those followed by a note (text between move lines, or a "?" / "!"
/ "(best)" mark on the move). Prints numbers only; no book text is written anywhere.

Usage (from tools/pipeline):
  .venv/bin/python -I -m research.book_coverage BOOK.txt FORMAT FIRST_LINE LAST_LINE REPS.json
FORMAT is "verbose" ("P. to K's 4th.", the Blue Book of Chess) or "short" ("P-K4", Chess Strategy).
"""

import json
import re
import sys
from collections import Counter

import chess

FILES = {"QR": 0, "QKt": 1, "QB": 2, "Q": 3, "K": 4, "KB": 5, "KKt": 6, "KR": 7}
PIECES = {"P": chess.PAWN, "Kt": chess.KNIGHT, "N": chess.KNIGHT, "B": chess.BISHOP, "R": chess.ROOK,
          "Q": chess.QUEEN, "K": chess.KING}
HOME = {0: "QR", 1: "QKt", 2: "QB", 3: "Q", 4: "K", 5: "KB", 6: "KKt", 7: "KR"}
ORDINALS = {"sq": "1", "square": "1", "2d": "2", "2nd": "2", "3d": "3", "3rd": "3", "4th": "4",
            "5th": "5", "6th": "6", "7th": "7", "8th": "8"}


def verbose_to_short(text: str) -> str:
    """ "K's Kt. to B's 3d. (ch.)" -> "KKt-B3"; "Q. takes P." -> "QxP"; "Castles." -> "Castles"."""
    t = re.sub(r"\([^)]*\)", " ", text)
    t = t.replace("’", "'").replace("'s", " ").replace("'", " ")
    t = re.sub(r"\b(sq|square|2d|2nd|3d|3rd|4th|5th|6th|7th|8th)\b\.?", lambda m: ORDINALS[m.group(1)], t)
    t = t.replace(" to ", " - ").replace(" takes ", " x ")
    t = re.sub(r"\band\b.*$", "", t)
    t = t.replace(".", " ")
    t = re.sub(r"\s+", "", t).rstrip(",;:")
    return t


def short_clean(text: str) -> tuple[str, bool]:
    """Strips check and quality marks; returns the move and whether it carried a mark."""
    marked = bool(re.search(r"[?!]", text))
    t = text.replace("×", "x").replace(":", "x").replace("--", "-")
    t = re.sub(r"\([^)]*\)", "", t)
    t = re.sub(r"(ch|\+|[?!]+|dis|double)\.?$", "", t.strip())
    t = re.sub(r"(ch|\+|[?!]+)", "", t)
    t = re.sub(r"\s+", "", t)
    return t, marked


DESC = re.compile(r"^(?P<q>(?:K(?!t)|Q)?(?:Kt|B|R)?)(?P<p>Kt|P|B|R|Q|K)(?P<op>[-x])(?P<t>.+)$")


def parse(desc: str) -> dict | None:
    if desc.lower().startswith("castle"):
        return {"castle": "Q" if "Q" in desc[6:] else "K" if "K" in desc[6:] else "?"}
    if desc in ("O-O", "OO"):
        return {"castle": "K"}
    if desc in ("O-O-O", "OOO"):
        return {"castle": "Q"}
    m = DESC.match(desc)
    if not m:
        return None
    q, p, op, t = m.group("q"), m.group("p"), m.group("op"), m.group("t")
    # "KKt" as a whole piece name (no qualifier split) is handled by the regex: q="K", p="Kt".
    out = {"piece": p, "q": q, "op": op}
    if op == "-":
        sq = re.match(r"^(his|her)?(K(?!t)|Q)?(Kt|B|R)?([1-8])$", t)
        if not sq:
            return None
        out["own"], out["wing"], out["fp"], out["rank"] = sq.group(1), sq.group(2), sq.group(3), int(sq.group(4))
    else:
        tg = re.match(r"^((?:K(?!t)|Q)?(?:Kt|B|R)?)(P|Kt|B|R|Q)(?:/.*|ep|enpassant)?$", t)
        if not tg:
            return None
        out["tq"], out["tp"] = tg.group(1), tg.group(2)
    return out


def split_q(q: str) -> tuple[str | None, str | None]:
    """ "KB" -> ("K", "B"); "Kt" -> (None, "Kt"); "Q" -> ("Q", None)."""
    m = re.match(r"^(K(?!t)|Q)?(Kt|B|R)?$", q)
    return (m.group(1), m.group(2)) if m else (None, None)


def files_for(wing: str | None, fp: str | None) -> set[int]:
    if wing and fp:
        return {FILES[wing + fp]}
    if fp:
        return {FILES["Q" + fp], FILES["K" + fp]}
    if wing:
        return {FILES[wing]}
    return set(range(8))


def matches(board: chess.Board, ids: dict[int, str], d: dict) -> list[chess.Move]:
    color = board.turn
    if "castle" in d:
        castles = [m for m in board.legal_moves if board.is_castling(m)]
        if d["castle"] == "?":
            return castles  # "Castles." alone: converted only when one side is legal
        long = d["castle"] == "Q"
        return [m for m in castles if long == (chess.square_file(m.to_square) < 4)]
    ptype = PIECES[d["piece"]]
    out = []
    for m in board.legal_moves:
        if board.piece_type_at(m.from_square) != ptype or board.is_castling(m):
            continue
        q = d["q"]
        if q:
            if ptype == chess.PAWN:
                wing, fp = split_q(q)
                if chess.square_file(m.from_square) not in files_for(wing, fp):
                    continue
            else:
                home = ids.get(m.from_square)
                if home is not None and not home.startswith(q):
                    continue
        if d["op"] == "-":
            if board.is_capture(m):
                continue
            wing, fp = d["wing"], d["fp"]
            if d["own"]:
                home = ids.get(m.from_square, d["piece"])
                wing = wing or (home[0] if home[0] in "KQ" else None)
                if fp is None and len(home) > 1:
                    fp = home[1:]
            rank = d["rank"] if color == chess.WHITE else 9 - d["rank"]
            if chess.square_rank(m.to_square) != rank - 1:
                continue
            if chess.square_file(m.to_square) not in files_for(wing, fp):
                continue
        else:
            if not board.is_capture(m):
                continue
            victim_sq = m.to_square
            if board.is_en_passant(m):
                victim_sq = chess.square(chess.square_file(m.to_square), chess.square_rank(m.from_square))
            if board.piece_type_at(victim_sq) != PIECES[d["tp"]]:
                continue
            tq = d["tq"]
            if tq:
                if d["tp"] == "P":
                    wing, fp = split_q(tq)
                    if chess.square_file(victim_sq) not in files_for(wing, fp):
                        continue
                else:
                    home = ids.get(victim_sq)
                    if home is not None and not home.startswith(tq):
                        continue
        out.append(m)
    return out


def initial_ids() -> dict[int, str]:
    ids = {}
    for f, name in HOME.items():
        ids[chess.square(f, 0)] = name
        ids[chess.square(f, 7)] = name
    return ids


def play(board: chess.Board, ids: dict[int, str], m: chess.Move) -> None:
    if board.is_castling(m):
        rank = chess.square_rank(m.from_square)
        if chess.square_file(m.to_square) == 6:
            ids[chess.square(5, rank)] = ids.pop(chess.square(7, rank), "KR")
        else:
            ids[chess.square(3, rank)] = ids.pop(chess.square(0, rank), "QR")
    ids.pop(m.to_square, None)
    if m.from_square in ids:
        ids[m.to_square] = ids.pop(m.from_square)
    board.push(m)


MOVE_LINE = re.compile(r"^(\s*)(\d+)\.\s+(\S.*)$")


def columns(line: str, fmt: str) -> list[tuple[int, str, bool]] | None:
    """[(ply, move text, black)] for a move line; None for prose."""
    m = MOVE_LINE.match(line)
    if not m:
        return None
    indent, n, rest = len(m.group(1)), int(m.group(2)), m.group(3)
    parts = re.split(r"\s{2,}", rest.strip())
    if fmt == "verbose":
        out = []
        first_black = indent >= 25
        # The second column carries its own number: "1. P. to K's 4th."
        for i, part in enumerate(parts):
            pm = re.match(r"^(\d+)\.\s+(.*)$", part)
            text = pm.group(2) if pm else part
            black = first_black or i > 0
            out.append((2 * (n - 1) + (1 if black else 0), text, black))
        return out
    out = []
    if parts and parts[0].startswith("..."):
        parts = parts[1:]
        if parts:
            out.append((2 * (n - 1) + 1, parts[0], True))
        return out
    for i, part in enumerate(parts[:2]):
        out.append((2 * (n - 1) + i, part, i == 1))
    return out


def scan(path: str, fmt: str, first: int, last: int):
    lines = open(path, encoding="utf8").read().splitlines()[first - 1 : last]
    positions: set[str] = set()
    noted: set[str] = set()
    plies = failures = ambiguous = 0
    fail_kinds: Counter = Counter()
    keys: list[str] = [chess.Board().epd()]
    moves: list[chess.Move] = []
    broken = True
    pending_note = False
    for raw in lines:
        if not raw.strip():
            continue
        cols = columns(raw, fmt)
        if cols is None:
            # Prose or a diagram line: a note on the last parsed position.
            if not broken and re.search(r"[a-z]{3}", raw) and "|" not in raw:
                if pending_note:
                    noted.add(keys[-1])
                    pending_note = False
            continue
        for ply, text, _black in cols:
            if ply <= len(moves):
                # The next move, a new line (ply 0), or a variation from an earlier ply of the
                # current line (`moves` holds only converted moves, so it is a valid prefix).
                moves = moves[:ply]
                keys = keys[: ply + 1]
                broken = False
            else:
                broken = True
                continue
            desc, marked = (verbose_to_short(text), "(best" in text) if fmt == "verbose" else short_clean(text)
            if desc in ("", "...", "…"):
                continue
            d = parse(desc)
            board = chess.Board()
            ids = initial_ids()
            for mv in moves:
                play(board, ids, mv)
            cands = matches(board, ids, d) if d else []
            if len(cands) != 1:
                failures += 1
                if not d:
                    fail_kinds["not parsed"] += 1
                elif cands:
                    ambiguous += 1
                    fail_kinds["ambiguous"] += 1
                else:
                    fail_kinds["no legal match"] += 1
                broken = True
                continue
            play(board, ids, cands[0])
            moves.append(cands[0])
            keys.append(board.epd())
            positions.add(board.epd())
            plies += 1
            pending_note = True
            if marked:
                noted.add(board.epd())
    positions.add(chess.Board().epd())
    return positions, noted, plies, failures, fail_kinds


INLINE_TOKEN = re.compile(r"(\d+)\.\s*(\.\.\.)?\s*([^,;]+?)(?:,\s*([^;]+?))?\s*(?:;|$)")


def scan_inline(path: str, first: int, last: int):
    """Move runs written inside prose, "1. P-K4, P-K4; 2. P-KB4, PxP; ...", from move 1 only."""
    text = "\n".join(open(path, encoding="utf8").read().splitlines()[first - 1 : last])
    positions: set[str] = set()
    noted: set[str] = set()
    plies = failures = 0
    for para in re.split(r"\n\s*\n", text):
        flat = re.sub(r"\s+", " ", para)
        for start in re.finditer(r"(?<![\d.])1\.\s*P-", flat):
            board, ids, expect = chess.Board(), initial_ids(), 1
            pos = start.start()
            while True:
                m = INLINE_TOKEN.match(flat, pos)
                if not m or int(m.group(1)) != expect or m.group(2):
                    break
                ok = True
                for part in (m.group(3), m.group(4)):
                    if part is None:
                        continue
                    part = part.split(" ")[0] if part.count("-") + part.count("x") <= 1 else part
                    desc, marked = short_clean(part)
                    d = parse(desc)
                    cands = matches(board, ids, d) if d else []
                    if len(cands) != 1:
                        failures += 1
                        ok = False
                        break
                    play(board, ids, cands[0])
                    positions.add(board.epd())
                    plies += 1
                    if marked:
                        noted.add(board.epd())
                if not ok or m.group(4) is None:
                    break
                expect += 1
                pos = m.end()
                while pos < len(flat) and flat[pos] == " ":
                    pos += 1
            if plies:
                noted.add(board.epd())
    return positions, noted, plies, failures


def after_move(path: list[str], move: str) -> tuple[str, str]:
    board = chess.Board()
    for u in path:
        board.push_uci(u)
    before = board.epd()
    board.push_uci(move)
    return before, board.epd()


def main() -> None:
    path, fmt, first, last, reps_path = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
    positions, noted, plies, failures, kinds = scan(path, fmt, first, last)
    if fmt == "short":
        p2, n2, pl2, f2 = scan_inline(path, first, last)
        positions |= p2
        noted |= n2
        plies += pl2
        failures += f2
        kinds["inline runs: not converted"] = f2
    print(json.dumps({"plies_converted": plies, "moves_not_converted": failures, "kinds": kinds,
                      "book_positions": len(positions), "noted_positions": len(noted)}))
    for rep in json.load(open(reps_path)):
        tree = set(rep["positions"])
        cards = rep["cards"]
        reached = sum(1 for c in cards if c["key"] in positions)
        line = sum(1 for c in cards if after_move(c["path"], c["move"])[1] in positions)
        note = sum(1 for c in cards if c["key"] in noted or after_move(c["path"], c["move"])[1] in noted)
        print(json.dumps({"repertoire": rep["label"], "tree_positions": len(tree),
                          "tree_positions_in_book": len(tree & positions),
                          "tree_positions_with_note": len(tree & noted),
                          "cards": len(cards), "cards_reached": reached,
                          "cards_whose_move_the_book_plays": line, "cards_with_note": note}))


if __name__ == "__main__":
    main()
