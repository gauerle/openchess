"""SAN moves from Lichess movetext (comments, move numbers, NAGs and the result removed)."""

import re

COMMENT = re.compile(r"\{[^}]*\}")
SKIP = re.compile(r"^(\d+\.+|\$\d+|1-0|0-1|1/2-1/2|\*)$")


def sans_from_movetext(movetext: str) -> list[str]:
    return [tok for tok in COMMENT.sub(" ", movetext).split() if not SKIP.match(tok)]
