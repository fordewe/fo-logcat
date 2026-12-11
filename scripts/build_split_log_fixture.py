"""Build split-log test fixtures from real device logcat dumps.

Picks 50 log entries that logcat splits over several lines (multi-line
messages and ~4 KB payload chunks), masks sensitive values with same-length
placeholders, and writes them as `-v long` lines plus the expected merged
message. Used by `src-tauri/src/log_entry.rs` tests.

Ground truth comes from `-v long`, which prints one header per entry; the
`threadtime` dump is only used to check that each entry is real and complete.

Capture both dumps back to back from the same device:
    adb -s SERIAL logcat -d -v long       > dump_long.txt
    adb -s SERIAL logcat -d -v threadtime > dump.txt

Usage:
    python3 -I scripts/build_split_log_fixture.py dump_long.txt dump.txt out.json [exclude.json]

Pass an existing fixture as `exclude.json` to skip entries it already holds.
Review the output for leftover sensitive data before committing it.
"""
import json
import re
import sys
from collections import defaultdict

CHUNK_MIN_BYTES = 4000
TARGET_CASES = 50
MAX_CHUNKED_CASES = 15
MAX_MULTILINE_LINES = 45

LONG_HEADER = re.compile(r"^\[ (\S+ \S+)\s+(\d+):\s*(\d+) ([VDIWEF])/(.*?)\s*\]$")

SENSITIVE_KEYS = re.compile(
    r'("(?:[^"]*(?:token|gaid|session|c_add|email|phone|device_id|android_id|advertis|auth|cookie|'
    r'password|user_id|userid|lat|lon|lng|ip|imei|msisdn|name_hash|sid)[^"]*)"\s*:\s*")([^"]*)(")',
    re.IGNORECASE,
)
GENERIC_PATTERNS = [
    re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b"),  # IPv4
    re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"),  # UUID / GAID
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"),  # email
    re.compile(r"(?i)(?<=bearer )[\w.\-]+"),  # bearer token
    re.compile(r"\b(?=[\w\-]*\d)(?=[\w\-]*[A-Za-z])[\w\-]{20,}\b"),  # long mixed tokens
    re.compile(r"\+?\b\d{9,}\b"),  # phone-like numbers
    re.compile(r"[A-Za-z0-9+/=]{24,}"),  # base64 blobs (sensor data, signatures)
]
HEADER_VALUE = re.compile(r"(?im)^((?:x-[\w-]+|authorization|cookie|set-cookie): )(.*)$")


def mask_chars(text):
    """Length-preserving (byte-for-byte for ASCII) masking.

    Digits become "1", not "0", so masked numbers stay valid JSON (no leading zero).
    """
    return "".join("1" if c.isdigit() else "x" if c.isascii() and c.isalpha() else c for c in text)


def sanitize(message):
    message = SENSITIVE_KEYS.sub(lambda m: m.group(1) + mask_chars(m.group(2)) + m.group(3), message)
    message = HEADER_VALUE.sub(lambda m: m.group(1) + mask_chars(m.group(2)), message)
    for pattern in GENERIC_PATTERNS:
        message = pattern.sub(lambda m: mask_chars(m.group(0)), message)
    return message


def parse_long(path):
    entries = []
    current = None
    with open(path, encoding="utf-8", errors="replace") as handle:
        for line in handle.read().split("\n"):
            match = LONG_HEADER.match(line)
            if match:
                if current:
                    entries.append(current)
                current = {"header": match.groups(), "lines": []}
            elif current is not None:
                current["lines"].append(line)
    if current:
        entries.append(current)
    for entry in entries:
        # `-v long` separates entries with one blank line.
        if entry["lines"] and entry["lines"][-1] == "":
            entry["lines"].pop()
        entry["message"] = "\n".join(entry["lines"])
    return [e for e in entries if e["lines"]]


def threadtime_line(header, message_line):
    time, pid, tid, level, tag = header
    return f"{time} {int(pid):5d} {int(tid):5d} {level} {tag:<8}: {message_line}"


def long_header(header):
    time, pid, tid, level, tag = header
    return f"[ {time} {int(pid):5d}:{int(tid):5d} {level}/{tag:<8} ]"


def logical_groups(entries):
    """Join consecutive payload-limit chunks into one logical message."""
    groups = []
    for entry in entries:
        previous = groups[-1] if groups else None
        if (
            previous
            and previous["header"] == entry["header"]
            and len(previous["pieces"][-1].encode()) >= CHUNK_MIN_BYTES
            and "\n" not in previous["pieces"][-1]
        ):
            previous["pieces"].append(entry["message"])
        else:
            groups.append({"header": entry["header"], "pieces": [entry["message"]]})
    return groups


def to_case(group):
    header = group["header"]
    pieces = group["pieces"]
    kind = "chunked" if len(pieces) > 1 else "multiline"
    full = "".join(pieces)
    sanitized = sanitize(full)
    assert len(sanitized.encode()) == len(full.encode()), "masking must preserve byte length"
    # Re-split the sanitized message at the original byte offsets.
    raw_bytes = sanitized.encode()
    offset = 0
    sanitized_pieces = []
    for piece in pieces:
        size = len(piece.encode())
        sanitized_pieces.append(raw_bytes[offset:offset + size].decode())
        offset += size
    # `-v long` output: one header per entry (chunk), message lines, blank separator.
    lines = [line for piece in sanitized_pieces for line in [long_header(header), *piece.split("\n"), ""]]
    threadtime_first = threadtime_line(header, sanitized_pieces[0].split("\n")[0])
    return {
        "name": f"{header[4]} {kind} {header[0]} tid={header[2]}",
        "kind": kind,
        "lines": lines,
        "expectedMessage": sanitized,
        "expectedTag": header[4],
        "threadtimeFirstLine": threadtime_first,
    }


def main(long_path, threadtime_path, out_path, exclude_path=None):
    entries = parse_long(long_path)
    groups = logical_groups(entries)
    candidates = [
        g for g in groups
        if len(g["pieces"]) > 1
        or ("\n" in g["pieces"][0] and g["pieces"][0].count("\n") < MAX_MULTILINE_LINES and g["pieces"][0].strip())
    ]
    # Sanity check: reconstructed lines must appear verbatim in the real threadtime dump.
    with open(threadtime_path, encoding="utf-8", errors="replace") as handle:
        threadtime = set(handle.read().split("\n"))
    verified = [g for g in candidates if all(
        threadtime_line(g["header"], line) in threadtime
        for piece in g["pieces"] for line in piece.split("\n")
    )]
    if exclude_path:
        with open(exclude_path, encoding="utf-8") as handle:
            excluded = {case["threadtimeFirstLine"] for case in json.load(handle)}
        before = len(verified)
        verified = [g for g in verified if to_case(g)["threadtimeFirstLine"] not in excluded]
        print(f"excluded {before - len(verified)} groups already in {exclude_path}")
    print(f"entries={len(entries)} candidates={len(candidates)} verified_in_threadtime={len(verified)}")

    by_bucket = defaultdict(list)
    for group in verified:
        kind = "chunked" if len(group["pieces"]) > 1 else "multiline"
        by_bucket[(kind, group["header"][4])].append(group)
    # Round-robin across (kind, tag) buckets for diversity; cap chunked cases.
    selected, chunked = [], 0
    buckets = sorted(by_bucket.items(), key=lambda item: (item[0][0] != "chunked", item[0][1]))
    round_index = 0
    while len(selected) < TARGET_CASES and any(round_index < len(groups) for _, groups in buckets):
        for (kind, _tag), groups in buckets:
            if len(selected) >= TARGET_CASES:
                break
            if round_index >= len(groups):
                continue
            if kind == "chunked" and chunked >= MAX_CHUNKED_CASES:
                continue
            selected.append(groups[round_index])
            chunked += kind == "chunked"
        round_index += 1

    cases = [to_case(group) for group in selected]
    with open(long_path, encoding="utf-8", errors="replace") as handle:
        real_headers = {line for line in handle.read().split("\n") if line.startswith("[ ")}
    assert all(line in real_headers for case in cases for line in case["lines"] if line.startswith("[ ")), "header not in dump"
    for index, case in enumerate(cases, start=1):
        case["name"] = f"#{index:02d} {case['name']}"
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(cases, handle, ensure_ascii=False, indent=1)
        handle.write("\n")
    kinds = defaultdict(int)
    for case in cases:
        kinds[case["kind"]] += 1
    print(f"cases={len(cases)} {dict(kinds)} tags={sorted({c['expectedTag'] for c in cases})}")


if __name__ == "__main__":
    main(*sys.argv[1:5])
