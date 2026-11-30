// SPDX-License-Identifier: Apache-2.0

//! Paths the file tools refuse whatever the sandbox root allows: ALMS's own
//! state.
//!
//! The default data directory, `./.alms`, sits inside the default project
//! root, so the project-root sandbox lets every `fs_*` tool reach the
//! database, `settings.json`, the logs and, until v0.2.4, `secrets.json`. An
//! agent has no business reading any of them, and the browser test that
//! found this saw a guarded agent try to `ls` and `grep` `.alms`, stopped
//! only by the approval prompt.
//!
//! The gateway registers, once at boot:
//!
//! - its data directory, with the subdirectories agents are meant to use
//!   inside it excepted (`agents/`, the agent metadata and workspace
//!   directory, and `worktrees/`; see `docs/security-model.md` § 4.4);
//! - the secrets file and the database files, wherever they are, since
//!   `ALMS_SECRETS_PATH` and `ALMS_DB_PATH` can put them anywhere, including
//!   inside the project root.
//!
//! A path inside a protected directory is still allowed when it is inside one
//! of the calling tool's extra read roots. That is how an agent reads its own
//! run's spill files under `shell_output/<run>/` and `tool-output/<run>/`,
//! which the gateway grants per run, while another run's spill files stay
//! out of reach. A protected *file* is refused even then.
//!
//! The registry is process-wide because the data directory is: one gateway
//! per process. Registration only adds, so the tests of a binary that boots
//! many gateways, each on its own temporary directory, never lose one
//! another's entries.
//!
//! This covers the `fs_*` tools only. `shell` does not inspect paths in a
//! command, and on macOS and Windows nothing stops a shell command from
//! reading these files. See `docs/security-model.md` § 4.4.

use crate::builtin::canonicalize_best_effort;
use crate::{SandboxError, SandboxResult};
use parking_lot::RwLock;
use std::path::{Path, PathBuf};

/// One registered entry, stored canonical.
#[derive(Debug, Clone)]
struct ProtectedEntry {
    path: PathBuf,
    /// Subdirectories of `path` that are not protected. Empty for a file.
    except: Vec<PathBuf>,
    /// A file is refused even inside a granted extra read root.
    is_file: bool,
}

static PROTECTED: RwLock<Vec<ProtectedEntry>> = RwLock::new(Vec::new());

fn canonical(path: &Path) -> PathBuf {
    let absolute = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    canonicalize_best_effort(&absolute).unwrap_or(absolute)
}

/// Protect everything under `dir` except the subtrees in `except`.
pub fn protect_dir(dir: &Path, except: &[PathBuf]) {
    let entry = ProtectedEntry {
        path: canonical(dir),
        except: except.iter().map(|p| canonical(p)).collect(),
        is_file: false,
    };
    tracing::debug!(dir = %entry.path.display(), except = ?entry.except, "File tools refuse this directory");
    PROTECTED.write().push(entry);
}

/// Protect one file, which need not exist yet.
pub fn protect_file(file: &Path) {
    let entry = ProtectedEntry {
        path: canonical(file),
        except: Vec::new(),
        is_file: true,
    };
    tracing::debug!(file = %entry.path.display(), "File tools refuse this file");
    PROTECTED.write().push(entry);
}

/// Protect a SQLite database and the files SQLite keeps beside it.
pub fn protect_database(db_path: &Path) {
    protect_file(db_path);
    let name = db_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned());
    if let Some(name) = name {
        for suffix in ["-wal", "-shm", "-journal"] {
            protect_file(&db_path.with_file_name(format!("{name}{suffix}")));
        }
    }
}

/// Whether `resolved`, a canonical path, is ALMS state the file tools must
/// not touch. `granted` are the calling tool's extra read roots, canonical
/// (a walk calls this per file, so the caller resolves them once).
pub(crate) fn is_protected(resolved: &Path, granted: &[PathBuf]) -> bool {
    let entries = PROTECTED.read();
    entries.iter().any(|entry| {
        if !resolved.starts_with(&entry.path) {
            return false;
        }
        if entry.is_file {
            return true;
        }
        let excepted = entry.except.iter().any(|e| resolved.starts_with(e));
        let is_granted = granted.iter().any(|g| resolved.starts_with(g));
        !excepted && !is_granted
    })
}

/// Whether the file tools refuse `path` when no extra read root grants it.
/// For callers outside this crate, which register entries and check what
/// they registered.
pub fn refuses(path: &Path) -> bool {
    is_protected(&canonical(path), &[])
}

/// Refuse `resolved` (canonical) if it is protected. `requested` is what the
/// agent asked for, for the message.
pub(crate) fn reject_protected(
    resolved: &Path,
    requested: &str,
    granted: &[PathBuf],
) -> SandboxResult<()> {
    if PROTECTED.read().is_empty() {
        return Ok(());
    }
    let granted: Vec<PathBuf> = granted.iter().map(|g| canonical(g)).collect();
    if is_protected(resolved, &granted) {
        return Err(SandboxError::SandboxViolation(format!(
            "Path '{requested}' is ALMS internal state (its database, settings, logs, secrets \
             or other runs' output) and is not available to tools. Agent workspaces under \
             .alms/agents/ are."
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_data_dir_is_refused_except_where_agents_work() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join(".alms");
        let agents = data.join("agents");
        std::fs::create_dir_all(agents.join("tester")).unwrap();
        protect_dir(&data, std::slice::from_ref(&agents));

        let data = canonical(&data);
        assert!(is_protected(&data.join("secrets.json"), &[]));
        assert!(is_protected(&data.join("alms.db"), &[]));
        assert!(is_protected(&data.join("logs").join("alms.log"), &[]));
        assert!(is_protected(&data, &[]), "listing the directory itself");
        assert!(!is_protected(&data.join("agents/tester/memories.md"), &[]));
        assert!(
            !is_protected(&dir.path().canonicalize().unwrap().join("src/main.rs"), &[]),
            "the rest of the project is untouched"
        );
    }

    #[test]
    fn a_granted_spill_dir_is_readable_and_other_runs_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("state");
        let mine = data.join("shell_output").join("run-mine");
        std::fs::create_dir_all(&mine).unwrap();
        protect_dir(&data, &[]);

        let data = canonical(&data);
        let granted = [canonical(&mine)];
        assert!(!is_protected(
            &data.join("shell_output/run-mine/shell_1.log"),
            &granted
        ));
        assert!(is_protected(
            &data.join("shell_output/run-other/shell_1.log"),
            &granted
        ));
    }

    #[test]
    fn a_protected_file_is_refused_even_inside_a_granted_root() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = dir.path().join("config").join("secrets.json");
        protect_file(&secrets);
        let granted = [canonical(dir.path())];
        assert!(is_protected(&canonical(&secrets), &granted));
    }

    // -- through the tools ---------------------------------------------------

    use crate::Tool;
    use crate::builtin::{FsEditTool, FsGlobTool, FsGrepTool, FsListTool, FsReadTool, FsWriteTool};

    /// A project with the default `./.alms` inside it, as a fresh install
    /// has it, registered the way the gateway registers it.
    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let data = root.join(".alms");
        let files = [
            (
                "secrets.json",
                r#"{"api_keys":{"openrouter":"sk-or-SECRET"}}"#,
            ),
            ("alms.db", "sk-or-SECRET in a sqlite page"),
            ("settings.json", "{}"),
            ("logs/alms.log", "sk-or-SECRET logged"),
            (
                "shell_output/other-run/shell_1.log",
                "sk-or-SECRET in output",
            ),
            ("agents/tester/memories.md", "remember the octopus"),
        ];
        for (rel, body) in files {
            let path = data.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, body).unwrap();
        }
        std::fs::write(root.join("notes.md"), "project notes").unwrap();
        protect_dir(&data, &[data.join("agents"), data.join("worktrees")]);
        dir
    }

    #[tokio::test]
    async fn fs_read_and_fs_list_refuse_the_data_dir_but_not_agent_workspaces() {
        let dir = project();
        let read = FsReadTool::sandboxed(dir.path().to_path_buf());
        for path in [
            ".alms/secrets.json",
            ".alms/alms.db",
            ".alms/settings.json",
            ".alms/logs/alms.log",
            ".alms/shell_output/other-run/shell_1.log",
            "./.alms/agents/../secrets.json",
        ] {
            let err = read
                .execute(serde_json::json!({ "path": path }))
                .await
                .expect_err(path);
            assert!(
                err.to_string().contains("ALMS internal state"),
                "{path}: {err}"
            );
        }
        let absolute = dir.path().join(".alms").join("secrets.json");
        assert!(
            read.execute(serde_json::json!({ "path": absolute.to_str().unwrap() }))
                .await
                .is_err()
        );
        let ok = read
            .execute(serde_json::json!({ "path": ".alms/agents/tester/memories.md" }))
            .await
            .unwrap();
        assert!(ok.to_string().contains("remember the octopus"));
        assert!(
            read.execute(serde_json::json!({ "path": "notes.md" }))
                .await
                .is_ok()
        );

        let list = FsListTool::sandboxed(dir.path().to_path_buf());
        assert!(
            list.execute(serde_json::json!({ "path": ".alms" }))
                .await
                .is_err()
        );
        assert!(
            list.execute(serde_json::json!({ "path": ".alms/agents" }))
                .await
                .is_ok()
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_symlink_into_the_data_dir_is_refused() {
        let dir = project();
        std::os::unix::fs::symlink(
            dir.path().join(".alms").join("secrets.json"),
            dir.path().join("innocent.txt"),
        )
        .unwrap();
        let read = FsReadTool::sandboxed(dir.path().to_path_buf());
        assert!(
            read.execute(serde_json::json!({ "path": "innocent.txt" }))
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn fs_grep_and_fs_glob_walk_past_the_data_dir() {
        let dir = project();
        let root = dir.path().canonicalize().unwrap();
        let grep = FsGrepTool::sandboxed(root.clone());
        let found = grep
            .execute(serde_json::json!({ "pattern": "sk-or-SECRET", "path": "." }))
            .await
            .unwrap();
        assert_eq!(
            found["matches"].as_array().map(Vec::len),
            Some(0),
            "no file under .alms/ may be searched: {found}"
        );
        assert!(
            grep.execute(serde_json::json!({ "pattern": "sk", "path": ".alms" }))
                .await
                .is_err()
        );
        let found = grep
            .execute(serde_json::json!({ "pattern": "octopus", "path": "." }))
            .await
            .unwrap();
        assert_eq!(
            found["matches"].as_array().map(Vec::len),
            Some(1),
            "{found}"
        );

        let glob = FsGlobTool::sandboxed(root);
        let found = glob
            .execute(serde_json::json!({ "pattern": "**/*" }))
            .await
            .unwrap();
        let files: Vec<&str> = found["files"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|f| f.as_str())
            .collect();
        assert!(files.iter().any(|f| f.ends_with("notes.md")), "{files:?}");
        assert!(
            files.iter().any(|f| f.ends_with("memories.md")),
            "{files:?}"
        );
        for hidden in [
            "secrets.json",
            "alms.db",
            "settings.json",
            "alms.log",
            "shell_1.log",
        ] {
            assert!(
                !files.iter().any(|f| f.ends_with(hidden)),
                "{hidden} listed: {files:?}"
            );
        }
    }

    #[tokio::test]
    async fn fs_write_and_fs_edit_cannot_touch_the_data_dir() {
        let dir = project();
        let write = FsWriteTool::sandboxed(dir.path().to_path_buf());
        for path in [".alms/settings.json", ".alms/new-file"] {
            assert!(
                write
                    .execute(serde_json::json!({ "path": path, "content": "x" }))
                    .await
                    .is_err(),
                "{path}"
            );
        }
        let edit = FsEditTool::sandboxed(dir.path().to_path_buf());
        assert!(
            edit.execute(serde_json::json!({
                "path": ".alms/settings.json",
                "old_string": "{}",
                "new_string": "{\"x\":1}",
            }))
            .await
            .is_err()
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join(".alms/settings.json")).unwrap(),
            "{}"
        );
        assert!(
            write
                .execute(serde_json::json!({
                    "path": ".alms/agents/tester/scratch.md",
                    "content": "fine",
                }))
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn without_a_sandbox_root_the_secrets_are_still_refused() {
        let dir = project();
        let secrets = dir.path().join(".alms").join("secrets.json");
        let read = FsReadTool::new();
        assert!(
            read.execute(serde_json::json!({ "path": secrets.to_str().unwrap() }))
                .await
                .is_err()
        );
    }

    #[test]
    fn database_side_files_are_protected_too() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("elsewhere.db");
        protect_database(&db);
        let base = canonical(dir.path());
        for name in ["elsewhere.db", "elsewhere.db-wal", "elsewhere.db-shm"] {
            assert!(is_protected(&base.join(name), &[]), "{name}");
        }
        assert!(!is_protected(&base.join("elsewhere.txt"), &[]));
    }
}
