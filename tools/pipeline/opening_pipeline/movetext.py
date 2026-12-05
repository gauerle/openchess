"""SAN moves from Lichess movetext (comments, move numbers, NAGs, annotation glyphs and the result removed)."""

import re

COMMENT = re.compile(r"\{[^}]*\}")
SKIP = re.compile(r"^(\d+\.+|\$\d+|1-0|0-1|1/2-1/2|\*)$")
GLYPHS = "!?"  # Lichess's analysed games mark moves "e4?!", "Qh5??"; python-chess rejects them


def sans_from_movetext(movetext: str) -> list[str]:
    return [tok.rstrip(GLYPHS) for tok in COMMENT.sub(" ", movetext).split() if not SKIP.match(tok)]
