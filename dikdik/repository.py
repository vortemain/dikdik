"""Bounded text snapshots. Repository content is data, never instructions."""

import ast
import codecs
import fnmatch
import functools
import hashlib
import itertools
import os
import re
import stat
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath


EXCLUDED = {"node_modules", "__pycache__", "dist", "build", "vendor", "venv"}
MAX_TEXT_FILE_BYTES = 256_000
MAX_PREVIEW_BYTES = 4_000_000
TEXT = {"." + ext for ext in """
py pyi pyw ts tsx mts cts js jsx mjs cjs json jsonc jsonl toml md markdown mdx txt rst adoc asciidoc
yaml yml css scss sass less styl html htm xhtml xml xsl xslt xsd svg vue svelte astro rs lock
go mod sum java kt kts scala sc cs csx fs fsx fsi vb vbs swift m mm h c cc cpp cxx hpp hxx hh ino
rb erb rake gemspec php php3 php4 php5 phtml blade pl pm pod r rmd jl lua nim nims zig dart
sh bash zsh fish ksh csh ps1 psm1 psd1 bat cmd sql pgsql sqlite graphql gql proto thrift
ex exs erl hrl clj cljs cljc edn el lisp lsp scm ss rkt hs lhs ml mli re rei elm purs p6 raku
pas pp d di f for f77 f90 f95 f03 f08 cob cbl ada adb ads v sv svh vhd vhdl asm s inc
cmake mk mak gradle groovy gvy gsp properties ini cfg conf cnf hcl tf tfvars nix dhall
tex latex bib sty cls typ org wikitext mediawiki diff patch feature cucumber robot
awk sed ahk au3 applescript osa scpt coffee litcoffee sol move vy wgsl glsl vert frag geom tesc tese comp
cl cu cuh metal vala vapi hx haxe hack hh pug jade haml slim mustache hbs handlebars liquid
q qml pro pri prf vim vimrc tcl tk tsv csv log abnf as asc apib avdl bnf capnp ceylon cr dts
ebnf gcode gms gss http hlsl hy icl ics iml j2 jinja jinja2 jison ld lds lean ll lsl mat
mo monkey n ncl odin pde pony prg ps rib roboconf rq sparql st step stp tap ttl turtle wat
""".split()}
TEXT_NAMES = {"dockerfile", "containerfile", "makefile", "gnumakefile", "justfile", "jenkinsfile", "gemfile", "rakefile", "procfile", "vagrantfile", "brewfile", "license", "licence", "readme", "authors", "copying"}


def is_text_file(path: Path | PurePosixPath) -> bool:
    name = path.name.lower()
    return path.suffix.lower() in TEXT or name in TEXT_NAMES or name.startswith(("dockerfile.", "containerfile."))

# Optional Rust accelerator (crates/dikdik-index). If the `dikdik_index`
# extension is importable, `inventory()` uses it and falls back to the
# pure-Python walk on any exception. The Python path remains canonical:
# the Rust output is validated through the same `_snapshot_limits` and
# NUL/sort invariants, so a semantic mismatch raises rather than silently
# returning a different snapshot.
# `scripts/build_native.py` places the build inside this package.
try:
    from . import dikdik_index as _rust_index  # type: ignore[attr-defined]
except ImportError:
    try:
        import dikdik_index as _rust_index  # type: ignore[import-not-found]
    except ImportError:
        _rust_index = None
# Old installed native binaries used a narrower set of file types. Do not let
# an otherwise healthy accelerator silently hide new languages or ignore rules.
if _rust_index is not None and getattr(_rust_index, "TEXT_POLICY_VERSION", 0) != 2:
    _rust_index = None
INDEXER = "rust" if _rust_index is not None else "python"
SECRET = ("*secret*", "*credential*", "*.pem", "*.key", "*.p12", "*.pfx", "*id_rsa*", "*id_ed25519*", "*.env*", "*token*")
RESERVED_NAMES = {"con", "prn", "aux", "nul", "conin$", "conout$"} | {f"{prefix}{number}" for prefix in ("com", "lpt") for number in range(1, 10)}


def approved_root(value: str) -> Path:
    original = Path(value).absolute()
    for part in (original, *original.parents):
        if part.is_symlink() or part.is_junction():
            raise ValueError("Workspace ancestors must not be symlinks or junctions")
    root = original.resolve(strict=True)
    if not root.is_dir() or root == Path(root.anchor):
        raise ValueError("Approve a project directory, not a drive root")
    return root


def _ignore_rules(directory: Path, root: Path, inherited: list[tuple[str, str]]) -> list[tuple[str, str]]:
    rules = list(inherited)
    for filename in (".gitignore", ".dikdikignore"):
        ignore = directory / filename
        if ignore.is_file() and not ignore.is_symlink() and ignore.stat().st_size <= 65536:
            base = directory.relative_to(root).as_posix()
            for line in ignore.read_text(encoding="utf-8", errors="replace").splitlines():
                line = line.strip()
                if line and not line.startswith(("#", "!")):
                    rules.append(("" if base == "." else base + "/", line.strip("/")))
    return rules


SECRET_NAME = re.compile("|".join(f"(?:{fnmatch.translate(pattern)})" for pattern in SECRET), re.IGNORECASE).match


@functools.lru_cache(maxsize=256)
def _rule_groups(rules: tuple[tuple[str, str], ...]) -> tuple:
    """Each folder's ignore patterns as one compiled fnmatch.fnmatch rule, case-insensitive where the
    platform's paths are; a large .gitignore otherwise costs a match per pattern per path."""
    patterns: dict[str, list[str]] = {}
    for base, pattern in rules:
        patterns.setdefault(base, []).append(f"(?:{fnmatch.translate(pattern)})")
    flags = re.IGNORECASE if os.name == "nt" else 0
    return tuple((base, re.compile("|".join(group), flags).match) for base, group in patterns.items())


def _ignored(relative: str, rules: list[tuple[str, str]]) -> bool:
    for base, match in _rule_groups(tuple(rules)):
        if relative.startswith(base):
            rest = relative[len(base):]
            if match(rest) or any(match(part) for part in rest.split("/")):
                return True
    return False


def _new_path(value: str) -> PurePosixPath:
    if not isinstance(value, str) or not value or len(value.encode("utf-8")) > 1024:
        raise ValueError("New file path must contain 1–1024 UTF-8 bytes")
    path = PurePosixPath(value)
    if path.is_absolute() or path.as_posix() != value or len(path.parts) > 41 or not is_text_file(path):
        raise ValueError("New file requires a canonical relative supported text path")
    for part in path.parts:
        normalized = unicodedata.normalize("NFKC", part).lower()
        if (part in {".", ".."} or normalized.startswith(".") or normalized in EXCLUDED
                or part.endswith((".", " ")) or len(part.encode("utf-8")) > 255
                or any(not char.isprintable() or char in '\\:<>"|?*~' for char in part)
                or normalized.split(".")[0].rstrip(" .") in RESERVED_NAMES
                or any(fnmatch.fnmatch(normalized, pattern) for pattern in SECRET)):
            raise ValueError("New file path is reserved, excluded or unsafe")
    return path


def can_create_file(root: Path, value: str, *, existing_ok: bool = False) -> bool:
    """Read-only project policy; refuse ignored or existing unindexed paths. ``existing_ok`` accepts a
    regular file that is already there, for files the agent's own command just created."""
    try:
        path = _new_path(value)
        root = approved_root(str(root))
        directory = root
        rules: list[tuple[str, str]] = []
        for index, part in enumerate(path.parts):
            rules = _ignore_rules(directory, root, rules)
            if _ignored("/".join(path.parts[:index + 1]), rules):
                return False
            target = directory / part
            if target.is_symlink() or target.is_junction():
                return False
            if index == len(path.parts) - 1:
                return not os.path.lexists(target) or (existing_ok and target.is_file())
            if os.path.lexists(target) and not target.is_dir():
                return False
            if target.exists() and target.resolve(strict=True).relative_to(root).as_posix() != "/".join(path.parts[:index + 1]):
                return False
            directory = target
    except (OSError, ValueError):
        return False
    return False


def _snapshot_limits(files: dict[str, str], *, max_file_bytes=256000, max_total_bytes=8_000_000, max_files=1000) -> None:
    if len(files) > max_files:
        raise ValueError(f"Snapshot exceeds {max_files} text files")
    total = 0
    for text in files.values():
        if not isinstance(text, str) or "\x00" in text:
            raise ValueError("File content must be UTF-8 text without NUL bytes")
        try:
            size = len(text.encode("utf-8"))
        except UnicodeError:
            raise ValueError("File content must be valid UTF-8 text") from None
        if size > max_file_bytes:
            raise ValueError(f"File exceeds {max_file_bytes // 1000}KB buffered-edit budget")
        total += size
    if total > max_total_bytes:
        raise ValueError(f"Snapshot exceeds {max_total_bytes // 1_000_000}MB buffered-edit budget")


def create_file(files: dict[str, str], path: str, content: str, *, limits: dict | None = None) -> dict[str, str]:
    _new_path(path)
    folded = path.casefold()
    if any(folded == existing.casefold() or folded.startswith(existing.casefold() + "/") or existing.casefold().startswith(folded + "/") for existing in files):
        raise ValueError("New file would overwrite a file or collide with a directory")
    parents = path.split("/")[:-1]
    for existing in files:
        existing_parents = existing.split("/")[:-1]
        for depth in range(1, min(len(parents), len(existing_parents)) + 1):
            current = "/".join(parents[:depth])
            previous = "/".join(existing_parents[:depth])
            if current.casefold() == previous.casefold() and current != previous:
                raise ValueError("New file uses an ambiguous directory-case alias")
    result = {**files, path: content}
    _snapshot_limits(result, **(limits or {}))
    return result


def inventory(root: Path, cancel: threading.Event | None = None) -> dict[str, str]:
    """Bounded initial cache; deferred files remain available to workspace tools. Ignores are conservative.
    A set `cancel` stops reading at once and returns what was read so far."""
    if _rust_index is not None and cancel is None:
        try:
            return _inventory_rust(root)
        except Exception:
            # Any Rust-side failure (panic surfaced as RuntimeError, ABI
            # mismatch, semantic divergence) falls back to the canonical
            # Python walk. Correctness is never silently degraded.
            pass
    return _inventory_python(root, cancel)


def _inventory_rust(root: Path) -> dict[str, str]:
    entries = _rust_index.scan(str(root), 1000, 256000)
    files: dict[str, str] = {}
    for entry in entries:
        path = entry["path"]
        text = entry.get("text")
        if not isinstance(path, str) or not isinstance(text, str) or "\x00" in text:
            # The Rust side already filters these; re-check so a divergence
            # cannot smuggle unsafe content past the canonical invariants.
            raise ValueError(f"Rust inventory returned an unusable entry: {path!r}")
        files[path] = text
    _snapshot_limits(files)
    return dict(sorted(files.items()))


READ_THREADS = 8
READ_BATCH = 64
IGNORE_FILES = frozenset({".gitignore", ".dikdikignore"})
UNSAFE_NAME = re.compile(r"[\x00-\x1f\\:]").search


def _text_name(name: str) -> bool:
    """is_text_file for a bare file name, without building a path object per file."""
    lower = name.lower()
    dot = lower.rfind(".")
    suffix = lower[dot:] if 0 < dot < len(lower) - 1 else ""
    return suffix in TEXT or lower in TEXT_NAMES or lower.startswith(("dockerfile.", "containerfile."))


def _text_entries(root: Path):
    """Every visible text file under root as (relative path, directory entry), whatever the project's
    size: ignored, hidden, credential-like and linked paths are left out, and so are folders nested
    more than 40 deep or that cannot be read."""
    def walk(directory: str, base: str, inherited: list[tuple[str, str]], depth: int):
        if depth > 40:
            return
        try:
            with os.scandir(directory) as found:
                entries = list(found)
        except OSError:
            if depth == 0:
                raise
            return
        names = {entry.name for entry in entries}
        rules = _ignore_rules(Path(directory), root, inherited) if IGNORE_FILES & names else inherited
        for entry in entries:
            name = entry.name
            if name.startswith(".") or name in EXCLUDED or UNSAFE_NAME(name) or SECRET_NAME(name.lower()):
                continue
            rel = base + name
            try:
                if entry.is_symlink() or entry.is_junction() or _ignored(rel, rules):
                    continue
                if entry.is_dir(follow_symlinks=False):
                    yield from walk(entry.path, rel + "/", rules, depth + 1)
                elif entry.is_file(follow_symlinks=False) and _text_name(name):
                    yield rel, entry
            except OSError:
                continue

    yield from walk(str(root), "", [], 0)


# File text by absolute path, kept with the size and modification time it was read at. Snapshots
# run before and after every command, so an unchanged file is not reopened. Like Git's racy-clean
# rule, a read is reused only when the file had already been still for RACY_NS when it was read: a
# same-size rewrite within one clock tick of that read cannot hide behind an unchanged timestamp.
_TEXTS: dict[str, tuple[int, int, str | None]] = {}
_TEXTS_LIMIT = 50_000
RACY_NS = 2_000_000_000


def _cached_text(path: str, size: int, mtime_ns: int) -> tuple[bool, str | None]:
    known = _TEXTS.get(path)
    if known is not None and known[0] == size and known[1] == mtime_ns:
        return True, known[2]
    return False, None


def _remember_text(path: str, size: int, mtime_ns: int, text: str | None, read_at_ns: int) -> None:
    if mtime_ns > read_at_ns - RACY_NS:
        _TEXTS.pop(path, None)
        return
    if len(_TEXTS) >= _TEXTS_LIMIT:
        _TEXTS.clear()
    _TEXTS[path] = (size, mtime_ns, text)


def _read_text(path: str, size: int, mtime_ns: int) -> str | None:
    """A file's UTF-8 text, from the cache while its size and modification time are unchanged;
    None when it is too large for model context, binary or not UTF-8."""
    hit, text = _cached_text(path, size, mtime_ns)
    if hit:
        return text
    read_at = time.time_ns()
    with open(path, "rb") as source:
        raw = source.read(MAX_TEXT_FILE_BYTES + 1)
    try:
        text = raw.decode("utf-8") if len(raw) <= MAX_TEXT_FILE_BYTES else None
    except UnicodeDecodeError:
        text = None
    if text is not None and "\x00" in text:
        text = None
    if len(raw) == size:
        _remember_text(path, size, mtime_ns, text, read_at)
    return text


def cached_text(path: str) -> str | None:
    """A regular file's text through the snapshot cache (see _read_text); None for a link or anything unreadable."""
    try:
        info = os.stat(path, follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_TEXT_FILE_BYTES:
            return None
        return _read_text(path, info.st_size, info.st_mtime_ns)
    except OSError:
        return None


def may_contain(path: str, needle: str, limit: int = 64 * 1024 * 1024) -> bool:
    """False only when a regular file certainly lacks ``needle`` (its UTF-8 bytes are absent), so a
    search can skip it without decoding it line by line. Links, larger files and errors answer True."""
    try:
        info = os.stat(path, follow_symlinks=False)
        if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
            return True
        with open(path, "rb") as source:
            return needle.encode("utf-8") in source.read(limit)
    except OSError:
        return True


def _speculative_read(entry, info) -> str | None:
    try:
        return _read_text(entry.path, info.st_size, info.st_mtime_ns)
    except OSError:
        return None


def _inventory_python(root: Path, cancel: threading.Event | None = None) -> dict[str, str]:
    # A file's first open after boot waits on the disk and on-access antivirus scanning;
    # reading a batch at a time on several threads overlaps those waits.
    files: dict[str, str] = {}
    total = 0
    entries = _text_entries(root)
    with ThreadPoolExecutor(max_workers=READ_THREADS, thread_name_prefix="dikdik-read") as pool:
        while len(files) < 1000 and not (cancel is not None and cancel.is_set()):
            batch = []
            for rel, entry in itertools.islice(entries, READ_BATCH):
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if info.st_size <= MAX_TEXT_FILE_BYTES:
                    batch.append((rel, entry, info))
            if not batch:
                break
            reads = []
            for _, entry, info in batch:
                if total + info.st_size > 8_000_000:
                    reads.append(None)
                    continue
                hit, text = _cached_text(entry.path, info.st_size, info.st_mtime_ns)
                # A cached file is taken here: handing it to a reader costs more than the lookup.
                reads.append((text,) if hit else pool.submit(_speculative_read, entry, info))
            for (rel, entry, info), read in zip(batch, reads):
                if len(files) >= 1000 or (cancel is not None and cancel.is_set()):
                    break
                if total + info.st_size > 8_000_000:
                    continue
                text = read[0] if isinstance(read, tuple) else read.result()
                if text is not None:
                    files[rel] = text
                    total += len(text.encode("utf-8")) if not text.isascii() else len(text)
            if cancel is not None and cancel.is_set():
                for read in reads:
                    if read is not None and not isinstance(read, tuple):
                        read.cancel()
    return dict(sorted(files.items()))


def metadata(files: dict[str, str]) -> dict:
    return {
        "files": [{"path": p, "bytes": len(t.encode()), "sha256": hashlib.sha256(t.encode()).hexdigest()} for p, t in files.items()],
        "python_tests": [p for p in files if PurePosixPath(p).name.startswith("test") and p.endswith(".py")],
        "manifests": [p for p in files if PurePosixPath(p).name in {"pyproject.toml", "package.json", "Cargo.toml", "requirements.txt"}],
        "limitations": "Bounded initial UTF-8 cache; agent tools can discover, read and search additional workspace files on demand, including large files. Conservative gitignore subset; hidden, binary and credential-like paths excluded. No semantic index.",
    }


def workspace_metadata(root: Path) -> dict:
    """The explorer's listing: every visible text file's path and size, from directory entries alone,
    so opening a project of any size reads no file. Files too large for model context are listed apart."""
    files: list[dict] = []
    large_files: list[dict] = []
    for rel, entry in _text_entries(root):
        try:
            size = entry.stat(follow_symlinks=False).st_size
        except OSError:
            continue
        (large_files if size > MAX_TEXT_FILE_BYTES else files).append({"path": rel, "bytes": size})
    files.sort(key=lambda row: row["path"])
    large_files.sort(key=lambda row: row["path"])
    paths = [row["path"] for row in files]
    return {"files": files,
            "python_tests": [p for p in paths if PurePosixPath(p).name.startswith("test") and p.endswith(".py")],
            "manifests": [p for p in paths if PurePosixPath(p).name in {"pyproject.toml", "package.json", "Cargo.toml", "requirements.txt"}],
            "limitations": "Listing of visible text files; agent tools read and search them on demand. Conservative gitignore subset; hidden, binary and credential-like paths excluded. No semantic index.",
            "large_files": large_files}


def workspace_text(root: Path, path: str) -> dict:
    """Read-only preview under the same ignore/secret/link policy as inventory."""
    if not isinstance(path, str) or not path:
        raise KeyError(path)
    # Opening one editor tab must not walk/read every other file in the project.
    # Reuse the agent's exact on-demand path policy, including each ancestor's ignores.
    from .workspace_files import WorkspaceFiles
    try:
        target = WorkspaceFiles(root).target(path)
    except (OSError, ValueError):
        raise KeyError(path) from None
    with target.open("rb") as source:
        size = os.fstat(source.fileno()).st_size
        raw = source.read(MAX_PREVIEW_BYTES + 1)
    truncated = len(raw) > MAX_PREVIEW_BYTES
    try:
        text = codecs.getincrementaldecoder("utf-8")().decode(raw[:MAX_PREVIEW_BYTES], final=not truncated)
    except UnicodeDecodeError:
        raise ValueError("This file is not UTF-8 text. Open it in VS Code to view it.") from None
    if "\x00" in text:
        raise ValueError("This file contains binary data. Open it in VS Code to view it.")
    return {"path": path, "version": "workspace", "text": text, "bytes": size, "indexed": False, "truncated": truncated}


def is_test_path(path: str) -> bool:
    parts = PurePosixPath(path).parts
    filename = PurePosixPath(path).name.lower()
    return any(p.lower() in {"tests", "test", "__tests__"} for p in parts) or filename.startswith("test") or filename == "conftest.py" or ".test." in filename or ".spec." in filename


def _edit_match_hint(content: str, before: str) -> str:
    """Diagnose why an edit's 'before' text didn't match, so the model can fix it
    without re-reading the whole file. Line endings are matched either way, so they
    are never the reason."""
    if "\t" in content and "    " in before and "\t" not in before:
        return "The file uses tabs for indentation; your 'before' uses spaces. Read the file to see exact whitespace."
    if "    " in content and "\t" in before and "    " not in before:
        return "The file uses spaces for indentation; your 'before' uses tabs. Read the file to see exact whitespace."
    # Check if the text exists with whitespace normalized
    before_compact = re.sub(r"\s+", " ", before).strip()
    content_compact = re.sub(r"\s+", " ", content)
    if before_compact and len(before_compact) > 10 and before_compact in content_compact:
        return "The text exists but with different whitespace (spaces, tabs, or newlines). Read the file and copy the exact text including whitespace."
    return "Read the current file content and copy the exact text for 'before'. The text may have changed since you last read it."


def apply_edits(files: dict[str, str], edits: list, *, protected_paths: set[str] | None = None, limits: dict | None = None) -> dict[str, str]:
    if not isinstance(edits, list) or not 1 <= len(edits) <= 20:
        raise ValueError("Provide 1–20 exact replacements")
    result = dict(files)
    for edit in edits:
        if not isinstance(edit, dict) or set(edit) != {"path", "before", "after"} or not all(isinstance(v, str) for v in edit.values()):
            raise ValueError("Each edit requires string path, before and after")
        path, before, after = edit["path"], edit["before"], edit["after"]
        if path not in result or "\\" in path or ".." in PurePosixPath(path).parts:
            raise ValueError("Edits must address inventoried files")
        if is_test_path(path) and (protected_paths is None or path in protected_paths):
            raise ValueError("Existing tests are protected in this milestone")
        if not before or before == after:
            raise ValueError(f"Replacement must change content: {path}")
        content = result[path]
        after = match_line_endings(content, after)
        occurrences = content.count(before)
        span = None
        if occurrences == 0 and "\n" in before:
            # read_file shows lines without "\r", so an LF 'before' must still match a
            # CRLF (or mixed) file; the replacement keeps the file's own line endings.
            pattern = re.compile(r"\r?\n".join(re.escape(part) for part in before.replace("\r\n", "\n").split("\n")))
            found = [match.span() for match in pattern.finditer(content)]
            occurrences = len(found)
            span = found[0] if found else None
        if occurrences != 1:
            # Give the model a specific reason so it can fix the edit without guessing.
            if occurrences == 0:
                hint = _edit_match_hint(content, before)
                raise ValueError(f"Replacement text not found in {path}. {hint}")
            raise ValueError(f"Replacement text found {occurrences} times in {path}; make it more specific (include surrounding context) so it matches exactly once")
        result[path] = content[:span[0]] + after + content[span[1]:] if span else content.replace(before, after, 1)
        _snapshot_limits(result, **(limits or {}))
    return result


def match_line_endings(content: str, text: str) -> str:
    """Write ``text`` with the line endings ``content`` mostly uses, so edits never mix them."""
    crlf, lines = content.count("\r\n"), content.count("\n")
    if crlf * 2 > lines:
        return text.replace("\r\n", "\n").replace("\n", "\r\n")
    return text.replace("\r\n", "\n") if lines and not crlf else text


def _syntax_error(path: str, text: str) -> str | None:
    if path.endswith(".py"):
        try:
            ast.parse(text.encode("utf-8"), filename=path)
        except (SyntaxError, ValueError, RecursionError) as exc:
            return str(exc)
        return None
    return _check_braces(text)


def syntax_check(files: dict[str, str], baseline: dict[str, str] | None = None) -> dict:
    """Parse Python and brace-check JS/TS. With ``baseline``, only files that differ from it
    are judged, and a problem the baseline version already had is not blamed on the change:
    a pre-existing quirk elsewhere in the project must never block an unrelated edit."""
    errors = []
    count = 0
    for path, text in files.items():
        if not path.endswith((".py", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs")):
            continue
        if baseline is not None and baseline.get(path) == text:
            continue
        count += 1
        error = _syntax_error(path, text)
        if error and not (baseline is not None and path in baseline and _syntax_error(path, baseline[path])):
            errors.append(f"{path}: {error}")
    return {"kind": "python_syntax", "status": "failed" if errors else "passed" if count else "not_run", "files_checked": count, "errors": errors, "note": "Parsing only; no repository code executed. Not a test-suite result."}


def _check_braces(text: str) -> str | None:
    """A lightweight bracket-balance check for JS/TS files. Catches the most common
    syntax errors from a bad edit (unbalanced braces/brackets/parens) without needing
    a JS engine. Returns an error message or None."""
    stack: list[tuple[str, int]] = []
    in_string: str | None = None
    in_comment: bool = False
    in_line_comment: bool = False
    escaped = False
    for i, char in enumerate(text):
        if in_line_comment:
            if char == "\n":
                in_line_comment = False
            continue
        if in_comment:
            if char == "*" and i + 1 < len(text) and text[i + 1] == "/":
                in_comment = False
            continue
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == in_string:
                in_string = None
            continue
        if char in ('"', "'") and i and (text[i - 1].isalnum() or text[i - 1] == "_"):
            continue  # JSX/prose text such as Kenya's: code never puts a string right after a word
        if char in ('"', "'", "`"):
            in_string = char
        elif char == "/" and i + 1 < len(text) and text[i + 1] == "/":
            in_line_comment = True
        elif char == "/" and i + 1 < len(text) and text[i + 1] == "*":
            in_comment = True
        elif char in "{[(":
            stack.append(("}])"["{[(".index(char)], i))
        elif char in ")]}":
            if not stack:
                return f"Unexpected '{char}' at position {i}"
            expected, _pos = stack.pop()
            if char != expected:
                return f"Mismatched '{char}' at position {i} (expected '{expected}')"
    if in_string:
        return "Unterminated string literal"
    if stack:
        expected, pos = stack[-1]
        opener = {"}": "{", "]": "[", ")": "("}[expected]
        return f"Unclosed '{opener}' at position {pos} (expected closing '{expected}')"
    return None
