//! Parsing of `adb logcat -v long` output into log entries.
//!
//! `-v long` prints one header per entry followed by the raw message lines
//! and a blank separator line:
//!
//! ```text
//! [ 12-11 15:26:16.092 11691:11774 D/StrictMode ]
//! StrictMode policy violation: ...
//! 	at android.os.StrictMode.onUntaggedSocket(StrictMode.java:2652)
//!
//! ```
//!
//! so multi-line messages (stack traces) are unambiguous, and separate log
//! calls that share a millisecond are never merged. Messages longer than the
//! logger payload limit are still split by Android into separate ~4 KB
//! entries; [`ChunkJoiner`] re-joins those.

use serde::Serialize;

/// An entry whose message is at least this long (in bytes) is treated as a
/// payload-limit chunk, so a following entry with the same header continues
/// it without a separator. Observed chunk size: 4023 bytes. The limit applies
/// to the whole payload, so a chunk may itself contain line breaks.
const CHUNK_CONTINUATION_MIN_BYTES: usize = 4000;
/// Buffer markers such as "--------- beginning of main".
const BUFFER_MARKER_PREFIX: &str = "--------- ";

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LogEntry {
    pub(crate) time: String,
    pub(crate) pid: u32,
    pub(crate) tid: u32,
    pub(crate) level: String,
    pub(crate) tag: String,
    pub(crate) message: String,
    pub(crate) raw: String,
}

impl LogEntry {
    fn same_header(&self, other: &LogEntry) -> bool {
        self.time == other.time
            && self.pid == other.pid
            && self.tid == other.tid
            && self.level == other.level
            && self.tag == other.tag
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Header {
    time: String,
    pid: u32,
    tid: u32,
    level: &'static str,
    tag: String,
    line: String,
}

/// Decodes one raw stdout line, replacing invalid UTF-8 instead of failing,
/// and strips the trailing line terminator.
pub(crate) fn decode_line(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .trim_end_matches(['\n', '\r'])
        .to_owned()
}

fn is_timestamp_part(part: &str) -> bool {
    !part.is_empty() && part.chars().all(|c| c.is_ascii_digit() || matches!(c, '-' | ':' | '.'))
}

/// Parses `[ <date> <time> <pid>:<tid> <L>/<tag> ]`; pid/tid are right-padded
/// and the tag left-padded by logcat, and the tag itself may contain ':'.
fn parse_header(line: &str) -> Option<Header> {
    let inner = line.strip_prefix("[ ")?.strip_suffix(" ]")?;
    let (date, rest) = inner.split_once(' ')?;
    let (time, rest) = rest.trim_start().split_once(' ')?;
    if !is_timestamp_part(date) || !is_timestamp_part(time) {
        return None;
    }
    let (pid, rest) = rest.trim_start().split_once(':')?;
    let (tid, rest) = rest.trim_start().split_once(' ')?;
    let (priority, tag) = rest.trim_start().split_once('/')?;
    let level = match priority {
        "V" => "Verbose",
        "D" => "Debug",
        "I" => "Info",
        "W" => "Warn",
        "E" | "F" => "Error",
        _ => return None,
    };
    Some(Header {
        time: format!("{date} {time}"),
        pid: pid.trim().parse().ok()?,
        tid: tid.parse().ok()?,
        level,
        tag: tag.trim_end().to_owned(),
        line: line.to_owned(),
    })
}

struct PendingEntry {
    header: Header,
    lines: Vec<String>,
}

impl PendingEntry {
    fn finish(self) -> LogEntry {
        let PendingEntry { header, mut lines } = self;
        // `-v long` ends every entry with one blank separator line.
        if lines.last().is_some_and(String::is_empty) {
            lines.pop();
        }
        let message = lines.join("\n");
        let raw = std::iter::once(header.line.as_str())
            .chain(lines.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join("\n");
        LogEntry {
            time: header.time,
            pid: header.pid,
            tid: header.tid,
            level: header.level.to_owned(),
            tag: header.tag,
            message,
            raw,
        }
    }
}

/// Re-joins entries that Android split at the logger payload limit.
/// Only ever holds an entry whose last piece looks like a chunk.
#[derive(Default)]
struct ChunkJoiner {
    pending: Option<LogEntry>,
}

fn is_chunk_piece(message: &str) -> bool {
    message.len() >= CHUNK_CONTINUATION_MIN_BYTES
}

impl ChunkJoiner {
    fn push(&mut self, entry: LogEntry) -> Vec<LogEntry> {
        let is_chunk = is_chunk_piece(&entry.message);
        let (emitted, candidate) = match self.pending.take() {
            Some(pending) if pending.same_header(&entry) => (
                None,
                LogEntry {
                    message: format!("{}{}", pending.message, entry.message),
                    raw: format!("{}\n{}", pending.raw, entry.raw),
                    ..pending
                },
            ),
            previous => (previous, entry),
        };
        if is_chunk {
            self.pending = Some(candidate);
            emitted.into_iter().collect()
        } else {
            emitted.into_iter().chain(std::iter::once(candidate)).collect()
        }
    }

    fn flush(&mut self) -> Option<LogEntry> {
        self.pending.take()
    }
}

/// Streaming parser for `-v long` output, fed one decoded line at a time.
///
/// An entry is complete once the next header arrives; call
/// [`LogStreamParser::flush`] when the stream goes idle or ends.
#[derive(Default)]
pub(crate) struct LogStreamParser {
    current: Option<PendingEntry>,
    last_header: Option<Header>,
    joiner: ChunkJoiner,
}

impl LogStreamParser {
    pub(crate) fn push_line(&mut self, line: String) -> Vec<LogEntry> {
        if let Some(header) = parse_header(&line) {
            let completed = self.current.take();
            self.last_header = Some(header.clone());
            self.current = Some(PendingEntry { header, lines: Vec::new() });
            return completed.map(|entry| self.joiner.push(entry.finish())).unwrap_or_default();
        }
        if line.starts_with(BUFFER_MARKER_PREFIX) {
            return Vec::new();
        }
        if let Some(entry) = self.current.as_mut() {
            entry.lines.push(line);
            return Vec::new();
        }
        // Continuation that arrived after an idle flush: keep it as its own
        // entry under the last header instead of dropping it. A blank line here
        // is just the separator of the flushed entry; text before the first
        // header has no header to belong to.
        if let (Some(header), false) = (&self.last_header, line.is_empty()) {
            self.current = Some(PendingEntry { header: header.clone(), lines: vec![line] });
        }
        Vec::new()
    }

    pub(crate) fn flush(&mut self) -> Vec<LogEntry> {
        let mut flushed = self.current.take().map(|entry| self.joiner.push(entry.finish())).unwrap_or_default();
        flushed.extend(self.joiner.flush());
        flushed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEADER: &str = "[ 12-11 15:33:13.137 11691:11796 D/StrictMode ]";

    fn parse_all(lines: &[&str]) -> Vec<LogEntry> {
        let mut parser = LogStreamParser::default();
        let mut entries: Vec<LogEntry> =
            lines.iter().flat_map(|line| parser.push_line((*line).to_owned())).collect();
        entries.extend(parser.flush());
        entries
    }

    #[test]
    fn parses_padded_header_and_colon_in_tag() {
        let header = parse_header("[ 12-11 15:26:12.747   650:  680 I/BAP:AKAMManager ]").expect("valid header");
        assert_eq!(header.time, "12-11 15:26:12.747");
        assert_eq!((header.pid, header.tid), (650, 680));
        assert_eq!(header.level, "Info");
        assert_eq!(header.tag, "BAP:AKAMManager");
        let padded_tag = parse_header("[ 12-11 15:26:15.706 11691:11746 D/FA       ]").expect("valid header");
        assert_eq!(padded_tag.tag, "FA");
    }

    #[test]
    fn rejects_bracketed_text_that_is_not_a_header() {
        assert_eq!(parse_header("[ not a header ]"), None);
        assert_eq!(parse_header("[ 12-11 15:26:12.747 650:680 X/Tag ]"), None);
        assert_eq!(parse_header("--------- beginning of main"), None);
    }

    #[test]
    fn decodes_invalid_utf8_without_failing() {
        let decoded = decode_line(b"caf\xC3\n");
        assert_eq!(decoded, "caf\u{FFFD}");
    }

    #[test]
    fn parses_multiline_entry_verbatim() {
        let entries = parse_all(&[HEADER, "StrictMode policy violation", "\tat okio.Okio.sink(JvmOkio.kt:8) ", ""]);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].message, "StrictMode policy violation\n\tat okio.Okio.sink(JvmOkio.kt:8) ");
        assert_eq!(entries[0].raw.lines().count(), 3);
    }

    #[test]
    fn keeps_separate_entries_with_identical_header_apart() {
        let entries = parse_all(&[HEADER, "first", "", HEADER, "second", ""]);
        let messages: Vec<&str> = entries.iter().map(|entry| entry.message.as_str()).collect();
        assert_eq!(messages, ["first", "second"]);
    }

    #[test]
    fn joins_payload_chunks_without_separator() {
        let first = format!("{{\"a\":\"{}", "x".repeat(4023 - 6));
        let entries = parse_all(&[HEADER, &first, "", HEADER, "yz\"}", ""]);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].message, format!("{first}yz\"}}"));
    }

    #[test]
    fn does_not_join_chunk_with_different_header() {
        let chunk = "x".repeat(4023);
        let other = "[ 12-11 15:33:13.137 11691:11797 D/StrictMode ]";
        assert_eq!(parse_all(&[HEADER, &chunk, "", other, "next", ""]).len(), 2);
    }

    #[test]
    fn skips_buffer_markers() {
        let entries = parse_all(&["--------- beginning of main", HEADER, "only", ""]);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].message, "only");
    }

    #[test]
    fn keeps_continuation_after_idle_flush() {
        let mut parser = LogStreamParser::default();
        assert!(parser.push_line(HEADER.to_owned()).is_empty());
        assert!(parser.push_line("part one".to_owned()).is_empty());
        assert_eq!(parser.flush().len(), 1);
        assert!(parser.push_line("part two".to_owned()).is_empty());
        let late = parser.flush();
        assert_eq!(late.len(), 1);
        assert_eq!(late[0].message, "part two");
        assert_eq!(late[0].tag, "StrictMode");
    }

    #[test]
    fn flush_on_empty_parser_returns_nothing() {
        assert!(LogStreamParser::default().flush().is_empty());
    }

    /// Real split entries captured from a device (`logcat -v long`); sensitive
    /// values are masked with same-length placeholders so chunk boundaries hold.
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct SplitLogCase {
        name: String,
        lines: Vec<String>,
        expected_message: String,
        expected_tag: String,
        /// Set on corrupted fixtures: "message", "newline" or "header".
        #[serde(default)]
        corruption: Option<String>,
    }

    /// A valid entry fed before a case, so text from a case whose header is
    /// corrupted has something to attach to, as it would in a live stream.
    const SENTINEL: [&str; 3] = ["[ 12-11 00:00:00.000     1:    1 I/Sentinel ]", "sentinel", ""];

    /// Mirrors the production read path: one byte stream, split on `\n`,
    /// decoded with `decode_line`, then parsed.
    fn parse_stream(lines: &[String]) -> Vec<LogEntry> {
        let stream = lines.join("\n");
        let mut parser = LogStreamParser::default();
        let mut entries: Vec<LogEntry> = stream
            .as_bytes()
            .split(|byte| *byte == b'\n')
            .flat_map(|bytes| parser.push_line(decode_line(bytes)))
            .collect();
        entries.extend(parser.flush());
        entries
    }

    /// `decode_line` treats any `\r` right before a line break as part of a
    /// CRLF terminator, so such `\r`s cannot survive; mirror that here.
    fn without_cr_before_lf(text: &str) -> String {
        text.split('\n').map(|line| line.trim_end_matches('\r')).collect::<Vec<_>>().join("\n")
    }

    /// Exactly one entry with the expected tag and message.
    fn exact_problem(case: &SplitLogCase, expected_message: &str) -> Option<String> {
        let entries = parse_stream(&case.lines);
        match entries.as_slice() {
            [entry] if entry.tag != case.expected_tag => Some(format!("tag {:?}", entry.tag)),
            [entry] if entry.message != expected_message => {
                let at = entry.message.bytes().zip(expected_message.bytes()).take_while(|(a, b)| a == b).count();
                Some(format!("message differs at byte {at} (got {} bytes, expected {})", entry.message.len(), expected_message.len()))
            }
            [_] => None,
            entries => Some(format!("{} entries instead of 1", entries.len())),
        }
    }

    /// A corrupted header cannot be recovered, but no message text may be
    /// lost: every message line must still reach the output somewhere.
    fn data_loss_problem(case: &SplitLogCase) -> Option<String> {
        let stream: Vec<String> = SENTINEL.iter().map(|line| (*line).to_owned()).chain(case.lines.iter().cloned()).collect();
        let output = parse_stream(&stream).iter().map(|entry| entry.message.as_str()).collect::<Vec<_>>().join("\n");
        let lost = case
            .lines
            .iter()
            .filter(|line| !line.is_empty() && parse_header(line).is_none() && !output.contains(line.as_str()))
            .count();
        (lost > 0).then(|| format!("{lost} message line(s) lost"))
    }

    fn assert_fixture_merges(fixture_json: &str) {
        let cases: Vec<SplitLogCase> = serde_json::from_str(fixture_json).expect("valid fixture");
        assert_eq!(cases.len(), 50);
        let failures: Vec<String> = cases
            .iter()
            .filter_map(|case| {
                let problem = match case.corruption.as_deref() {
                    None | Some("message") => exact_problem(case, &case.expected_message),
                    Some("newline") => exact_problem(case, &without_cr_before_lf(&case.expected_message)),
                    Some("header") => data_loss_problem(case),
                    Some(other) => Some(format!("unknown corruption category {other:?}")),
                }?;
                Some(format!("{}: {problem}", case.name))
            })
            .collect();
        assert!(failures.is_empty(), "{} case(s) failed:\n{}", failures.len(), failures.join("\n"));
    }

    #[test]
    fn merges_real_split_logs_from_fixture() {
        assert_fixture_merges(include_str!("../tests/fixtures/split_logs.json"));
    }

    #[test]
    fn merges_real_split_logs_from_fixture_sample_2() {
        assert_fixture_merges(include_str!("../tests/fixtures/split_logs_2.json"));
    }

    /// Sample 2 with 300-500 random characters injected per case.
    #[test]
    fn merges_real_split_logs_from_fixture_sample_2_corrupted() {
        assert_fixture_merges(include_str!("../tests/fixtures/split_logs_2_corrupted.json"));
    }
}
