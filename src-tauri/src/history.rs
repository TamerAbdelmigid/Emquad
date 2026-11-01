//! Versions are commits in a bare repository at `.emquad/history.git`.
//!
//! Trees are built from, and written back to, the project folder by this module rather than by
//! git's index and checkout. That keeps file bytes untouched (no line-ending conversion) and
//! leaves any git repository the user keeps in the same folder alone.

use crate::diff::{Block, diff_blocks};
use crate::error::{Error, Result};
use crate::project::{Project, as_text, atomic_write, remove_file_retry};
use git2::{ObjectType, Oid, Repository, Signature, Sort, Tree};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};
use ts_rs::TS;

pub const MAIN: &str = "refs/heads/main";
pub const WORKING: &str = "working";
/// Far beyond any real LaTeX project; see `History::files_in`.
const MAX_TREE_DEPTH: usize = 64;
const MAX_TREE_FILES: usize = 100_000;

#[derive(Debug, Clone)]
pub struct Author {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Version {
    pub id: String,
    /// snapshot, export, automatic, merge, restore
    pub kind: String,
    pub label: String,
    pub author: String,
    pub author_id: String,
    /// Seconds since the Unix epoch.
    #[ts(type = "number")]
    pub time: i64,
    pub parents: Vec<String>,
    /// Set when this version is the head of an imported bundle.
    pub bundle_id: Option<String>,
    /// An imported bundle that has not been merged yet.
    pub pending: bool,
    /// Made by this project's own line of work rather than only present in a bundle.
    pub on_main: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct HistoryList {
    pub versions: Vec<Version>,
    pub head: Option<String>,
    /// The working copy differs from the latest version.
    pub dirty: bool,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ChangedFile {
    pub path: String,
    /// added, modified or deleted
    pub status: String,
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FileDiff {
    pub path: String,
    /// Empty when the file is not text.
    pub blocks: Vec<Block>,
    pub binary: bool,
}

/// Check a set of paths that are about to exist side by side in a project folder: each must be
/// a safe name, and on filesystems that ignore case no two may differ only in capitalisation.
pub fn check_paths<'a>(paths: impl Iterator<Item = &'a String>) -> Result<()> {
    let mut seen: HashMap<String, &String> = HashMap::new();
    for path in paths {
        crate::project::clean_rel(path)?;
        if cfg!(any(windows, target_os = "macos"))
            && let Some(other) = seen.insert(path.to_lowercase(), path)
        {
            return Err(Error::app(
                "case_collision",
                format!(
                    "{other:?} and {path:?} differ only in capital letters and cannot both exist on this computer"
                ),
            ));
        }
    }
    Ok(())
}

pub struct History {
    pub repo: Repository,
}

/// What each working file was last stored as, by its size and time of change, so that showing
/// History reads again only the files that changed since. Only for showing: a version, and any
/// decision that leads to overwriting files, reads every file, since a file can change without
/// its size and time doing so (one put back from a backup, say).
#[derive(Default)]
pub struct WorkingCache(Mutex<HashMap<PathBuf, (u64, SystemTime, Oid)>>);

impl WorkingCache {
    /// A file changed this recently is read again however it looks: a second change within
    /// the same tick of the clock would not show in its time of change.
    const SETTLED: Duration = Duration::from_secs(2);

    /// The stored object for the file at `path`, stored now when it changed or was not seen.
    fn blob(&self, repo: &Repository, path: &Path) -> Result<Oid> {
        let meta = fs::metadata(path)?;
        let changed = meta.modified().ok();
        if let Some(changed) = changed {
            let cache = self.0.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(&(len, time, oid)) = cache.get(path)
                && len == meta.len()
                && time == changed
                && repo.odb()?.exists(oid)
            {
                return Ok(oid);
            }
        }
        let oid = repo.blob(&fs::read(path)?)?;
        if let Some(changed) = changed
            && SystemTime::now()
                .duration_since(changed)
                .is_ok_and(|age| age >= Self::SETTLED)
        {
            let mut cache = self.0.lock().unwrap_or_else(|e| e.into_inner());
            cache.insert(path.to_path_buf(), (meta.len(), changed, oid));
        }
        Ok(oid)
    }
}

fn trailer<'a>(message: &'a str, key: &str) -> Option<&'a str> {
    message
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix(key)?.strip_prefix(": "))
}

impl History {
    pub fn open(project: &Project) -> Result<History> {
        let dir = project.history_dir();
        let repo = if dir.join("HEAD").exists() {
            Repository::open_bare(&dir)?
        } else {
            fs::create_dir_all(&dir)?;
            let repo = Repository::init_bare(&dir)?;
            repo.set_head(MAIN)?;
            repo
        };
        Ok(History { repo })
    }

    pub fn head(&self) -> Option<Oid> {
        self.repo.refname_to_id(MAIN).ok()
    }

    pub fn parse_id(&self, id: &str) -> Result<Oid> {
        let oid = Oid::from_str(id).map_err(|_| Error::app("not_found", "Unknown version"))?;
        self.repo
            .find_commit(oid)
            .map_err(|_| Error::app("not_found", "Unknown version"))?;
        Ok(oid)
    }

    fn tree_from_dir(
        &self,
        dir: &Path,
        root: bool,
        cache: Option<&WorkingCache>,
    ) -> Result<Option<Oid>> {
        let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<std::io::Result<_>>()?;
        entries.sort_by_key(|e| e.file_name());
        let mut builder = self.repo.treebuilder(None)?;
        for entry in entries {
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if !crate::project::is_tracked(name, root) {
                continue;
            }
            let ty = entry.file_type()?;
            if ty.is_dir() {
                if let Some(sub) = self.tree_from_dir(&entry.path(), false, cache)? {
                    builder.insert(name, sub, 0o040000)?;
                }
            } else if ty.is_file() {
                let blob = match cache {
                    Some(cache) => cache.blob(&self.repo, &entry.path())?,
                    None => self.repo.blob(&fs::read(entry.path())?)?,
                };
                builder.insert(name, blob, 0o100644)?;
            }
        }
        if builder.is_empty() && !root {
            return Ok(None);
        }
        Ok(Some(builder.write()?))
    }

    /// Store the folder's current files and return the tree that describes them.
    pub fn tree_of_dir(&self, dir: &Path) -> Result<Oid> {
        Ok(self
            .tree_from_dir(dir, true, None)?
            .expect("root tree always exists"))
    }

    /// The working copy's tree for showing it, the files unchanged since `cache` last saw them
    /// not read again. Never for a version or a decision: see `WorkingCache`.
    fn working_tree_for_display(&self, project: &Project, cache: &WorkingCache) -> Result<Oid> {
        Ok(self
            .tree_from_dir(&project.root, true, Some(cache))?
            .expect("root tree always exists"))
    }

    pub fn is_dirty(&self, project: &Project) -> Result<bool> {
        let work = self.tree_of_dir(&project.root)?;
        self.differs_from_head(work)
    }

    fn differs_from_head(&self, work: Oid) -> Result<bool> {
        Ok(match self.head() {
            Some(head) => self.repo.find_commit(head)?.tree_id() != work,
            None => true,
        })
    }

    pub fn commit(
        &self,
        tree: Oid,
        parents: &[Oid],
        author: &Author,
        kind: &str,
        label: &str,
        bundle_id: Option<&str>,
    ) -> Result<Oid> {
        let sig = Signature::now(&author.name, &format!("{}@emquad.invalid", author.id))?;
        let mut message = format!("{label}\n\nEmquad-Kind: {kind}\n");
        if let Some(id) = bundle_id {
            message.push_str(&format!("Emquad-Bundle: {id}\n"));
        }
        let tree = self.repo.find_tree(tree)?;
        let parent_commits: Vec<_> = parents
            .iter()
            .map(|p| self.repo.find_commit(*p))
            .collect::<std::result::Result<_, _>>()?;
        let refs: Vec<&git2::Commit> = parent_commits.iter().collect();
        Ok(self
            .repo
            .commit(Some(MAIN), &sig, &sig, &message, &tree, &refs)?)
    }

    /// Record the working copy as a version. Automatic snapshots are skipped when nothing changed.
    pub fn snapshot(
        &self,
        project: &Project,
        author: &Author,
        kind: &str,
        label: &str,
    ) -> Result<Oid> {
        let tree = self.tree_of_dir(&project.root)?;
        let head = self.head();
        if let Some(head) = head
            && kind == "automatic"
            && self.repo.find_commit(head)?.tree_id() == tree
        {
            return Ok(head);
        }
        let parents: Vec<Oid> = head.into_iter().collect();
        self.commit(tree, &parents, author, kind, label, None)
    }

    fn bundle_refs(&self) -> Result<HashMap<Oid, String>> {
        let mut out = HashMap::new();
        for r in self.repo.references_glob("refs/bundles/*")? {
            let r = r?;
            if let (Ok(name), Some(target)) = (r.name(), r.target()) {
                out.insert(target, name.trim_start_matches("refs/bundles/").to_string());
            }
        }
        Ok(out)
    }

    pub fn bundle_head(&self, bundle_id: &str) -> Result<Oid> {
        self.repo
            .refname_to_id(&format!("refs/bundles/{bundle_id}"))
            .map_err(|_| Error::app("not_found", "That bundle has not been imported"))
    }

    pub fn is_ancestor(&self, ancestor: Oid, of: Oid) -> Result<bool> {
        Ok(ancestor == of || self.repo.graph_descendant_of(of, ancestor)?)
    }

    pub fn list(&self, project: &Project) -> Result<HistoryList> {
        self.list_with(project, None)
    }

    /// The same, for showing: whether the working copy has changes is told with `cache`.
    pub fn list_for_display(&self, project: &Project, cache: &WorkingCache) -> Result<HistoryList> {
        self.list_with(project, Some(cache))
    }

    fn list_with(&self, project: &Project, cache: Option<&WorkingCache>) -> Result<HistoryList> {
        let head = self.head();
        let bundles = self.bundle_refs()?;
        let mut on_main = HashSet::new();
        if let Some(head) = head {
            let mut walk = self.repo.revwalk()?;
            walk.push(head)?;
            for oid in walk {
                on_main.insert(oid?);
            }
        }
        let mut walk = self.repo.revwalk()?;
        walk.set_sorting(Sort::TIME | Sort::TOPOLOGICAL)?;
        if let Some(head) = head {
            walk.push(head)?;
        }
        for oid in bundles.keys() {
            walk.push(*oid)?;
        }
        let mut versions = Vec::new();
        for oid in walk {
            let oid = oid?;
            let commit = self.repo.find_commit(oid)?;
            let message = commit.message().unwrap_or_default();
            let author = commit.author();
            let bundle_id = bundles.get(&oid).cloned();
            versions.push(Version {
                id: oid.to_string(),
                kind: trailer(message, "Emquad-Kind").unwrap_or("snapshot").into(),
                label: commit.summary().ok().flatten().unwrap_or_default().into(),
                author: author.name().unwrap_or_default().into(),
                author_id: author
                    .email()
                    .unwrap_or_default()
                    .trim_end_matches("@emquad.invalid")
                    .into(),
                time: commit.time().seconds(),
                parents: commit.parent_ids().map(|p| p.to_string()).collect(),
                pending: bundle_id.is_some() && !on_main.contains(&oid),
                bundle_id,
                on_main: on_main.contains(&oid),
            });
        }
        Ok(HistoryList {
            versions,
            head: head.map(|h| h.to_string()),
            dirty: match cache {
                Some(cache) => {
                    self.differs_from_head(self.working_tree_for_display(project, cache)?)?
                }
                None => self.is_dirty(project)?,
            },
        })
    }

    /// The tree for a version id, or for the working copy when `spec` is "working".
    pub fn tree_for(&self, project: &Project, spec: &str) -> Result<Oid> {
        if spec == WORKING {
            self.tree_of_dir(&project.root)
        } else {
            Ok(self.repo.find_commit(self.parse_id(spec)?)?.tree_id())
        }
    }

    /// The same, for showing: the working copy is read with `cache`.
    pub fn tree_for_display(
        &self,
        project: &Project,
        spec: &str,
        cache: &WorkingCache,
    ) -> Result<Oid> {
        if spec == WORKING {
            self.working_tree_for_display(project, cache)
        } else {
            self.tree_for(project, spec)
        }
    }

    fn empty_tree(&self) -> Result<Oid> {
        Ok(self.repo.treebuilder(None)?.write()?)
    }

    /// What a version is naturally compared with: the working copy against the latest version,
    /// a pending bundle against the common ancestor, anything else against its first parent.
    pub fn natural_base(&self, spec: &str) -> Result<Oid> {
        if spec == WORKING {
            // The working copy is compared with the latest version the user made, passing over
            // the automatic ones kept while writing or before a delete, so that the changes since
            // read as a whole. With none of the user's own yet, with the latest there is.
            let Some(head) = self.head() else {
                return self.empty_tree();
            };
            let mut at = Some(head);
            while let Some(oid) = at {
                let commit = self.repo.find_commit(oid)?;
                if trailer(commit.message().unwrap_or(""), "Emquad-Kind") != Some("automatic") {
                    return Ok(commit.tree_id());
                }
                at = commit.parent_id(0).ok();
            }
            return Ok(self.repo.find_commit(head)?.tree_id());
        }
        let oid = self.parse_id(spec)?;
        if let Some(head) = self.head()
            && self.bundle_refs()?.contains_key(&oid)
            && !self.is_ancestor(oid, head)?
            && let Ok(base) = self.repo.merge_base(head, oid)
        {
            return Ok(self.repo.find_commit(base)?.tree_id());
        }
        match self.repo.find_commit(oid)?.parent(0) {
            Ok(parent) => Ok(parent.tree_id()),
            Err(_) => self.empty_tree(),
        }
    }

    /// Every file in a tree, by forward-slash path. Bounded in depth and size: a crafted
    /// history can describe an astronomically large tree in a few bytes by reusing one folder
    /// many times over, and listing it must fail rather than hang the app.
    pub fn files_in(&self, tree: Oid) -> Result<BTreeMap<String, Oid>> {
        fn walk(
            repo: &Repository,
            tree: &Tree,
            prefix: &str,
            depth: usize,
            out: &mut BTreeMap<String, Oid>,
        ) -> Result<()> {
            if depth > MAX_TREE_DEPTH {
                return Err(Error::app("bad_path", "Folders are nested too deeply"));
            }
            for entry in tree.iter() {
                let Ok(name) = entry.name() else { continue };
                let path = if prefix.is_empty() {
                    name.to_string()
                } else {
                    format!("{prefix}/{name}")
                };
                match entry.kind() {
                    Some(ObjectType::Tree) => {
                        walk(repo, &repo.find_tree(entry.id())?, &path, depth + 1, out)?
                    }
                    Some(ObjectType::Blob) => {
                        if out.len() >= MAX_TREE_FILES {
                            return Err(Error::app("bad_path", "There are too many files"));
                        }
                        out.insert(path, entry.id());
                    }
                    _ => {}
                }
            }
            Ok(())
        }
        let mut out = BTreeMap::new();
        walk(&self.repo, &self.repo.find_tree(tree)?, "", 0, &mut out)?;
        Ok(out)
    }

    pub fn blob(&self, id: Oid) -> Result<Vec<u8>> {
        Ok(self.repo.find_blob(id)?.content().to_vec())
    }

    pub fn changed_files(&self, old: Oid, new: Oid) -> Result<Vec<ChangedFile>> {
        let (a, b) = (self.files_in(old)?, self.files_in(new)?);
        let mut out = Vec::new();
        for (path, id) in &b {
            match a.get(path) {
                None => out.push(ChangedFile {
                    path: path.clone(),
                    status: "added".into(),
                }),
                Some(old_id) if old_id != id => out.push(ChangedFile {
                    path: path.clone(),
                    status: "modified".into(),
                }),
                _ => {}
            }
        }
        for path in a.keys().filter(|p| !b.contains_key(*p)) {
            out.push(ChangedFile {
                path: path.clone(),
                status: "deleted".into(),
            });
        }
        out.sort_by(|x, y| x.path.cmp(&y.path));
        Ok(out)
    }

    pub fn file_diff(&self, old: Oid, new: Oid, path: &str) -> Result<FileDiff> {
        // The one file looked up by its path, rather than every file of both versions listed.
        let read = |tree: Oid| -> Result<Vec<u8>> {
            match self.repo.find_tree(tree)?.get_path(Path::new(path)) {
                Ok(entry) if entry.kind() == Some(ObjectType::Blob) => self.blob(entry.id()),
                _ => Ok(Vec::new()),
            }
        };
        let (a, b) = (read(old)?, read(new)?);
        match (as_text(&a), as_text(&b)) {
            (Some(a), Some(b)) => Ok(FileDiff {
                path: path.into(),
                blocks: diff_blocks(a, b),
                binary: false,
            }),
            _ => Ok(FileDiff {
                path: path.into(),
                blocks: Vec::new(),
                binary: true,
            }),
        }
    }

    /// Check, across every version reachable from `head`, that each stored path is one this
    /// app would be willing to write. Used on bundles before any of their history is accepted.
    pub fn check_history_paths(&self, head: Oid) -> Result<()> {
        let mut walk = self.repo.revwalk()?;
        walk.push(head)?;
        let mut seen = HashSet::new();
        for oid in walk {
            let tree = self.repo.find_commit(oid?)?.tree_id();
            if seen.insert(tree) {
                check_paths(self.files_in(tree)?.keys())?;
            }
        }
        Ok(())
    }

    /// Make the project folder's files identical to a tree: write what differs, remove the rest.
    /// Every path is checked before anything is touched, so a tree this app cannot represent
    /// safely is refused whole rather than applied in part.
    pub fn checkout(&self, project: &Project, tree: Oid) -> Result<()> {
        let wanted = self.files_in(tree)?;
        check_paths(wanted.keys())?;
        // Removals first: on a filesystem that ignores case, a file renamed only in its
        // capitalisation is the same file under both names.
        for (rel, path) in project.walk_files()? {
            if !wanted.contains_key(&rel) {
                remove_file_retry(&path)?;
                let mut dir = path.parent();
                while let Some(d) = dir.filter(|d| *d != project.root) {
                    if fs::remove_dir(d).is_err() {
                        break;
                    }
                    dir = d.parent();
                }
            }
        }
        for (rel, id) in &wanted {
            let path = project.resolve(rel)?;
            let same = fs::read(&path)
                .ok()
                .and_then(|bytes| Oid::hash_object(ObjectType::Blob, &bytes).ok())
                == Some(*id);
            if !same {
                // Versions do not record empty folders, so one may be sitting where a file goes.
                if path.is_dir() {
                    fs::remove_dir(&path)?;
                }
                atomic_write(&path, &self.blob(*id)?)?;
            }
        }
        Ok(())
    }

    /// Keep a version of the work as it is saved, at most one every `every` seconds: someone
    /// who never takes a snapshot still has the last hour's work in History. Nothing is taken
    /// when the files are as the latest version has them. `now` is in seconds since the epoch.
    pub fn keep_while_writing(
        &self,
        project: &Project,
        author: &Author,
        now: i64,
        every: i64,
    ) -> Result<Option<Oid>> {
        if let Some(head) = self.head()
            && now - self.repo.find_commit(head)?.time().seconds() < every
        {
            return Ok(None);
        }
        let before = self.head();
        let taken = self.snapshot(project, author, "automatic", "Saved while writing")?;
        Ok((Some(taken) != before).then_some(taken))
    }

    /// Delete a file or folder of the project, taking an automatic snapshot first, so that
    /// History can bring it back.
    pub fn delete_kept(&self, project: &Project, author: &Author, rel: &str) -> Result<()> {
        if project.resolve(rel)? == project.root {
            return Err(Error::app("bad_path", "Cannot delete the project folder"));
        }
        self.snapshot(project, author, "automatic", &format!("Before deleting {rel}"))
            .map_err(|e| {
                Error::app(
                    "not_kept",
                    format!("{rel} was not deleted, because a version of the project could not be kept first, from which it could be brought back ({e})."),
                )
            })?;
        project.delete(rel)
    }

    /// Go back to a version. Nothing is rewritten: the pre-restore state is snapshotted first and
    /// the restored state is recorded as a new version.
    pub fn restore(&self, project: &Project, author: &Author, version: &str) -> Result<Oid> {
        let target = self.repo.find_commit(self.parse_id(version)?)?;
        let label = target
            .summary()
            .ok()
            .flatten()
            .unwrap_or("version")
            .to_string();
        self.snapshot(
            project,
            author,
            "automatic",
            &format!("Before restoring {label}"),
        )?;
        if let Err(e) = self.checkout(project, target.tree_id()) {
            // Put the files back as they were; the snapshot just taken holds that state.
            let put_back = self
                .head()
                .and_then(|h| self.repo.find_commit(h).ok())
                .is_some_and(|c| self.checkout(project, c.tree_id()).is_ok());
            return Err(Error::app(
                "restore_failed",
                format!(
                    "That version could not be restored ({e}). {}",
                    if put_back {
                        "Your files were put back as they were."
                    } else {
                        "Some files may have changed: restore the version saved just before from History."
                    }
                ),
            ));
        }
        self.snapshot(project, author, "restore", &format!("Restored {label}"))
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn author(name: &str) -> Author {
        Author {
            id: format!("id-{name}"),
            name: name.into(),
        }
    }

    pub fn read_all(p: &Project) -> BTreeMap<String, Vec<u8>> {
        p.walk_files()
            .unwrap()
            .into_iter()
            .map(|(rel, path)| (rel, fs::read(path).unwrap()))
            .collect()
    }

    pub fn new_project(dir: &Path) -> (Project, History) {
        let p = Project::create(dir, "paper", "article").unwrap();
        let h = History::open(&p).unwrap();
        (p, h)
    }

    #[test]
    fn changes_are_shown_since_the_users_own_version_not_one_kept_automatically() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        // With only automatic versions, the latest is the base.
        h.snapshot(&p, &me, "automatic", "Saved while writing")
            .unwrap();
        assert_eq!(
            h.natural_base(WORKING).unwrap(),
            h.tree_of_dir(&p.root).unwrap()
        );
        p.write_file("main.tex", "Sent to my supervisor.\n")
            .unwrap();
        let sent = h.snapshot(&p, &me, "snapshot", "Sent").unwrap();
        p.write_file("main.tex", "An hour later.\n").unwrap();
        h.snapshot(&p, &me, "automatic", "Saved while writing")
            .unwrap();
        p.write_file("main.tex", "Two hours later.\n").unwrap();
        h.snapshot(&p, &me, "automatic", "Before deleting x")
            .unwrap();
        assert_eq!(
            h.natural_base(WORKING).unwrap(),
            h.repo.find_commit(sent).unwrap().tree_id()
        );
    }

    #[test]
    fn work_is_kept_while_writing_at_most_once_in_a_while() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        let now = || {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs() as i64
        };
        // The first save of a project with no history keeps a version.
        let first = h.keep_while_writing(&p, &me, now(), 600).unwrap();
        assert!(first.is_some());
        // Within ten minutes, no more, changed or not.
        p.write_file("main.tex", "changed\n").unwrap();
        assert_eq!(h.keep_while_writing(&p, &me, now(), 600).unwrap(), None);
        // Later, the change is kept, labelled as such.
        let later = h
            .keep_while_writing(&p, &me, now() + 601, 600)
            .unwrap()
            .unwrap();
        let list = h.list(&p).unwrap();
        let kept = list
            .versions
            .iter()
            .find(|v| v.id == later.to_string())
            .unwrap();
        assert_eq!(
            (kept.kind.as_str(), kept.label.as_str()),
            ("automatic", "Saved while writing")
        );
        // And nothing when nothing changed since.
        assert_eq!(
            h.keep_while_writing(&p, &me, now() + 1300, 600).unwrap(),
            None
        );
    }

    #[test]
    fn a_deleted_file_can_be_brought_back_from_history() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        p.write_file("chapters/one.tex", "Never snapshotted by hand.\n")
            .unwrap();
        h.delete_kept(&p, &me, "chapters").unwrap();
        assert!(!p.root.join("chapters").exists());
        let list = h.list(&p).unwrap();
        let before = list
            .versions
            .iter()
            .find(|v| v.label == "Before deleting chapters")
            .expect("a version taken before the delete");
        assert_eq!(before.kind, "automatic");
        h.restore(&p, &me, &before.id).unwrap();
        assert_eq!(
            fs::read_to_string(p.root.join("chapters/one.tex")).unwrap(),
            "Never snapshotted by hand.\n"
        );
        // A path outside the project is refused before anything is taken or deleted.
        let versions = h.list(&p).unwrap().versions.len();
        assert!(h.delete_kept(&p, &me, "../outside").is_err());
        // Nor is the project folder itself, named however.
        assert!(h.delete_kept(&p, &me, "").is_err());
        assert!(h.delete_kept(&p, &me, "./").is_err());
        assert_eq!(h.list(&p).unwrap().versions.len(), versions);
    }

    #[test]
    fn history_is_shown_without_reading_unchanged_files_and_versions_read_them_all() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        let cache = WorkingCache::default();
        let path = p.root.join("main.tex");
        let an_hour_ago = SystemTime::now() - Duration::from_secs(3600);
        let settle = |text: &str| {
            fs::write(&path, text).unwrap();
            fs::File::options()
                .write(true)
                .open(&path)
                .unwrap()
                .set_modified(an_hour_ago)
                .unwrap();
        };
        settle("aaaa\n");
        h.snapshot(&p, &me, "snapshot", "A").unwrap();
        // Shown with the cache, the working copy reads as the uncached one does.
        let shown = h.list_for_display(&p, &cache).unwrap();
        assert!(!shown.dirty);
        assert_eq!(
            h.tree_for_display(&p, WORKING, &cache).unwrap(),
            h.tree_for(&p, WORKING).unwrap()
        );
        // A change that alters the size is seen through the cache.
        settle("aaaaaa\n");
        assert!(h.list_for_display(&p, &cache).unwrap().dirty);
        settle("aaaa\n");
        assert!(!h.list_for_display(&p, &cache).unwrap().dirty);
        // A change that keeps the size and the time of change can pass the cache unseen, so a
        // version never takes the cache's word: it stores the bytes as they are (invariant 2).
        settle("bbbb\n");
        assert!(
            !h.list_for_display(&p, &cache).unwrap().dirty,
            "shown from the cache"
        );
        let version = h.snapshot(&p, &me, "snapshot", "B").unwrap();
        let tree = h.repo.find_commit(version).unwrap().tree().unwrap();
        let stored = h
            .blob(tree.get_path(Path::new("main.tex")).unwrap().id())
            .unwrap();
        assert_eq!(stored, b"bbbb\n");
        assert!(!h.is_dirty(&p).unwrap());
    }

    #[test]
    fn a_file_just_changed_is_read_again_however_it_looks() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let cache = WorkingCache::default();
        p.write_file("main.tex", "one\n").unwrap();
        h.snapshot(&p, &author("Tamer"), "snapshot", "A").unwrap();
        assert!(!h.list_for_display(&p, &cache).unwrap().dirty);
        // Written within the same moment, at the same size: not taken from the cache.
        p.write_file("main.tex", "two\n").unwrap();
        assert!(h.list_for_display(&p, &cache).unwrap().dirty);
        assert!(cache.0.lock().unwrap().is_empty());
    }

    #[test]
    fn snapshots_persist_and_list_newest_first() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        let first = h.snapshot(&p, &me, "snapshot", "Draft 1").unwrap();
        // Unchanged: an automatic snapshot is skipped, a named one is not.
        assert_eq!(h.snapshot(&p, &me, "automatic", "auto").unwrap(), first);
        p.write_file("main.tex", "changed\n").unwrap();
        h.snapshot(&p, &me, "snapshot", "Draft 2").unwrap();

        let reopened = History::open(&p).unwrap();
        let list = reopened.list(&p).unwrap();
        let labels: Vec<_> = list.versions.iter().map(|v| v.label.as_str()).collect();
        assert_eq!(labels, ["Draft 2", "Draft 1"]);
        assert_eq!(list.versions[0].author, "Tamer");
        assert_eq!(list.versions[0].author_id, "id-Tamer");
        assert!(!list.dirty);
    }

    #[test]
    fn restore_is_byte_exact_removes_extra_files_and_keeps_the_prior_state() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        p.write_file("sections/a.tex", "crlf\r\nline\r\n").unwrap();
        fs::write(p.root.join("fig.bin"), [0u8, 1, 2, 255]).unwrap();
        let v1 = h.snapshot(&p, &me, "snapshot", "Draft 1").unwrap();
        let state1 = read_all(&p);

        p.write_file("sections/a.tex", "edited\n").unwrap();
        p.write_file("extra/new.tex", "new\n").unwrap();
        p.delete("fig.bin").unwrap();
        let state2 = read_all(&p);

        h.restore(&p, &me, &v1.to_string()).unwrap();
        assert_eq!(read_all(&p), state1);
        assert!(!p.root.join("extra").exists());

        // The unsaved state from before the restore is itself restorable.
        let list = h.list(&p).unwrap();
        let before = list
            .versions
            .iter()
            .find(|v| v.label.starts_with("Before restoring"))
            .unwrap();
        h.restore(&p, &me, &before.id).unwrap();
        assert_eq!(read_all(&p), state2);
    }

    #[test]
    fn diffs_cover_added_deleted_modified_and_binary_files() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        p.write_file("a.tex", "one\r\ntwo\r\n").unwrap();
        p.write_file("gone.tex", "x\n").unwrap();
        fs::write(p.root.join("fig.bin"), [0u8, 1]).unwrap();
        let v1 = h.snapshot(&p, &me, "snapshot", "Draft 1").unwrap();
        p.write_file("a.tex", "one\r\nTWO\r\n").unwrap();
        p.delete("gone.tex").unwrap();
        p.write_file("new.tex", "n\n").unwrap();
        fs::write(p.root.join("fig.bin"), [0u8, 2]).unwrap();

        let old = h.repo.find_commit(v1).unwrap().tree_id();
        let new = h.tree_for(&p, WORKING).unwrap();
        assert_eq!(h.natural_base(WORKING).unwrap(), old);
        let changed: Vec<_> = h
            .changed_files(old, new)
            .unwrap()
            .into_iter()
            .map(|c| (c.path, c.status))
            .collect();
        assert_eq!(
            changed,
            [
                ("a.tex".to_string(), "modified".to_string()),
                ("fig.bin".into(), "modified".into()),
                ("gone.tex".into(), "deleted".into()),
                ("new.tex".into(), "added".into()),
            ]
        );
        assert!(h.file_diff(old, new, "fig.bin").unwrap().binary);
        let d = h.file_diff(old, new, "a.tex").unwrap();
        assert!(matches!(&d.blocks[1], Block::Change { new_text, .. } if new_text == "TWO\r\n"));
    }

    /// A tree made by hand, as a bundle from elsewhere could contain.
    fn tree_with(h: &History, files: &[(&str, &str)]) -> Oid {
        let mut builder = h.repo.treebuilder(None).unwrap();
        for (name, content) in files {
            let blob = h.repo.blob(content.as_bytes()).unwrap();
            builder.insert(name, blob, 0o100644).unwrap();
        }
        builder.write().unwrap()
    }

    #[test]
    fn a_tree_with_an_unsafe_name_is_refused_before_anything_changes() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        p.write_file("keep.tex", "keep").unwrap();
        let before = read_all(&p);
        let tree = tree_with(&h, &[("main.tex", "new"), ("draft~1.tex", "alias")]);
        assert_eq!(h.checkout(&p, tree).unwrap_err().code(), "bad_path");
        assert_eq!(read_all(&p), before, "nothing may be deleted or written");
        let commit = h
            .commit(tree, &[], &author("Lina"), "snapshot", "bad", None)
            .unwrap();
        assert_eq!(
            h.check_history_paths(commit).unwrap_err().code(),
            "bad_path"
        );
    }

    #[cfg(windows)]
    #[test]
    fn names_differing_only_in_case_are_refused_and_a_case_rename_is_applied() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let before = read_all(&p);
        let both = tree_with(&h, &[("Main.tex", "a"), ("main.tex", "b")]);
        assert_eq!(h.checkout(&p, both).unwrap_err().code(), "case_collision");
        assert_eq!(read_all(&p), before);

        let renamed = tree_with(&h, &[("Main.tex", "renamed")]);
        h.checkout(&p, renamed).unwrap();
        let names: Vec<_> = fs::read_dir(&p.root)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n != ".emquad")
            .collect();
        assert_eq!(names, ["Main.tex"]);
        assert_eq!(
            fs::read_to_string(p.root.join("Main.tex")).unwrap(),
            "renamed"
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_restore_that_cannot_complete_puts_the_files_back() {
        let tmp = tempfile::tempdir().unwrap();
        let (p, h) = new_project(&tmp.path().join("p"));
        let me = author("Tamer");
        p.write_file("a.tex", "old a").unwrap();
        p.write_file("z.tex", "old z").unwrap();
        let v1 = h.snapshot(&p, &me, "snapshot", "Draft 1").unwrap();
        p.write_file("a.tex", "new a").unwrap();
        p.write_file("z.tex", "new z").unwrap();
        let before = read_all(&p);
        // z.tex cannot be replaced while it is read-only; a.tex is rewritten before it.
        let blocked = p.root.join("z.tex");
        let mut perms = fs::metadata(&blocked).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&blocked, perms.clone()).unwrap();
        let outcome = h.restore(&p, &me, &v1.to_string());
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        fs::set_permissions(&blocked, perms).unwrap();
        assert_eq!(outcome.unwrap_err().code(), "restore_failed");
        assert_eq!(
            read_all(&p),
            before,
            "a failed restore leaves the files as they were"
        );
    }

    #[test]
    fn a_tree_that_expands_without_bound_is_refused_quickly() {
        let tmp = tempfile::tempdir().unwrap();
        let (_p, h) = new_project(&tmp.path().join("p"));
        // Each level holds the level below twice: 2^40 files described by 40 small trees.
        let mut level = tree_with(&h, &[("a.tex", "x")]);
        for _ in 0..40 {
            let mut builder = h.repo.treebuilder(None).unwrap();
            builder.insert("l", level, 0o040000).unwrap();
            builder.insert("r", level, 0o040000).unwrap();
            level = builder.write().unwrap();
        }
        assert_eq!(h.files_in(level).unwrap_err().code(), "bad_path");
        // A single chain deeper than any real project is refused as well.
        let mut chain = tree_with(&h, &[("a.tex", "x")]);
        for _ in 0..80 {
            let mut builder = h.repo.treebuilder(None).unwrap();
            builder.insert("d", chain, 0o040000).unwrap();
            chain = builder.write().unwrap();
        }
        assert_eq!(h.files_in(chain).unwrap_err().code(), "bad_path");
    }

    #[test]
    fn the_users_own_git_repository_is_left_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("p");
        let (p, h) = new_project(&dir);
        fs::create_dir_all(dir.join(".git")).unwrap();
        fs::write(dir.join(".git/config"), "theirs").unwrap();
        let v = h
            .snapshot(&p, &author("Tamer"), "snapshot", "Draft 1")
            .unwrap();
        let files = h
            .files_in(h.repo.find_commit(v).unwrap().tree_id())
            .unwrap();
        assert_eq!(files.keys().collect::<Vec<_>>(), ["main.tex"]);
        h.checkout(&p, h.repo.find_commit(v).unwrap().tree_id())
            .unwrap();
        assert_eq!(fs::read(dir.join(".git/config")).unwrap(), b"theirs");
    }
}
