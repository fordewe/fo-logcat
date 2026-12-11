"""Inject 300-500 random characters into each split-log case.

Turns a fixture from `build_split_log_fixture.py` into a negative-scenario
fixture for `src-tauri/src/log_entry.rs`. Output is deterministic (fixed seed).

Usage:
    python3 -I scripts/corrupt_split_log_fixture.py \
        src-tauri/tests/fixtures/split_logs_2.json \
        src-tauri/tests/fixtures/split_logs_2_corrupted.json

Categories (deterministic, seeded):
- message: noise inside the message text, no line breaks
- newline: noise inside the message text, containing \n / \r
- header:  noise inside a `-v long` header line "[ date time pid:tid L/tag ]"
expectedMessage is the *ideal* result: the noise kept verbatim where it was
inserted (message/newline), or the original message (header).
"""
import json
import random
import re
import string
import sys

SEED = 20261211
NOISE_MIN, NOISE_MAX = 300, 500
PRINTABLE = string.ascii_letters + string.digits + string.punctuation + " "
UNICODE = ["é", "ü", "ñ", "中", "文", "😀", "—", "\t"]
LINE_BREAKS = ["\n", "\r"]
HEADER = re.compile(r"^\[ \S+ \S+\s+\d+:\s*\d+ [VDIWEF]/.* \]$")
CATEGORIES = ["message"] * 30 + ["newline"] * 10 + ["header"] * 10


def noise(rng, size, with_breaks):
    chars = [rng.choice(UNICODE) if rng.random() < 0.1 else rng.choice(PRINTABLE) for _ in range(size)]
    if with_breaks:
        for _ in range(rng.randint(1, 4)):
            chars[rng.randrange(1, size - 1)] = rng.choice(LINE_BREAKS)
        chars[rng.randrange(1, size - 1)] = "\n"  # at least one real line break
    return "".join(chars)


def is_header(line):
    return bool(HEADER.match(line))


def entry_messages(lines):
    """Messages of the `-v long` entries in `lines` (blank separator dropped)."""
    entries = []
    for line in lines:
        if is_header(line):
            entries.append([])
        else:
            entries[-1].append(line)
    return ["\n".join(body[:-1] if body and body[-1] == "" else body) for body in entries]


def join_messages(kind, messages):
    return ("" if kind == "chunked" else "\n").join(messages)


def message_line_indexes(lines):
    """Indexes of message lines, excluding headers and blank separators."""
    return [
        i for i, line in enumerate(lines)
        if not is_header(line) and not (line == "" and (i + 1 == len(lines) or is_header(lines[i + 1])))
    ]


def corrupt(case, category, rng):
    lines = case["lines"]
    assert join_messages(case["kind"], entry_messages(lines)) == case["expectedMessage"], case["name"]
    junk = noise(rng, rng.randint(NOISE_MIN, NOISE_MAX), with_breaks=category == "newline")
    if category == "header":
        index = rng.choice([i for i, line in enumerate(lines) if is_header(line)])
        cut = rng.randrange(2, len(lines[index]) - 2)  # inside "[ ... ]"
        expected = case["expectedMessage"]
    else:
        index = rng.choice(message_line_indexes(lines))
        cut = rng.randrange(0, len(lines[index]) + 1)
    new_line = lines[index][:cut] + junk + lines[index][cut:]
    new_lines = lines[:index] + [new_line] + lines[index + 1:]
    if category != "header":
        expected = join_messages(case["kind"], entry_messages(new_lines))
    return {
        **case,
        "name": f"{case['name']} [{category} @line {index + 1}/{len(lines)}, {len(junk)} chars]",
        "corruption": category,
        "lines": new_lines,
        "expectedMessage": expected,
    }


def main(in_path, out_path):
    rng = random.Random(SEED)
    with open(in_path, encoding="utf-8") as handle:
        cases = json.load(handle)
    categories = CATEGORIES[:]
    rng.shuffle(categories)
    corrupted = [corrupt(case, category, rng) for case, category in zip(cases, categories)]
    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(corrupted, handle, ensure_ascii=False, indent=1)
        handle.write("\n")
    print(f"cases={len(corrupted)}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
