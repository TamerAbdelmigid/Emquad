//! Turning the project's main file into a PDF with whichever engine is available.

use crate::error::{Error, Result};
use crate::project::Project;
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Diagnostic {
    /// "error" or "warning"
    pub severity: String,
    /// Project-relative path, forward slashes.
    pub file: String,
    /// 1-based; 0 when the log gives no line.
    pub line: u32,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BuildOutput {
    pub ok: bool,
    pub cancelled: bool,
    pub engine: String,
    pub diagnostics: Vec<Diagnostic>,
    /// A PDF exists, from this run or an earlier one.
    pub has_pdf: bool,
    #[ts(type = "number")]
    pub duration_ms: u64,
}

pub trait Engine: Send + Sync {
    fn name(&self) -> &'static str;
    /// The command to run, with the working directory already set to the main file's folder.
    fn command(&self, main_name: &str, build_dir: &Path) -> Command;
}

pub struct Tectonic(pub PathBuf);
pub struct Latexmk(pub PathBuf);

impl Engine for Tectonic {
    fn name(&self) -> &'static str {
        "tectonic"
    }
    fn command(&self, main_name: &str, build_dir: &Path) -> Command {
        let mut c = Command::new(&self.0);
        // The .aux it writes is kept, in the app's own build folder: the page view shows
        // references by the numbers it records.
        c.args([
            "-X",
            "compile",
            "--synctex",
            "--keep-logs",
            "--keep-intermediates",
            "--outdir",
        ])
        .arg(build_dir)
        .arg(main_name);
        c
    }
}

impl Engine for Latexmk {
    fn name(&self) -> &'static str {
        "latexmk"
    }
    fn command(&self, main_name: &str, build_dir: &Path) -> Command {
        let mut c = Command::new(&self.0);
        c.args([
            "-pdf",
            "-interaction=nonstopmode",
            "-file-line-error",
            "-synctex=1",
        ])
        .arg(format!("-outdir={}", build_dir.display()))
        .arg(main_name);
        c
    }
}

fn exe_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

fn path_dirs() -> Vec<PathBuf> {
    std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default()
}

/// The first of `dirs` that holds the program `name`.
fn find_in(name: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    let file = exe_name(name);
    dirs.iter().map(|d| d.join(&file)).find(|p| p.is_file())
}

/// Look for an executable in a set of extra folders first, then on PATH.
pub fn find_exe(name: &str, extra_dirs: &[PathBuf]) -> Option<PathBuf> {
    find_in(name, &[extra_dirs, &path_dirs()].concat())
}

/// Why there is no latexmk to compile with.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum NoLatexmk {
    Missing,
    /// MiKTeX's latexmk is there, but no Perl to run it.
    NeedsPerl,
}

/// The first latexmk in `dirs` that can run. MiKTeX's latexmk.exe runs the latexmk Perl script
/// with a Perl found on PATH, and stops at once without one; TeX Live's brings its own Perl, so
/// one later on PATH is taken over MiKTeX's that cannot run.
fn latexmk_in(dirs: &[PathBuf]) -> std::result::Result<PathBuf, NoLatexmk> {
    let perl = find_in("perl", dirs).is_some();
    let mut why = NoLatexmk::Missing;
    for exe in dirs.iter().map(|d| d.join(exe_name("latexmk"))) {
        if !exe.is_file() {
            continue;
        }
        let miktex = exe
            .parent()
            .is_some_and(|d| d.join(exe_name("initexmf")).is_file());
        if !miktex || perl {
            return Ok(exe);
        }
        why = NoLatexmk::NeedsPerl;
    }
    Err(why)
}

/// The system latexmk that can run, found on PATH.
pub fn find_latexmk() -> std::result::Result<PathBuf, NoLatexmk> {
    latexmk_in(&path_dirs())
}

/// Which compilers can be used on this computer: Tectonic, and latexmk or why not.
pub fn available(sidecar_dirs: &[PathBuf]) -> (bool, std::result::Result<PathBuf, NoLatexmk>) {
    (find_exe("tectonic", sidecar_dirs).is_some(), find_latexmk())
}

/// Choose the engine for a project. "auto" prefers the bundled Tectonic and falls back to a
/// system latexmk. An explicit choice is honoured: if that compiler is missing the compile is
/// refused with a message that says so, rather than quietly using the other one.
pub fn pick_engine(preference: &str, sidecar_dirs: &[PathBuf]) -> Result<Box<dyn Engine>> {
    let tectonic =
        || find_exe("tectonic", sidecar_dirs).map(|p| Box::new(Tectonic(p)) as Box<dyn Engine>);
    let latexmk = find_latexmk().map(|p| Box::new(Latexmk(p)) as Box<dyn Engine>);
    let missing = |message: &str| Error::app("no_engine", message);
    match (preference, latexmk) {
        ("tectonic", _) => tectonic().ok_or_else(|| {
            missing("This project is set to use Tectonic, but Emquad's bundled compiler is missing. Reinstall Emquad or choose another compiler in Settings.")
        }),
        ("latexmk", Ok(engine)) => Ok(engine),
        ("latexmk", Err(NoLatexmk::Missing)) => Err(missing(
            "This project is set to use latexmk, but none was found on this computer. Install a TeX distribution or choose another compiler in Settings.",
        )),
        ("latexmk", Err(NoLatexmk::NeedsPerl)) => Err(missing(
            "This project is set to use latexmk, which MiKTeX runs with Perl, and Perl was not found on this computer. Install Perl, for example Strawberry Perl, then restart Emquad; or choose another compiler in Settings.",
        )),
        (_, Ok(engine)) => Ok(tectonic().unwrap_or(engine)),
        (_, Err(why)) => tectonic().ok_or_else(|| match why {
            NoLatexmk::NeedsPerl => missing("No LaTeX compiler can run. Emquad's bundled compiler is missing, and MiKTeX's latexmk needs Perl, which was not found on this computer. Reinstall Emquad, or install Perl, for example Strawberry Perl, then restart Emquad."),
            NoLatexmk::Missing => missing("No LaTeX compiler was found. Emquad's bundled compiler is missing and there is no latexmk on this computer."),
        }),
    }
}

/// Stop a running compile, including the programs it started.
pub fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let _ = quiet(Command::new("taskkill").args(["/T", "/F", "/PID", &pid.to_string()]))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").arg(pid.to_string()).status();
    }
}

/// Keep child processes from flashing a console window on Windows.
pub(crate) fn quiet(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

pub fn pdf_path(project: &Project) -> PathBuf {
    let stem = Path::new(&project.info.main_file)
        .file_stem()
        .map(|s| s.to_os_string())
        .unwrap_or_default();
    project.build_dir().join(stem).with_extension("pdf")
}

/// Run one compile. `running` holds the child's process id while it runs so another thread can
/// cancel it; `on_log` receives output lines as they arrive.
/// Pass the compiler's lines on as they come, gathered into one call at most every `every`, and
/// return them all: a long document prints tens of thousands of lines, and each call reaches the
/// window as a message of its own.
fn relay(
    rx: mpsc::Receiver<String>,
    on_log: &(dyn Fn(&[String]) + Sync),
    every: Duration,
) -> String {
    let mut output = String::new();
    let mut batch = Vec::new();
    let mut sent: Option<Instant> = None;
    loop {
        let done = match rx.recv_timeout(every) {
            Ok(line) => {
                output.push_str(&line);
                output.push('\n');
                batch.push(line);
                false
            }
            Err(mpsc::RecvTimeoutError::Timeout) => false,
            Err(mpsc::RecvTimeoutError::Disconnected) => true,
        };
        if !batch.is_empty() && (done || sent.is_none_or(|s| s.elapsed() >= every)) {
            on_log(&batch);
            batch.clear();
            sent = Some(Instant::now());
        }
        if done {
            return output;
        }
    }
}

pub fn run(
    project: &Project,
    engine: &dyn Engine,
    running: &Arc<Mutex<Option<u32>>>,
    on_log: &(dyn Fn(&[String]) + Sync),
) -> Result<BuildOutput> {
    if project.info.main_file.is_empty() {
        return Err(Error::app(
            "no_main_file",
            "This project has no main .tex file to compile",
        ));
    }
    let main = project.resolve(&project.info.main_file)?;
    let (cwd, main_name) = (
        main.parent().unwrap_or(&project.root),
        main.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default(),
    );
    let build = project.build_dir();
    fs::create_dir_all(&build)?;
    let started = Instant::now();

    let mut command = engine.command(main_name, &build);
    // A project that was given packages by a bundle compiles from its own store of them.
    let own_packages = crate::packages::project_cache(project);
    if engine.name() == "tectonic" && own_packages.is_dir() {
        command.env("TECTONIC_CACHE_DIR", &own_packages);
    }
    quiet(&mut command)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|e| {
        Error::app(
            "engine_failed",
            format!("Could not start {}: {e}", engine.name()),
        )
    })?;
    *running.lock().unwrap() = Some(child.id());

    let (tx, rx) = mpsc::channel::<String>();
    let mut readers = Vec::new();
    let streams: [Option<Box<dyn std::io::Read + Send>>; 2] = [
        child.stdout.take().map(|s| Box::new(s) as _),
        child.stderr.take().map(|s| Box::new(s) as _),
    ];
    for stream in streams.into_iter().flatten() {
        let tx = tx.clone();
        readers.push(std::thread::spawn(move || {
            let mut reader = BufReader::new(stream);
            let mut buf = Vec::new();
            while reader.read_until(b'\n', &mut buf).unwrap_or(0) > 0 {
                let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                if tx.send(line).is_err() {
                    break;
                }
                buf.clear();
            }
        }));
    }
    drop(tx);
    let output = relay(rx, on_log, Duration::from_millis(50));
    for r in readers {
        let _ = r.join();
    }
    let status = child.wait()?;
    let cancelled = running.lock().unwrap().take().is_none();

    // The engine's own log file is more complete than what it prints, when it exists.
    let log_file = pdf_path(project).with_extension("log");
    let log = fs::read(&log_file)
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();
    let mut diagnostics = parse_log(&format!("{log}\n{output}"), &project.info.main_file);
    diagnostics.dedup();
    explain_missing_files(&mut diagnostics, engine.name());
    let has_pdf = pdf_path(project).is_file();
    let ok = !cancelled
        && status.success()
        && has_pdf
        && !diagnostics.iter().any(|d| d.severity == "error");
    Ok(BuildOutput {
        ok,
        cancelled,
        engine: engine.name().into(),
        diagnostics,
        has_pdf,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

fn clean_file(raw: &str, main_file: &str) -> String {
    let f = raw.trim().replace('\\', "/");
    let f = f.strip_prefix("./").unwrap_or(&f);
    if f.is_empty() {
        return main_file.to_string();
    }
    // Tectonic names an included file the way the document did, usually without ".tex".
    let has_extension = f.rsplit('/').next().is_some_and(|name| name.contains('.'));
    if has_extension {
        f.to_string()
    } else {
        format!("{f}.tex")
    }
}

/// Tectonic fetches a package the first time a document uses it. When a file is reported as
/// missing, the usual cause is that it could not be fetched, so say that.
pub fn explain_missing_files(diagnostics: &mut [Diagnostic], engine: &str) {
    if engine != "tectonic" {
        return;
    }
    for d in diagnostics.iter_mut() {
        if d.severity == "error" && d.message.contains("File `") && d.message.contains("not found")
        {
            d.message.push_str(
                " Emquad downloads a package the first time it is used: check the internet connection and compile again, or check the package name.",
            );
        }
    }
}

/// Pull errors and warnings out of compiler output. Log formats are irregular, so this
/// recognises the common shapes and ignores the rest; see the fixture tests below.
pub fn parse_log(log: &str, main_file: &str) -> Vec<Diagnostic> {
    // "./sections/a.tex:12: Undefined control sequence."  (file-line-error style)
    let file_line =
        Regex::new(r"^(?:error: )?([^\s:][^:\n]*\.(?:tex|sty|cls|bib|bbl|aux)):(\d+): (.+)$")
            .unwrap();
    // "warning: main.tex:7: Overfull \hbox ..." and "error: sections/proof:2: Undefined ..."
    // (Tectonic; the file may be given without its extension)
    let tectonic = Regex::new(r"^(warning|error): ([^:\n]+):(\d+): (.+)$").unwrap();
    // "LaTeX Warning: Reference `x' on page 1 undefined on input line 9."
    let latex_warn = Regex::new(r"^(?:LaTeX|Package \S+) Warning: (.+)$").unwrap();
    let on_line = Regex::new(r"on input line (\d+)").unwrap();
    // "! Undefined control sequence." followed some lines later by "l.12 \foo"
    let bang = Regex::new(r"^! (.+)$").unwrap();
    let l_dot = Regex::new(r"^l\.(\d+)").unwrap();

    let lines: Vec<&str> = log.lines().collect();
    let mut out: Vec<Diagnostic> = Vec::new();
    let mut seen_file_line_errors = false;
    let mut unplaced: Vec<Diagnostic> = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if let Some(c) = tectonic.captures(line) {
            seen_file_line_errors |= &c[1] == "error";
            out.push(Diagnostic {
                severity: c[1].to_string(),
                file: clean_file(&c[2], main_file),
                line: c[3].parse().unwrap_or(0),
                message: c[4].trim().into(),
            });
        } else if let Some(c) = file_line.captures(line) {
            seen_file_line_errors = true;
            out.push(Diagnostic {
                severity: "error".into(),
                file: clean_file(&c[1], main_file),
                line: c[2].parse().unwrap_or(0),
                message: c[3].trim().into(),
            });
        } else if let Some(c) = latex_warn.captures(line) {
            // Warnings wrap; join the continuation so "on input line N" is found.
            let mut message = c[1].trim().to_string();
            if !message.ends_with('.')
                && let Some(next) = lines.get(i + 1)
            {
                message.push(' ');
                message.push_str(next.trim());
            }
            out.push(Diagnostic {
                severity: "warning".into(),
                file: main_file.into(),
                line: on_line
                    .captures(&message)
                    .and_then(|c| c[1].parse().ok())
                    .unwrap_or(0),
                message,
            });
        } else if let Some(c) = bang.captures(line) {
            let line_no = lines[i + 1..]
                .iter()
                .take(12)
                .find_map(|l| l_dot.captures(l))
                .and_then(|c| c[1].parse().ok())
                .unwrap_or(0);
            unplaced.push(Diagnostic {
                severity: "error".into(),
                file: main_file.into(),
                line: line_no,
                message: c[1].trim().into(),
            });
        }
    }
    // A "! ..." error names no file. When the same run also reports errors with a file and a
    // line, those describe the same problems better, so the unplaced ones are dropped.
    if !seen_file_line_errors {
        out.extend(unplaced);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compiler_lines_reach_the_window_together_in_order_and_all_of_them() {
        let (tx, rx) = mpsc::channel();
        let sender = std::thread::spawn(move || {
            for i in 0..1000 {
                tx.send(format!("line {i}")).unwrap();
            }
        });
        let calls = Mutex::new(Vec::<Vec<String>>::new());
        let output = relay(
            rx,
            &|batch: &[String]| calls.lock().unwrap().push(batch.to_vec()),
            Duration::from_millis(50),
        );
        sender.join().unwrap();
        let calls = calls.into_inner().unwrap();
        let all: Vec<String> = calls.iter().flatten().cloned().collect();
        assert_eq!(
            all,
            (0..1000).map(|i| format!("line {i}")).collect::<Vec<_>>()
        );
        assert_eq!(output.lines().count(), 1000);
        // Sent in a burst, they go in a few calls, not one for each.
        assert!(calls.len() < 50, "{} calls", calls.len());
    }

    fn d(severity: &str, file: &str, line: u32, message: &str) -> Diagnostic {
        Diagnostic {
            severity: severity.into(),
            file: file.into(),
            line,
            message: message.into(),
        }
    }

    #[test]
    fn file_line_error_style_including_an_included_file() {
        let log = "(./main.tex\nLaTeX2e <2024-11-01>\n(./sections/proof.tex\n./sections/proof.tex:4: Undefined control sequence.\nl.4 \\foo\n         bar\n)\n./main.tex:21: LaTeX Error: \\begin{equation} on input line 19 ended by \\end{document}.\n";
        assert_eq!(
            parse_log(log, "main.tex"),
            [
                d(
                    "error",
                    "sections/proof.tex",
                    4,
                    "Undefined control sequence."
                ),
                d(
                    "error",
                    "main.tex",
                    21,
                    "LaTeX Error: \\begin{equation} on input line 19 ended by \\end{document}."
                ),
            ]
        );
    }

    #[test]
    fn classic_bang_errors_take_their_line_from_the_l_dot_marker() {
        let log = "! Undefined control sequence.\n<recently read> \\foo \n\nl.12 \\foo\n         bar\n? \n";
        assert_eq!(
            parse_log(log, "main.tex"),
            [d("error", "main.tex", 12, "Undefined control sequence.")]
        );
    }

    #[test]
    fn warnings_from_latex_and_tectonic() {
        let log = "LaTeX Warning: Reference `eq:polar' on page 1 undefined on input line 9.\n\nPackage hyperref Warning: Token not allowed in a PDF string\n(hyperref)                on input line 14.\nwarning: main.tex:7: Overfull \\hbox (12.3pt too wide) in paragraph\nerror: main.tex:3: Undefined control sequence\n";
        assert_eq!(
            parse_log(log, "main.tex"),
            [
                d(
                    "warning",
                    "main.tex",
                    9,
                    "Reference `eq:polar' on page 1 undefined on input line 9."
                ),
                d(
                    "warning",
                    "main.tex",
                    14,
                    "Token not allowed in a PDF string (hyperref)                on input line 14."
                ),
                d(
                    "warning",
                    "main.tex",
                    7,
                    "Overfull \\hbox (12.3pt too wide) in paragraph"
                ),
                d("error", "main.tex", 3, "Undefined control sequence"),
            ]
        );
    }

    #[test]
    fn tectonic_names_included_files_without_their_extension() {
        // The engine's own log comes first and has only the "!" form; Tectonic's summary line,
        // which names the file, comes after it.
        let log = "(main.tex\n(sections/proof\n! Undefined control sequence.\nl.2 Broken \\undefinedcommand\n                             here.\nNo pages of output.\n\nnote: downloading size10.clo\nerror: sections/proof:2: Undefined control sequence\nerror: something bad happened inside XeTeX; its output follows:\nerror: the XeTeX engine had an unrecoverable error\n";
        assert_eq!(
            parse_log(log, "main.tex"),
            [d(
                "error",
                "sections/proof.tex",
                2,
                "Undefined control sequence"
            )]
        );
    }

    #[test]
    fn a_missing_package_under_tectonic_is_explained() {
        let log = "error: main.tex:3: ! LaTeX Error: File `chessboard.sty' not found.\n";
        let mut found = parse_log(log, "main.tex");
        let plain = found[0].message.clone();
        explain_missing_files(&mut found, "latexmk");
        assert_eq!(
            found[0].message, plain,
            "another engine's message is left alone"
        );
        explain_missing_files(&mut found, "tectonic");
        assert!(found[0].message.starts_with(&plain));
        assert!(found[0].message.contains("check the internet connection"));
    }

    #[test]
    fn a_clean_log_has_no_diagnostics() {
        assert!(
            parse_log(
                "Output written on main.pdf (1 page, 12345 bytes).\n",
                "main.tex"
            )
            .is_empty()
        );
    }

    /// A folder holding empty files with these program names, as `find_in` looks for them.
    fn programs(names: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for name in names {
            fs::write(dir.path().join(exe_name(name)), b"").unwrap();
        }
        dir
    }

    #[test]
    fn miktex_latexmk_without_perl_needs_perl_and_with_it_can_run() {
        let miktex = programs(&["latexmk", "initexmf"]);
        let perl = programs(&["perl"]);
        assert_eq!(
            latexmk_in(&[miktex.path().to_path_buf()]),
            Err(NoLatexmk::NeedsPerl)
        );
        let with_perl = [miktex.path().to_path_buf(), perl.path().to_path_buf()];
        assert_eq!(
            latexmk_in(&with_perl),
            Ok(miktex.path().join(exe_name("latexmk")))
        );
    }

    #[test]
    fn a_later_latexmk_that_can_run_is_taken_over_miktex_s_without_perl() {
        let miktex = programs(&["latexmk", "initexmf"]);
        let tex_live = programs(&["latexmk", "runscript"]);
        let both = [miktex.path().to_path_buf(), tex_live.path().to_path_buf()];
        assert_eq!(
            latexmk_in(&both),
            Ok(tex_live.path().join(exe_name("latexmk")))
        );
    }

    #[test]
    fn tex_live_latexmk_runs_without_a_perl_on_path_and_none_is_missing() {
        let tex_live = programs(&["latexmk", "runscript"]);
        assert_eq!(
            latexmk_in(&[tex_live.path().to_path_buf()]),
            Ok(tex_live.path().join(exe_name("latexmk")))
        );
        let empty = programs(&[]);
        assert_eq!(
            latexmk_in(&[empty.path().to_path_buf()]),
            Err(NoLatexmk::Missing)
        );
    }
}
