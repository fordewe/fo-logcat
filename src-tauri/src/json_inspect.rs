//! Finds JSON inside a log message, validates it and, when it is broken,
//! tries to cleanse common breakage step by step:
//! 1. raw control characters (newline, tab, ...) inside strings,
//! 2. trailing commas before `}` / `]`,
//! 3. truncation (unclosed strings, objects and arrays).
//!
//! Pretty-printing re-indents the original text instead of re-serialising a
//! parsed value, so key order and number spelling (e.g. `1.10`) are kept.

use serde::de::IgnoredAny;
use serde::Serialize;

/// Bytes of context shown on each side of a parse error.
const ERROR_CONTEXT_BYTES: usize = 40;
const INDENT: &str = "  ";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum JsonStatus {
    Valid,
    Repaired,
    Invalid,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JsonError {
    pub(crate) message: String,
    /// 1-based line and column inside the JSON part of the message.
    pub(crate) line: usize,
    pub(crate) column: usize,
    pub(crate) context: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JsonInspection {
    pub(crate) status: JsonStatus,
    /// Pretty-printed JSON (the cleansed version when status is `Repaired`).
    pub(crate) formatted: Option<String>,
    /// What cleansing changed, in the order it was applied.
    pub(crate) repairs: Vec<String>,
    pub(crate) error: Option<JsonError>,
    /// Non-whitespace characters after the JSON value that were not part of it.
    pub(crate) trailing_chars: usize,
}

/// Returns `None` when the message has no JSON-looking object or array.
pub(crate) fn inspect_json(message: &str) -> Option<JsonInspection> {
    let start = find_json_start(message)?;
    let candidate = &message[start..];
    let original_error = match parse_first_value(candidate) {
        Ok(end) => return Some(accepted(candidate, end, JsonStatus::Valid, Vec::new())),
        Err(error) => error,
    };
    let repairs: [fn(&str) -> Option<(String, String)>; 3] =
        [escape_control_chars_in_strings, remove_trailing_commas, close_truncated];
    let mut text = candidate.to_owned();
    let mut applied = Vec::new();
    for repair in repairs {
        let Some((fixed, note)) = repair(&text) else { continue };
        text = fixed;
        applied.push(note);
        if let Ok(end) = parse_first_value(&text) {
            return Some(accepted(&text, end, JsonStatus::Repaired, applied));
        }
    }
    Some(JsonInspection {
        status: JsonStatus::Invalid,
        formatted: None,
        repairs: Vec::new(),
        error: Some(describe_error(candidate, &original_error)),
        trailing_chars: 0,
    })
}

/// First `{"` or `["`, also through nested arrays (`[{"`, `[["`). Plain `{` /
/// `[` would also match Kotlin `toString()` maps (`{key=value}`) and Android
/// dumps (`[ {m=OPEN ...} ]`), which are not JSON.
fn find_json_start(message: &str) -> Option<usize> {
    message
        .char_indices()
        .find_map(|(index, c)| matches!(c, '{' | '[').then_some(index).filter(|_| is_json_like(&message[index..])))
}

fn is_json_like(text: &str) -> bool {
    let mut chars = text.chars();
    let open = chars.next();
    let rest = chars.as_str().trim_start();
    match (open, rest.chars().next()) {
        (Some('{' | '['), Some('"')) => true,
        (Some('['), Some('{' | '[')) => is_json_like(rest),
        _ => false,
    }
}

/// Parses the first JSON value and returns the byte offset where it ends.
fn parse_first_value(text: &str) -> Result<usize, serde_json::Error> {
    let mut values = serde_json::Deserializer::from_str(text).into_iter::<IgnoredAny>();
    match values.next() {
        Some(Ok(_)) => Ok(values.byte_offset()),
        Some(Err(error)) => Err(error),
        None => serde_json::from_str::<IgnoredAny>(text).map(|_| text.len()),
    }
}

fn accepted(text: &str, end: usize, status: JsonStatus, repairs: Vec<String>) -> JsonInspection {
    JsonInspection {
        status,
        formatted: Some(format_json(&text[..end])),
        repairs,
        error: None,
        trailing_chars: text[end..].trim().chars().count(),
    }
}

/// Tracks whether a scan position is inside a JSON string literal.
#[derive(Default)]
struct StringState {
    in_string: bool,
    escaped: bool,
}

impl StringState {
    fn advance(&mut self, c: char) {
        if !self.in_string {
            self.in_string = c == '"';
        } else if self.escaped {
            self.escaped = false;
        } else if c == '\\' {
            self.escaped = true;
        } else if c == '"' {
            self.in_string = false;
        }
    }
}

fn escape_control_chars_in_strings(text: &str) -> Option<(String, String)> {
    let mut state = StringState::default();
    let mut out = String::with_capacity(text.len());
    let mut count = 0;
    for c in text.chars() {
        if state.in_string && c.is_control() && (c as u32) < 0x20 {
            count += 1;
            state.escaped = false;
            match c {
                '\n' => out.push_str("\\n"),
                '\r' => out.push_str("\\r"),
                '\t' => out.push_str("\\t"),
                _ => out.push_str(&format!("\\u{:04x}", c as u32)),
            }
            continue;
        }
        state.advance(c);
        out.push(c);
    }
    (count > 0).then(|| (out, format!("{count} karakter kontrol di dalam string di-escape")))
}

fn remove_trailing_commas(text: &str) -> Option<(String, String)> {
    let mut state = StringState::default();
    let mut out = String::with_capacity(text.len());
    let mut count = 0;
    for (index, c) in text.char_indices() {
        let closes_next = || matches!(text[index + 1..].trim_start().chars().next(), Some('}' | ']'));
        if !state.in_string && c == ',' && closes_next() {
            count += 1;
            continue;
        }
        state.advance(c);
        out.push(c);
    }
    (count > 0).then(|| (out, format!("{count} koma berlebih sebelum penutup dihapus")))
}

fn close_truncated(text: &str) -> Option<(String, String)> {
    let mut state = StringState::default();
    let mut closers = Vec::new();
    for c in text.chars() {
        let was_in_string = state.in_string;
        state.advance(c);
        if was_in_string || state.in_string {
            continue;
        }
        match c {
            '{' => closers.push('}'),
            '[' => closers.push(']'),
            '}' | ']' => {
                // A closer that does not match means the text is not merely truncated.
                if closers.pop() != Some(c) {
                    return None;
                }
            }
            _ => {}
        }
    }
    if closers.is_empty() && !state.in_string {
        return None;
    }
    let mut out = if state.in_string { text.to_owned() } else { text.trim_end().to_owned() };
    let closed_string = state.in_string;
    if closed_string {
        if state.escaped {
            out.pop();
        }
        out.push('"');
    }
    // A dangling separator has nothing after it: drop a comma, complete a key.
    if out.ends_with(',') {
        out.pop();
    } else if out.ends_with(':') {
        out.push_str("null");
    }
    let suffix: String = closers.iter().rev().collect();
    let candidates = [format!("{out}{suffix}"), format!("{out}:null{suffix}")];
    let fixed = candidates.into_iter().find(|candidate| parse_first_value(candidate).is_ok())?;
    let note = match (closed_string, closers.len()) {
        (true, 0) => "JSON terpotong: string yang belum selesai ditutup".to_owned(),
        (true, n) => format!("JSON terpotong: string ditutup dan {n} penutup ditambahkan"),
        (false, n) => format!("JSON terpotong: {n} penutup ditambahkan"),
    };
    Some((fixed, note))
}

fn floor_char_boundary(text: &str, mut index: usize) -> usize {
    index = index.min(text.len());
    while !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn describe_error(text: &str, error: &serde_json::Error) -> JsonError {
    let (line, column) = (error.line(), error.column());
    let line_start: usize = text.split_inclusive('\n').take(line.saturating_sub(1)).map(str::len).sum();
    let at = floor_char_boundary(text, line_start + column.saturating_sub(1));
    let from = floor_char_boundary(text, at.saturating_sub(ERROR_CONTEXT_BYTES));
    let to = floor_char_boundary(text, at + ERROR_CONTEXT_BYTES);
    JsonError {
        message: error.to_string(),
        line,
        column,
        context: text[from..to].replace('\n', "↵"),
    }
}

fn push_newline(out: &mut String, depth: usize) {
    out.push('\n');
    out.push_str(&INDENT.repeat(depth));
}

/// Re-indents one valid JSON value; text inside strings is copied verbatim.
fn format_json(json: &str) -> String {
    let mut out = String::with_capacity(json.len() * 2);
    let mut state = StringState::default();
    let mut depth = 0usize;
    let mut chars = json.chars().peekable();
    while let Some(c) = chars.next() {
        if state.in_string {
            state.advance(c);
            out.push(c);
            continue;
        }
        match c {
            '{' | '[' => {
                while chars.peek().is_some_and(|next| next.is_whitespace()) {
                    chars.next();
                }
                let closer = if c == '{' { '}' } else { ']' };
                out.push(c);
                if chars.peek() == Some(&closer) {
                    chars.next();
                    out.push(closer);
                } else {
                    depth += 1;
                    push_newline(&mut out, depth);
                }
            }
            '}' | ']' => {
                depth = depth.saturating_sub(1);
                push_newline(&mut out, depth);
                out.push(c);
            }
            ',' => {
                out.push(',');
                push_newline(&mut out, depth);
            }
            ':' => out.push_str(": "),
            c if c.is_whitespace() => {}
            _ => {
                state.advance(c);
                out.push(c);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inspect(message: &str) -> JsonInspection {
        inspect_json(message).expect("JSON detected")
    }

    #[test]
    fn finds_valid_json_after_prefix() {
        let result = inspect(r#"Network call started with request body: {"events":[{"event":"ad_load"}]}"#);
        assert_eq!(result.status, JsonStatus::Valid);
        assert_eq!(result.trailing_chars, 0);
        assert!(result.repairs.is_empty());
    }

    #[test]
    fn ignores_text_that_only_looks_like_braces() {
        assert_eq!(inspect_json("Data: {eventName=deeplink_launch, attrs={}}"), None);
        assert_eq!(inspect_json("info={id=43 t=OPEN f=0x0}"), None);
        assert_eq!(inspect_json("[INFO:third_party/foo.cc(12)] started"), None);
        assert_eq!(inspect_json("[ 12-11 15:26:16.092 11691:11774 D/Tag ]"), None);
        assert_eq!(inspect_json("empty body: {} []"), None);
        assert_eq!(inspect_json("info=[\n        {m=OPEN f=FILLS_TASK leash=Surface(name=x)}\n]"), None);
        assert_eq!(inspect(r#"rows: [ [ {"a":1} ] ]"#).status, JsonStatus::Valid);
    }

    #[test]
    fn finds_json_nested_in_non_json_text() {
        let result = inspect(r#"Data: {eventName=x, eventAttributes={"EVENT_ATTRS":"v"}}"#);
        assert_eq!(result.status, JsonStatus::Valid);
        assert_eq!(result.trailing_chars, 1);
    }

    #[test]
    fn formats_keeping_key_order_and_number_spelling() {
        let result = inspect(r#"body: {"z":1.10,"a":[],"m":{"k":"a, b: {c}"},"l":[1,2]}"#);
        assert_eq!(
            result.formatted.as_deref(),
            Some("{\n  \"z\": 1.10,\n  \"a\": [],\n  \"m\": {\n    \"k\": \"a, b: {c}\"\n  },\n  \"l\": [\n    1,\n    2\n  ]\n}")
        );
    }

    #[test]
    fn repairs_raw_newline_inside_string() {
        let result = inspect("{\"stack\":\"line one\nline two\"}");
        assert_eq!(result.status, JsonStatus::Repaired);
        assert_eq!(result.repairs, ["1 karakter kontrol di dalam string di-escape"]);
        assert!(result.formatted.expect("formatted").contains(r#""line one\nline two""#));
    }

    #[test]
    fn repairs_trailing_commas() {
        let result = inspect(r#"{"a":[1,2,],"b":{"c":3,},}"#);
        assert_eq!(result.status, JsonStatus::Repaired);
        assert_eq!(result.repairs, ["3 koma berlebih sebelum penutup dihapus"]);
    }

    #[test]
    fn repairs_truncated_json() {
        let cut_in_string = inspect(r#"{"data":{"items":[{"url":"https://apollo"#);
        assert_eq!(cut_in_string.status, JsonStatus::Repaired);
        assert_eq!(cut_in_string.repairs, ["JSON terpotong: string ditutup dan 4 penutup ditambahkan"]);

        let cut_after_comma = inspect(r#"{"a":1,"b":[1,2,"#);
        assert_eq!(cut_after_comma.repairs, ["JSON terpotong: 2 penutup ditambahkan"]);

        let cut_after_key = inspect(r#"{"a":1,"b""#);
        assert_eq!(cut_after_key.status, JsonStatus::Repaired);
        let cut_after_colon = inspect(r#"{"a":"#);
        assert_eq!(cut_after_colon.status, JsonStatus::Repaired);
    }

    #[test]
    fn reports_position_when_json_cannot_be_cleansed() {
        let result = inspect("{\"a\":1,\n\"b\": tru e}");
        assert_eq!(result.status, JsonStatus::Invalid);
        assert_eq!(result.formatted, None);
        let error = result.error.expect("error");
        assert_eq!(error.line, 2);
        assert!(error.context.contains("tru e"), "{error:?}");
    }

    #[test]
    fn handles_multibyte_text_around_errors() {
        let result = inspect("{\"kota\":\"Jakarta 😀\", oops 中文}");
        assert_eq!(result.status, JsonStatus::Invalid);
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureCase {
        expected_message: String,
    }

    /// Every real (and corrupted) fixture message is inspected without panic,
    /// and every accepted result formats to JSON that parses again.
    #[test]
    fn inspects_all_fixture_messages() {
        let fixtures = [
            include_str!("../tests/fixtures/split_logs.json"),
            include_str!("../tests/fixtures/split_logs_2.json"),
            include_str!("../tests/fixtures/split_logs_2_corrupted.json"),
        ];
        let mut counts = [0usize; 3];
        for fixture in fixtures {
            let cases: Vec<FixtureCase> = serde_json::from_str(fixture).expect("valid fixture");
            for case in cases {
                let Some(result) = inspect_json(&case.expected_message) else { continue };
                counts[result.status as usize] += 1;
                if let Some(formatted) = result.formatted {
                    serde_json::from_str::<IgnoredAny>(&formatted).expect("formatted output is valid JSON");
                }
            }
        }
        assert!(counts.iter().sum::<usize>() > 0, "fixtures contain JSON");
        println!("valid={} repaired={} invalid={}", counts[0], counts[1], counts[2]);
    }
}
