#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Batch<'a> {
    pub sql: &'a str,
    pub repeat: u32,
}

#[derive(Default)]
struct LexState {
    quote_end: Option<u8>,
    comment_depth: usize,
}

impl LexState {
    fn scan(&mut self, line: &str) {
        let mut bytes = line.as_bytes().iter().copied().peekable();
        while let Some(byte) = bytes.next() {
            if let Some(end) = self.quote_end {
                if byte == end && bytes.next_if_eq(&end).is_none() {
                    self.quote_end = None;
                }
                continue;
            }
            match (byte, bytes.peek(), self.comment_depth) {
                (b'/', Some(b'*'), _) => { bytes.next(); self.comment_depth += 1; }
                (b'*', Some(b'/'), 1..) => { bytes.next(); self.comment_depth -= 1; }
                (b'-', Some(b'-'), 0) => break,
                (b'\'' | b'"', _, 0) => self.quote_end = Some(byte),
                (b'[', _, 0) => self.quote_end = Some(b']'),
                _ => {}
            }
        }
    }
}

pub(super) fn split(sql: &str) -> Result<Vec<Batch<'_>>, String> {
    let sql = sql.strip_prefix('\u{feff}').unwrap_or(sql);
    let mut batches = Vec::new();
    let mut state = LexState::default();
    let mut start = 0;
    let mut position = 0;
    for (line_number, line) in sql.split_inclusive('\n').enumerate() {
        let next = position + line.len();
        if state.quote_end.is_none() && state.comment_depth == 0 {
            let command = line.split_once("--").map_or(line, |(code, _)| code);
            let mut words = command.split_whitespace();
            if words.next().is_some_and(|word| word.eq_ignore_ascii_case("GO")) {
                let count = words.next();
                if words.next().is_none() && count.is_none_or(|value| value.bytes().all(|byte| byte.is_ascii_digit())) {
                    let repeat = count.unwrap_or("1").parse::<u32>().ok().filter(|value| *value > 0)
                        .ok_or_else(|| format!("Satır {}: GO tekrar sayısı pozitif bir tam sayı olmalı.", line_number + 1))?;
                    let batch = &sql[start..position];
                    if !batch.trim().is_empty() {
                        batches.push(Batch { sql: batch, repeat });
                    }
                    start = next;
                    position = next;
                    continue;
                }
            }
        }
        state.scan(line);
        position = next;
    }
    let batch = &sql[start..];
    if !batch.trim().is_empty() {
        batches.push(Batch { sql: batch, repeat: 1 });
    }
    Ok(batches)
}

#[cfg(test)]
mod tests {
    use super::{split, Batch};

    #[test]
    fn handles_case_comments_repeat_and_crlf() {
        assert_eq!(split("SELECT 1\r\n go 2 -- twice\r\nSELECT 2\nGO").unwrap(),
            [Batch { sql: "SELECT 1\r\n", repeat: 2 }, Batch { sql: "SELECT 2\n", repeat: 1 }]);
    }

    #[test]
    fn preserves_go_inside_literals_identifiers_and_nested_comments() {
        let source = "SELECT 'a''\nGO\nb', [a]]\nGO\nb], \"a\nGO\nb\"\n/* outer\n/* inner */\nGO\n*/\nGO\nSELECT 2";
        let batches = split(source).unwrap();
        assert_eq!(batches.len(), 2);
        assert_eq!(batches[0].sql.matches("\nGO\n").count(), 4);
        assert_eq!(batches[1].sql, "SELECT 2");
    }

    #[test]
    fn rejects_zero_and_skips_empty_batches() {
        assert!(split("SELECT 1\nGO 0").is_err());
        assert!(split("\u{feff}GO\n\nGO -- empty").unwrap().is_empty());
    }
}
