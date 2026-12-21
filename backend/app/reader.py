"""Type Club note threads in published Markdown."""
import re
from html import escape

# The editor and the older suggestion exporter both store the whole thread
# in attributes of an empty span. Quoted values may contain line breaks or >.
_NOTE = re.compile(
    r"""(?P<start><span\s+class\s*=\s*["']suggestion-note["'])"""
    r"""(?:[^<>"']|"[^"]*"|'[^']*')*>(?:</span\s*>)?""",
    re.IGNORECASE,
)


_SPAN = re.compile(r"""</span\s*>|<span\b(?:[^<>"']|"[^"]*"|'[^']*')*>""", re.IGNORECASE)
_CHANGE = re.compile(r"""<span\s+class\s*=\s*["']suggestion-(insert|delete)["']""", re.IGNORECASE)


def reader_markdown(source: str) -> str:
    source = _NOTE.sub("", source)
    if "suggestion-" not in source.lower():
        return source
    # Unaccepted insertions stay invisible. A proposed deletion leaves the
    # original passage in the article. Preserve ordinary nested spans.
    stack = []
    out = []
    start = hidden = 0
    for match in _SPAN.finditer(source):
        tag = match.group()
        if not hidden:
            out.append(source[start:match.start()])
        if tag.startswith("</"):
            kind = stack.pop() if stack else None
            if kind == "insert":
                hidden -= 1
        else:
            change = _CHANGE.match(tag)
            kind = change[1].lower() if change else None
            stack.append(kind)
            if kind == "insert":
                hidden += 1
        if not hidden and not kind:
            out.append(tag)
        start = match.end()
    if not hidden:
        out.append(source[start:])
    return "".join(out)


# ID 0 was also used for named external contributors. Preserve explicit
# signatures, but replace the desktop placeholders used before sign-in.
_LOCAL_NAMES = {"", "Advisor", "Советчик", "Anonymous", "Без имени"}
_ATTRIBUTE = re.compile(r"""\s+([\w-]+)\s*=\s*("[^"]*"|'[^']*')""")


def attribute_local_notes(source: str, user_id: int, nickname: str) -> str:
    def assign(match: re.Match) -> str:
        tag = match.group()
        # Parse whole attributes so quoted note text cannot be mistaken for a signature.
        authors = [attr for attr in _ATTRIBUTE.finditer(tag)
                   if attr[1].lower() in ("data-sug-author-id", "data-sug-author-name")]
        for attr in authors:
            value = attr[2][1:-1].strip()
            placeholders = ("", "0") if attr[1].lower().endswith("-id") else _LOCAL_NAMES
            if value not in placeholders:
                return tag
        for attr in reversed(authors):
            tag = tag[:attr.start()] + tag[attr.end():]
        signature = f' data-sug-author-id="{user_id}" data-sug-author-name="{escape(nickname)}"'
        return match["start"] + signature + tag[len(match["start"]):]

    return _NOTE.sub(assign, source)
