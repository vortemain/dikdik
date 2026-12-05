"""Large tool results: a head and tail stay in the conversation, the full text goes to a file.

A long command log or web page is mostly read once. Keeping all of it in context makes every
later model call pay for it again; keeping only a preview loses it. Saving the full text by
content hash and leaving its path in the conversation costs one local read to go back to it.
"""

import hashlib
import json
from pathlib import Path
from typing import Callable

INLINE_LIMIT = 30 * 1024
PAGE_CHARS, PAGE_CHARS_MAX = 8000, 20000  # web page text sent per web_fetch call: default and largest
PAGE_TURNS = 6       # model turns after which a page read earlier is shortened to its head
PAGE_HEAD = 600      # characters of page text kept when it is shortened
PAGE_NOTE = "[Earlier web page, shortened to save context."
HEAD_BYTES, TAIL_BYTES = 16000, 8000
FOLDER = "tool-output"


def saver(root: Path) -> Callable[[str], str]:
    """Save text under ``root/tool-output`` by content hash; return the path relative to root."""
    def save(text: str) -> str:
        data = text.encode("utf-8")
        relative = f"{FOLDER}/{hashlib.sha256(data).hexdigest()[:24]}.txt"
        target = Path(root) / relative
        if not target.is_file():
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = target.with_suffix(".tmp")
            temporary.write_bytes(data)
            temporary.replace(target)
        return relative
    return save


def readable(result) -> str:
    """Long text fields as plain text after the rest as JSON, without JSON escaping."""
    if not isinstance(result, dict):
        return json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True)
    long = {key: value for key, value in result.items() if isinstance(value, str) and len(value) > 500}
    rest = {key: value for key, value in result.items() if key not in long}
    return json.dumps(rest, ensure_ascii=False, indent=1, sort_keys=True) + "".join(f"\n\n--- {key} ---\n{value}" for key, value in sorted(long.items()))


def content(result, encoded: str, save: Callable[[str], str] | None = None) -> str:
    """The JSON observation when small; otherwise a bounded, readable form of the result."""
    return encoded if len(encoded.encode("utf-8")) <= INLINE_LIMIT else bounded(readable(result), save)


def bounded(text: str, save: Callable[[str], str] | None = None) -> str:
    """``text`` unchanged when small; otherwise a header, its head and its tail."""
    size = len(text.encode("utf-8"))
    if size <= INLINE_LIMIT:
        return text
    path = None
    if save is not None:
        try:
            path = save(text)
        except OSError:
            path = None
    where = (f" The full output is saved as `{path}`: open it with read_document (use find, or offset with "
             f"max_chars up to 20000) instead of running the tool again." if path else
             " The middle was not kept; narrow the request to see it.")
    data = text.encode("utf-8")
    head = data[:HEAD_BYTES].decode("utf-8", "ignore")
    tail = data[-TAIL_BYTES:].decode("utf-8", "ignore")
    header = (f"[Tool output was {size:,} bytes; showing the first {len(head):,} and last {len(tail):,} of its "
              f"{len(text):,} characters.{where}]")
    return f"{header}\n{head}\n[... {len(text) - len(head) - len(tail):,} characters omitted ...]\n{tail}"


def _whole(value, default, low, high):
    return min(max(value, low), high) if type(value) is int else default


def page_window(page: dict, offset=0, max_chars=None) -> dict:
    """A fetched page with only ``max_chars`` of its text from ``offset``, ended at a line break
    when one is near, and where the next part starts. Pages cost every later model call their
    full size, and most questions are answered by the opening part of the main content. JSON
    keeps the larger default: part of a JSON document cannot be parsed."""
    text = page.get("text")
    if not isinstance(text, str):
        return page
    start = _whole(offset, 0, 0, len(text))
    size = _whole(max_chars, PAGE_CHARS_MAX if "json" in str(page.get("content_type")) else PAGE_CHARS, 500, PAGE_CHARS_MAX)
    end = min(start + size, len(text))
    if end < len(text):
        brk = text.rfind("\n", start + size * 7 // 10, end)
        end = brk + 1 if brk > 0 else end
    window = {**page, "text": text[start:end], "offset": start, "total_chars": len(text), "truncated": end < len(text)}
    window.pop("next_offset", None)
    window.pop("more", None)
    if end < len(text):
        window.update(next_offset=end, more=f"Showing characters {start:,}-{end:,} of {len(text):,}. If the answer "
                      f"is not here, call web_fetch with the same url and offset={end} for the next part.")
    return window


def shrink_pages(messages: list[dict], turns: int = PAGE_TURNS) -> int:
    """Shorten, in place, web_fetch pages the model read ``turns`` or more model turns ago to their
    head and URL; returns the bytes saved. Each page is shortened once, so the provider's prompt
    cache is rebuilt once per page rather than every step. The model can fetch it again."""
    urls, later, saved = {}, 0, 0
    for message in reversed(messages):
        role = message.get("role")
        if role == "assistant":
            for call in message.get("tool_calls") or []:
                function = call.get("function") or {}
                if function.get("name") == "web_fetch" and call.get("id") in urls:
                    try:
                        url = json.loads(function.get("arguments") or "{}").get("url")
                    except (ValueError, AttributeError):
                        url = None
                    urls[call["id"]] = url if isinstance(url, str) else ""
            later += 1
        elif role == "tool" and later >= turns:
            content = message.get("content")
            if isinstance(content, str) and len(content) > PAGE_HEAD * 3 and not content.startswith(PAGE_NOTE):
                urls[message.get("tool_call_id")] = None
    for message in messages:
        url = urls.get(message.get("tool_call_id")) if message.get("role") == "tool" else None
        if url is None:
            continue
        content = message["content"]
        head = content[:PAGE_HEAD * 2]
        short = (f"{PAGE_NOTE} Call web_fetch again with url {url} (and offset) if you need more than this "
                 f"opening.]\n{head}\n[... {len(content) - len(head):,} characters not kept ...]")
        saved += len(content.encode("utf-8")) - len(short.encode("utf-8"))
        message["content"] = short
    return saved
