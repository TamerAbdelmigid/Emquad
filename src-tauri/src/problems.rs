//! A record of what went wrong inside the app, for the user to read and send with a report. It
//! stays on this computer, in the app's own settings folder, and never grows past a set size.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The most the record may weigh; past it, the older half is dropped.
const MAX_RECORD: u64 = 256 << 10;
/// The most kept of one problem.
const MAX_PROBLEM: usize = 4000;
/// The most shown of the record.
const MAX_SHOWN: usize = 20_000;

static WRITING: Mutex<()> = Mutex::new(());

fn file(config_dir: &Path) -> PathBuf {
    config_dir.join("problems.log")
}

/// The last `most` bytes of a text, or a few less, so as to begin at a character.
fn tail(text: &str, most: usize) -> &str {
    let from = (text.len().saturating_sub(most)..=text.len())
        .find(|&i| text.is_char_boundary(i))
        .unwrap_or(text.len());
    &text[from..]
}

/// Write down a problem, with when it happened and in which version.
pub fn record(config_dir: &Path, what: &str) -> std::io::Result<()> {
    // Never waited for: this also runs while the app is stopping, perhaps in the middle of itself.
    let held = WRITING.try_lock();
    let path = file(config_dir);
    if held.is_ok() && std::fs::metadata(&path).is_ok_and(|m| m.len() > MAX_RECORD) {
        let old = std::fs::read(&path)?;
        let old = String::from_utf8_lossy(&old);
        let kept = tail(&old, MAX_RECORD as usize / 2);
        // From the start of a problem, not the middle of one.
        std::fs::write(&path, kept.split_once("\n\n").map_or("", |(_, rest)| rest))?;
    }
    let what: String = what.trim().chars().take(MAX_PROBLEM).collect();
    // A blank line is what ends a problem.
    let lines: Vec<&str> = what.lines().filter(|l| !l.trim().is_empty()).collect();
    let entry = format!(
        "{}  Emquad {}\n{}\n\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        env!("CARGO_PKG_VERSION"),
        lines.join("\n")
    );
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)?
        .write_all(entry.as_bytes())
}

/// The newest problems; empty when there have been none.
pub fn recent(config_dir: &Path) -> String {
    let all = std::fs::read(file(config_dir)).unwrap_or_default();
    let all = String::from_utf8_lossy(&all);
    let shown = tail(&all, MAX_SHOWN);
    if shown.len() == all.len() {
        return shown.trim_end().to_string();
    }
    shown
        .split_once("\n\n")
        .map_or(shown, |(_, rest)| rest)
        .trim_end()
        .to_string()
}

/// From now on, write down each panic before what usually happens on one.
pub fn record_panics(config_dir: PathBuf) {
    let usual = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = record(&config_dir, &format!("Internal error: {info}"));
        usual(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn problems_are_kept_newest_last_and_the_record_stays_small() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(recent(dir.path()), "");
        record(dir.path(), "first\n\n  \nmore of the first\n").unwrap();
        let shown = recent(dir.path());
        assert!(shown.contains(concat!("Emquad ", env!("CARGO_PKG_VERSION"))));
        assert!(shown.ends_with("\nfirst\nmore of the first"), "{shown}");

        for i in 0..400 {
            record(dir.path(), &format!("problem {i} {}", "é".repeat(5000))).unwrap();
        }
        let size = std::fs::metadata(file(dir.path())).unwrap().len();
        assert!(size <= MAX_RECORD + 10_000, "{size}");
        let shown = recent(dir.path());
        assert!(shown.len() <= MAX_SHOWN);
        assert!(shown.starts_with("20"), "begins at a problem's date");
        assert!(shown.contains("problem 399 ") && !shown.contains("first"));
    }
}
