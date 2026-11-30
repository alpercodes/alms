// SPDX-License-Identifier: Apache-2.0

use crate::error::SandboxResult;
use crate::file_state_cache::{FileStateCache, content_hash};
use crate::{SandboxError, Tool};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt, BufReader};

use super::line_cap::{LineRead, read_line_capped};
use super::{
    check_sandbox_path_async, check_sandbox_path_with_extras_async, is_blocked_device_path,
    normalize_unsandboxed_path, reject_unc_path,
};

/// File extensions that are always treated as binary — we refuse to
/// read them through `fs_read`.  Kept short on purpose: these are the
/// file types where returning U+FFFD-littered "text" is strictly worse
/// than a clean error.  The content sniffer (below) handles everything
/// else.
const BINARY_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "pdf", "zip", "gz", "xz", "tar", "exe", "dll", "so",
    "dylib", "class", "jar", "o", "a", "wasm",
];

/// Number of bytes sampled from the start of a file for binary detection.
const BINARY_SNIFF_BYTES: usize = 4096;

/// Ratio (0.0–1.0) of non-printable bytes in the sniffed prefix above
/// which the file is classified as binary.
const BINARY_NON_PRINTABLE_RATIO: f64 = 0.30;

/// Maximum number of "did you mean?" suggestions appended to an
/// ENOENT error for a mistyped path.
const DID_YOU_MEAN_LIMIT: usize = 3;

/// Return `true` if `path`'s extension is in the static binary denylist.
/// Case-insensitive.  Returns `false` for extensionless paths.
///
/// Note: this check runs *before* [`looks_binary`] in `fs_read`, so when
/// the extension matches (e.g. `.png`, `.zip`) the file is rejected by
/// extension alone and the content sniff never fires.  Extensionless
/// binaries and renamed-as-text binaries still fall through to
/// [`looks_binary`].
fn has_binary_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let e_lower = e.to_ascii_lowercase();
            BINARY_EXTENSIONS.iter().any(|b| *b == e_lower)
        })
        .unwrap_or(false)
}

/// Inspect the first `BINARY_SNIFF_BYTES` of a byte slice and decide
/// whether it looks binary.  Heuristic: any NUL byte, or more than
/// `BINARY_NON_PRINTABLE_RATIO` non-printable (non-ASCII-printable,
/// non-whitespace, non-UTF-8-continuation) bytes.
fn looks_binary(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    if bytes.contains(&0) {
        return true;
    }
    let non_printable = bytes
        .iter()
        .filter(|&&b| {
            // Printable ASCII (0x20..=0x7E) and common whitespace are fine.
            // Bytes >= 0x80 are treated as printable here: legitimate UTF-8
            // text is mostly made of them, and the NUL check above already
            // catches most real binaries.
            let is_printable_ascii = (0x20..=0x7E).contains(&b);
            let is_whitespace = matches!(b, b'\t' | b'\n' | b'\r' | 0x0C); // \t \n \r \f
            let is_high = b >= 0x80;
            !(is_printable_ascii || is_whitespace || is_high)
        })
        .count();
    (non_printable as f64) / (bytes.len() as f64) > BINARY_NON_PRINTABLE_RATIO
}

/// Compute up to `DID_YOU_MEAN_LIMIT` fuzzy-closest sibling names for
/// `missing` inside `parent`.  Returns an empty list if `parent` can't
/// be read (we never surface the readdir error to the caller — this is
/// a best-effort UX sugar).
fn did_you_mean(parent: &Path, missing: &str) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(parent) else {
        return Vec::new();
    };
    // (distance, name) — smaller distance is better.
    let mut scored: Vec<(usize, String)> = entries
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .map(|n| (strsim::levenshtein(&n, missing), n))
        .collect();
    scored.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    scored
        .into_iter()
        .take(DID_YOU_MEAN_LIMIT)
        .map(|(_, n)| n)
        .collect()
}

/// Read a file from the filesystem.
#[derive(Debug, Clone, Default)]
pub struct FsReadTool {
    sandbox_root: Option<PathBuf>,
    file_state_cache: Option<Arc<FileStateCache>>,
    /// Additional read-only roots that extend the set of paths allowed by
    /// this tool (see #242 — parent agents reading subagent workspaces).
    /// Writes continue to be gated by the primary sandbox root only.
    extra_read_roots: Vec<PathBuf>,
}

impl FsReadTool {
    /// Create an unrestricted fs_read tool (no sandbox check).
    pub fn new() -> Self {
        Self::default()
    }

    /// Create a sandboxed fs_read tool. Paths must resolve within `root`.
    pub fn sandboxed(root: PathBuf) -> Self {
        Self {
            sandbox_root: Some(root),
            file_state_cache: None,
            extra_read_roots: Vec::new(),
        }
    }

    /// Attach a file state cache for read-before-write tracking.
    pub fn with_cache(mut self, cache: Arc<FileStateCache>) -> Self {
        self.file_state_cache = Some(cache);
        self
    }

    /// Attach additional read-only roots.  Absolute paths that resolve inside
    /// any of these roots will be allowed in addition to the primary sandbox
    /// root.  Relative paths still resolve against the primary root.
    ///
    /// Each root is resolved once, here ([`super::pin_read_roots`]), and
    /// never again.
    pub fn with_extra_read_roots(mut self, roots: Vec<PathBuf>) -> Self {
        self.extra_read_roots = super::pin_read_roots(roots);
        self
    }
}

#[async_trait::async_trait]
impl Tool for FsReadTool {
    fn name(&self) -> &str {
        "fs_read"
    }

    fn description(&self) -> &str {
        "Read a file with line numbers (cat -n format). Supports partial reads via offset/limit. \
         Returns content with 1-based line numbers, has_more_before/has_more_after indicators, \
         and total_lines when known (file read to EOF). Whole-file reads are capped at 256 KB; \
         pass offset and/or limit to read a slice of a larger file (slice is capped at 64 KB). \
         Individual lines longer than 256 KB are truncated with an inline marker; check \
         `line_truncated: true` in the response to detect this programmatically. \
         When the response would exceed the 64 KB output budget — whether from one \
         oversized line or accumulated smaller lines — `byte_budget_exceeded: true` is \
         set with `has_more_after: true`. If `lines_returned: 0`, paginate past the \
         offending line by setting `offset = current_offset + 1`; otherwise resume from \
         `offset = current_offset + lines_returned`."
    }

    fn is_builtin(&self) -> bool {
        true
    }

    fn parameters(&self) -> Value {
        serde_json::json!({
            "type": "object",
            "properties": {
                "path": {
                    "type": "string",
                    "description": "Path to the file to read."
                },
                "offset": {
                    "type": "integer",
                    "minimum": 0,
                    "description": "0-based line index to start reading from. Default: 0 (beginning of file)."
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "description": "Maximum number of lines to return. Default: 2000."
                }
            },
            "required": ["path"]
        })
    }

    async fn execute(&self, params: Value) -> SandboxResult<Value> {
        /// Maximum file size we will attempt to read (256 KiB).
        const MAX_READ_BYTES: u64 = 256 * 1024;
        /// Maximum accumulated bytes in the formatted output (64 KiB).
        ///
        /// Lowered from 512 KiB in #917 to match prevailing agent-tool caps and to
        /// reduce pre-truncation bloat now that the in-loop tool-output
        /// truncate (#851) caps at 32 KB / 2000 lines anyway. Bigger reads
        /// must use `offset` + `limit` to paginate explicitly.
        const MAX_OUTPUT_BYTES: usize = 64 * 1024;

        let path = params
            .get("path")
            .and_then(|v| v.as_str())
            .ok_or_else(|| SandboxError::InvalidParameters("'path' is required".to_string()))?;

        // Track whether the caller explicitly asked for a partial read.
        // When either `offset` or `limit` is set we skip the whole-file
        // size guard below — the response is gated on returned bytes via
        // `MAX_OUTPUT_BYTES` instead.  See #813.
        let offset_set = params.get("offset").is_some();
        let limit_set = params.get("limit").is_some();
        let partial_read_requested = offset_set || limit_set;

        let offset = match params.get("offset") {
            Some(v) => v.as_u64().ok_or_else(|| {
                SandboxError::InvalidParameters("'offset' must be a non-negative integer".into())
            })? as usize,
            None => 0,
        };

        let limit = match params.get("limit") {
            Some(v) => {
                let l = v.as_u64().ok_or_else(|| {
                    SandboxError::InvalidParameters("'limit' must be a positive integer".into())
                })? as usize;
                if l == 0 {
                    return Err(SandboxError::InvalidParameters(
                        "'limit' must be greater than 0".into(),
                    ));
                }
                l
            }
            None => 2000,
        };

        // Block UNC paths that could leak NTLM credentials via SMB.
        reject_unc_path(path)?;

        // Block device paths that would hang or produce infinite output.
        if is_blocked_device_path(Path::new(path)) {
            return Err(SandboxError::SandboxViolation(format!(
                "Cannot read device path '{}' — this is a system device, not a regular file",
                path
            )));
        }

        let resolved: PathBuf = if let Some(ref root) = self.sandbox_root {
            if self.extra_read_roots.is_empty() {
                check_sandbox_path_async(path, root).await?
            } else {
                check_sandbox_path_with_extras_async(path, root, &self.extra_read_roots).await?
            }
        } else {
            normalize_unsandboxed_path(path).await?
        };

        // Also check the resolved path (handles relative traversals).
        if is_blocked_device_path(&resolved) {
            return Err(SandboxError::SandboxViolation(format!(
                "Cannot read device path '{}' — this is a system device, not a regular file",
                path
            )));
        }

        // Retrieve metadata and verify the path is a regular file.
        let meta = match tokio::fs::metadata(&resolved).await {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // "Did you mean?" sugar: if the parent dir exists and we
                // can read it, suggest the closest sibling names.  The
                // parent is already known to live inside an allowed root
                // (the sandbox check above rejected anything else), so
                // we can readdir it without a second sandbox hop.
                let missing_name = resolved.file_name().and_then(|n| n.to_str()).unwrap_or("");
                let suggestions = match resolved.parent() {
                    Some(parent) if !missing_name.is_empty() => did_you_mean(parent, missing_name),
                    _ => Vec::new(),
                };
                let suffix = if suggestions.is_empty() {
                    String::new()
                } else {
                    format!(" — did you mean: {}?", suggestions.join(", "))
                };
                return Err(SandboxError::Io(format!(
                    "Failed to read '{}': {}{}",
                    path, e, suffix
                )));
            }
            Err(e) => {
                return Err(SandboxError::Io(format!(
                    "Failed to read '{}': {}",
                    path, e
                )));
            }
        };

        if !meta.is_file() {
            return Err(SandboxError::InvalidParameters(format!(
                "Path '{}' is not a regular file",
                path
            )));
        }

        // Reject files whose extension is in the static binary denylist
        // before we open them.  Cheap check — no syscalls.
        if has_binary_extension(&resolved) {
            return Err(SandboxError::InvalidParameters(format!(
                "File '{}' appears to be binary (extension in denylist); \
                 fs_read only handles text files",
                path
            )));
        }

        // File size guard — reject files larger than 256 KiB **only** when
        // the caller asked for the whole file (no `offset` / `limit`).  When
        // either parameter is set the caller has opted into a partial read,
        // and the response payload is gated on `MAX_OUTPUT_BYTES` further
        // down via the per-line accumulator.  See #813.
        if !partial_read_requested && meta.len() > MAX_READ_BYTES {
            return Err(SandboxError::InvalidParameters(format!(
                "File '{}' is {} bytes, which exceeds the maximum read size of {} bytes. \
                 Pass `offset` and/or `limit` to read a slice of the file — \
                 the {} byte cap applies to the returned slice, not the underlying file.",
                path,
                meta.len(),
                MAX_READ_BYTES,
                MAX_OUTPUT_BYTES
            )));
        }

        // Content sniff: read the first ~4 KB from the handle and reject
        // the file if it looks binary (NUL byte or >30% non-printable).
        // This is independent of the extension-based denylist above —
        // catches things like renamed or extensionless binaries.  The
        // same handle is then rewound and reused by the line reader so
        // we only open the file once.
        let mut file = tokio::fs::File::open(&resolved)
            .await
            .map_err(|e| SandboxError::Io(format!("Failed to read '{}': {}", path, e)))?;
        {
            let mut sniff_buf = vec![0u8; BINARY_SNIFF_BYTES];
            let n = file
                .read(&mut sniff_buf)
                .await
                .map_err(|e| SandboxError::Io(format!("Failed to read '{}': {}", path, e)))?;
            sniff_buf.truncate(n);
            if looks_binary(&sniff_buf) {
                return Err(SandboxError::InvalidParameters(format!(
                    "File '{}' appears to be binary; fs_read only handles text files",
                    path
                )));
            }
            file.seek(std::io::SeekFrom::Start(0))
                .await
                .map_err(|e| SandboxError::Io(format!("Failed to read '{}': {}", path, e)))?;
        }

        // Reuse the same handle for the line reader — one open() total.
        let mut reader = BufReader::new(file);

        let mut lines_read: usize = 0;
        let mut selected_lines: Vec<(usize, String)> = Vec::new();
        let end = offset.saturating_add(limit);
        let mut output_bytes: usize = 0;
        let mut byte_budget_exceeded = false;
        let mut read_past_end = false;
        let mut any_line_truncated = false;

        // Phase 1: skip lines before offset, collect lines in [offset, end), stop
        // collecting once we've passed the requested range.  Each line is read
        // via `read_line_capped` which bounds buffered allocation to
        // `MAX_LINE_BYTES` (#902) so a pathological single-line file can no
        // longer pull the whole file into one allocation.
        //
        // `any_line_truncated` is only set for lines that actually surface in
        // the returned content (#914) — over-cap lines that get skipped past
        // (offset-skip, line-at-`end` probe, peek-past-end) must NOT flip the
        // flag, otherwise callers see `line_truncated: true` with no inline
        // marker in the response.
        while let Some(LineRead {
            line, truncated, ..
        }) = read_line_capped(&mut reader)
            .await
            .map_err(|e| SandboxError::Io(format!("Failed to read '{}': {}", path, e)))?
        {
            let line_idx = lines_read; // 0-based index
            lines_read += 1;

            if line_idx >= offset && line_idx < end {
                // Byte budget: estimate formatted line size (6-digit number + tab + content + newline).
                let line_cost = 7 + line.len() + 1;
                if output_bytes.saturating_add(line_cost) > MAX_OUTPUT_BYTES {
                    byte_budget_exceeded = true;
                    break;
                }
                output_bytes += line_cost;
                if truncated {
                    any_line_truncated = true;
                }
                selected_lines.push((line_idx + 1, line)); // 1-based line number
            }

            // Once we've passed the requested range, stop storing lines.
            // The line at `end` was consumed but not collected, so we already
            // know there is at least one unreturned line after the range.
            // Its `truncated` bit is intentionally ignored — the line is not
            // returned, so flipping the flag would be a phantom signal (#914).
            if line_idx >= end {
                read_past_end = true;
                break;
            }
        }

        // If we broke out early (due to limit or byte budget), we may not know total_lines.
        // Efficiently count remaining lines without storing them.
        // Skip the peek when `read_past_end` is set — the loop already consumed a
        // line beyond the requested range, proving more content exists.
        let hit_eof = !byte_budget_exceeded && !read_past_end && {
            // If we naturally exhausted the range without reading past it
            // (i.e. file had exactly `offset + limit` lines), peek one more
            // line to see whether the file continues.  The peeked line's
            // `truncated` bit is intentionally ignored: the line is not
            // returned, so it must not influence `line_truncated` (#914).
            let peeked = read_line_capped(&mut reader)
                .await
                .map_err(|e| SandboxError::Io(format!("Failed to read '{}': {}", path, e)))?;
            if peeked.is_some() {
                lines_read += 1;
                // There are more lines — don't count them all, just note we didn't hit EOF.
                false
            } else {
                true
            }
        };

        // Handle empty file.
        if lines_read == 0 && selected_lines.is_empty() {
            // Populate file state cache for empty files too.
            if let Some(ref cache) = self.file_state_cache {
                let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                cache.record_read(resolved, content_hash(b""), mtime, false);
            }
            return Ok(serde_json::json!({
                "content": "",
                "lines_returned": 0,
                "has_more_before": false,
                "has_more_after": false,
                "note": "File exists but is empty."
            }));
        }

        // Format output in cat -n style: right-justified 6-char line number + tab.
        let content = selected_lines
            .iter()
            .map(|(num, line)| format!("{num:>6}\t{line}"))
            .collect::<Vec<_>>()
            .join("\n");

        let lines_returned = selected_lines.len();
        let has_more_before = offset > 0;
        let has_more_after = !hit_eof || byte_budget_exceeded;

        let mut result = serde_json::json!({
            "content": content,
            "lines_returned": lines_returned,
            "has_more_before": has_more_before,
            "has_more_after": has_more_after,
        });

        // Only include total_lines when we actually read to EOF (no extra pass needed).
        if hit_eof && !byte_budget_exceeded {
            result["total_lines"] = serde_json::json!(lines_read);
        }

        if has_more_before || has_more_after {
            result["offset"] = serde_json::json!(offset);
            result["limit"] = serde_json::json!(limit);
        }

        // Surface per-line truncation (#902).  At least one line in the file
        // exceeded `MAX_LINE_BYTES` and was truncated with an inline marker.
        // Independent of `byte_budget_exceeded` — both can be set on the same
        // call.  The marker is already inlined in `content`; this flag lets
        // callers programmatically detect truncation without scanning text.
        if any_line_truncated {
            result["line_truncated"] = serde_json::json!(true);
        }

        if byte_budget_exceeded {
            result["byte_budget_exceeded"] = serde_json::json!(true);
            result["note"] = serde_json::json!(format!(
                "Output truncated at {} bytes (max {}). Use smaller limit or narrower offset.",
                output_bytes, MAX_OUTPUT_BYTES
            ));
        }

        // Populate the file state cache so subsequent fs_write/fs_edit calls
        // can verify the file was read first.  Skip cache population when the
        // underlying file is larger than `MAX_READ_BYTES` — slurping a multi-MB
        // file just to hash it would defeat the whole point of partial reads
        // (#813).  Partial reads of huge files therefore fall through to the
        // standard fs_write/fs_edit "read first" enforcement, which is the
        // correct behaviour: the agent has not actually seen the full file.
        if let Some(ref cache) = self.file_state_cache
            && meta.len() <= MAX_READ_BYTES
        {
            // Re-read raw bytes for hashing. The file is verified to be
            // <= 256KB so this is cheap.
            if let Ok(raw_bytes) = tokio::fs::read(&resolved).await {
                let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                let is_partial = offset > 0 || has_more_after;
                cache.record_read(resolved, content_hash(&raw_bytes), mtime, is_partial);
            }
        }

        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::builtin::FsWriteTool;

    #[tokio::test]
    async fn test_fs_read_sandbox_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let tool = FsReadTool::sandboxed(root);
        let result = tool
            .execute(serde_json::json!({"path": "../../../etc/passwd"}))
            .await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("outside sandbox"));
    }

    #[tokio::test]
    async fn test_fs_read_missing_path() {
        let result = FsReadTool::new().execute(serde_json::json!({})).await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn test_fs_read_nonexistent_file() {
        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": "nonexistent_file_xyz.txt"}))
            .await;
        assert!(result.is_err());
    }

    #[tokio::test]
    async fn test_fs_read_small_file_with_line_numbers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("small.txt");
        std::fs::write(&path, "alpha\nbeta\ngamma\n").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();

        let content = result["content"].as_str().unwrap();
        assert!(content.contains("     1\talpha"));
        assert!(content.contains("     2\tbeta"));
        assert!(content.contains("     3\tgamma"));
        assert_eq!(result["total_lines"], 3);
        assert_eq!(result["lines_returned"], 3);
        assert_eq!(result["has_more_before"], false);
        assert_eq!(result["has_more_after"], false);
        assert!(result.get("offset").is_none());
        assert!(result.get("limit").is_none());
    }

    #[tokio::test]
    async fn test_fs_read_large_file_default_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("large.txt");
        let content: String = (1..=2500).map(|i| format!("line {i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();

        assert!(result.get("total_lines").is_none());
        assert_eq!(result["lines_returned"], 2000);
        assert_eq!(result["has_more_before"], false);
        assert_eq!(result["has_more_after"], true);
        assert_eq!(result["offset"], 0);
        assert_eq!(result["limit"], 2000);
        let text = result["content"].as_str().unwrap();
        assert!(text.starts_with("     1\tline 1\n"));
    }

    #[tokio::test]
    async fn test_fs_read_offset_and_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("numbered.txt");
        let content: String = (1..=100).map(|i| format!("line-{i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 50,
                "limit": 10
            }))
            .await
            .unwrap();

        let text = result["content"].as_str().unwrap();
        assert!(text.contains("    51\tline-51"));
        assert!(text.contains("    60\tline-60"));
        assert!(!text.contains("    50\t"));
        assert!(!text.contains("    61\t"));
        assert_eq!(result["lines_returned"], 10);
        assert_eq!(result["has_more_before"], true);
        assert_eq!(result["has_more_after"], true);
    }

    #[tokio::test]
    async fn test_fs_read_offset_beyond_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("short.txt");
        std::fs::write(&path, "one\ntwo\nthree\n").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 9999
            }))
            .await
            .unwrap();

        assert_eq!(result["content"], "");
        assert_eq!(result["total_lines"], 3);
        assert_eq!(result["lines_returned"], 0);
        assert_eq!(result["has_more_before"], true);
        assert_eq!(result["has_more_after"], false);
    }

    #[tokio::test]
    async fn test_fs_read_empty_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("empty.txt");
        std::fs::write(&path, "").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();

        assert_eq!(result["content"], "");
        assert_eq!(result["lines_returned"], 0);
        assert_eq!(result["has_more_before"], false);
        assert_eq!(result["has_more_after"], false);
        assert_eq!(result["note"], "File exists but is empty.");
    }

    #[tokio::test]
    async fn test_fs_read_only_limit() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("limited.txt");
        let content: String = (1..=50).map(|i| format!("row-{i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "limit": 5
            }))
            .await
            .unwrap();

        assert_eq!(result["lines_returned"], 5);
        assert_eq!(result["has_more_before"], false);
        assert_eq!(result["has_more_after"], true);
        let text = result["content"].as_str().unwrap();
        assert!(text.contains("     1\trow-1"));
        assert!(text.contains("     5\trow-5"));
        assert!(!text.contains("     6\t"));
    }

    #[tokio::test]
    async fn test_fs_read_only_offset() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("offset_only.txt");
        let content: String = (1..=10).map(|i| format!("item-{i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 5
            }))
            .await
            .unwrap();

        let text = result["content"].as_str().unwrap();
        assert!(text.contains("     6\titem-6"));
        assert!(text.contains("    10\titem-10"));
        assert!(!text.contains("     5\titem-5"));
        assert_eq!(result["lines_returned"], 5);
        assert_eq!(result["has_more_before"], true);
        assert_eq!(result["total_lines"], 10);
        assert_eq!(result["has_more_after"], false);
    }

    #[tokio::test]
    async fn test_fs_read_line_number_format() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fmt.txt");
        std::fs::write(&path, "a\nb\nc").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();

        let content = result["content"].as_str().unwrap();
        let lines: Vec<&str> = content.split('\n').collect();
        assert_eq!(lines[0], "     1\ta");
        assert_eq!(lines[1], "     2\tb");
        assert_eq!(lines[2], "     3\tc");
    }

    #[tokio::test]
    async fn test_fs_read_invalid_limit_zero() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.txt");
        std::fs::write(&path, "content").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "limit": 0
            }))
            .await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("greater than 0"));
    }

    #[tokio::test]
    async fn test_fs_read_invalid_offset_returns_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.txt");
        std::fs::write(&path, "content").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": "abc"
            }))
            .await;
        assert!(result.is_err());
        assert!(
            result
                .unwrap_err()
                .to_string()
                .contains("non-negative integer")
        );
    }

    #[tokio::test]
    async fn test_fs_read_invalid_limit_returns_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.txt");
        std::fs::write(&path, "content").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "limit": "abc"
            }))
            .await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("positive integer"));
    }

    #[tokio::test]
    async fn test_fs_read_file_too_large() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge.txt");
        let content = "x".repeat(256 * 1024 + 1);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains("exceeds the maximum read size"),
            "got: {err_msg}"
        );
        assert!(
            err_msg.contains("offset") && err_msg.contains("limit"),
            "error should suggest offset/limit, got: {err_msg}"
        );
        // The error must name the byte threshold so agents have concrete
        // numbers, not just hand-waving — see #813 acceptance criteria.
        assert!(
            err_msg.contains(&(256 * 1024).to_string()),
            "error should mention the 256 KiB byte threshold, got: {err_msg}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_byte_budget_truncation() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("many_lines.txt");
        let content: String = (0..60_000).map(|_| "x\n").collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "limit": 60000
            }))
            .await
            .unwrap();

        let lines_returned = result["lines_returned"].as_u64().unwrap();
        assert!(
            lines_returned < 60_000,
            "expected fewer than 60000 lines due to byte budget, got {lines_returned}"
        );
        assert_eq!(result["has_more_after"], true);
        assert_eq!(result["byte_budget_exceeded"], true);
        assert!(result["note"].as_str().unwrap().contains("truncated"));
    }

    #[tokio::test]
    async fn test_fs_read_total_lines_present_when_eof() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("complete.txt");
        std::fs::write(&path, "a\nb\nc\nd\ne\n").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();

        assert_eq!(result["total_lines"], 5);
        assert_eq!(result["lines_returned"], 5);
    }

    #[tokio::test]
    async fn test_fs_read_total_lines_absent_when_stopped_early() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("partial.txt");
        let content: String = (1..=100).map(|i| format!("line-{i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "limit": 10
            }))
            .await
            .unwrap();

        assert!(
            result.get("total_lines").is_none(),
            "total_lines should not be present when stopped early"
        );
        assert_eq!(result["lines_returned"], 10);
    }

    #[tokio::test]
    async fn test_fs_read_has_more_both_directions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("middle.txt");
        let content: String = (1..=20).map(|i| format!("line-{i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 5,
                "limit": 5
            }))
            .await
            .unwrap();

        assert_eq!(result["has_more_before"], true);
        assert_eq!(result["has_more_after"], true);
        assert_eq!(result["lines_returned"], 5);
        let text = result["content"].as_str().unwrap();
        assert!(text.contains("     6\tline-6"));
        assert!(text.contains("    10\tline-10"));
    }

    #[tokio::test]
    async fn test_fs_read_rejects_unc_path() {
        let tool = FsReadTool::new();
        let result = tool
            .execute(serde_json::json!({"path": "\\\\server\\share\\file.txt"}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        assert!(err.contains("UNC paths"), "error should mention UNC: {err}");
        assert!(err.contains("SMB"), "error should mention SMB: {err}");

        let result = tool
            .execute(serde_json::json!({"path": "//server/share/file.txt"}))
            .await;
        assert!(result.is_err());
        assert!(result.unwrap_err().to_string().contains("UNC paths"));
    }

    #[tokio::test]
    async fn test_fs_read_blocked_device_path() {
        let device = if cfg!(unix) { "/dev/zero" } else { "NUL" };
        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": device}))
            .await;
        assert!(result.is_err());
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains("Cannot read device path"),
            "expected device path error, got: {err_msg}"
        );
        assert!(
            err_msg.contains("system device"),
            "expected 'system device' in error, got: {err_msg}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_directory_returns_error() {
        let dir = tempfile::tempdir().unwrap();
        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": dir.path().to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains("not a regular file"),
            "expected 'not a regular file', got: {err_msg}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_size_error_includes_actual_size() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.txt");
        let size = 256 * 1024 + 100;
        let content = "x".repeat(size);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains(&size.to_string()),
            "error should contain actual file size {size}, got: {err_msg}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_under_limit_reads_normally() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("small.txt");
        std::fs::write(&path, "hello\nworld\n").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();
        assert_eq!(result["lines_returned"], 2);
        let text = result["content"].as_str().unwrap();
        assert!(text.contains("hello"));
        assert!(text.contains("world"));
    }

    /// Regression guard for #744: the hardcoded denied-filename list
    /// (a one-entry `["secrets.json"]`) was removed from `fs_read`.
    /// Reading a file whose basename is `secrets.json` must no longer
    /// be rejected for that reason alone — file access is now governed
    /// only by the sandbox root, which `fs_read` checks in the daemon
    /// (Landlock applies only to `shell` children, not to `fs_*`).
    #[tokio::test]
    async fn test_fs_read_no_hardcoded_secrets_json_deny() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = dir.path().join("secrets.json");
        std::fs::write(&secrets, r#"{"key": "sk-1234"}"#).unwrap();

        // Covers the three access patterns exercised by the removed
        // tests: absolute path, relative path, dot-slash, and a
        // relative parent-traversal that still resolves inside root.
        let tool_abs = FsReadTool::new();
        let result = tool_abs
            .execute(serde_json::json!({"path": secrets.to_str().unwrap()}))
            .await;
        assert!(result.is_ok(), "abs path: got {:?}", result.err());

        let tool_rel = FsReadTool::sandboxed(dir.path().to_path_buf());
        for rel in ["./secrets.json", "data/../secrets.json"] {
            let result = tool_rel.execute(serde_json::json!({"path": rel})).await;
            assert!(
                result.is_ok(),
                "relative path '{rel}' should no longer be blocked by the hardcoded deny list: {:?}",
                result.err()
            );
        }
    }

    #[tokio::test]
    async fn test_fs_read_has_more_after_exactly_one_past_end() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("exact.txt");
        let path_str = path.to_str().unwrap();

        let content: String = (1..=6).map(|i| format!("line-{i}\n")).collect();
        FsWriteTool::new()
            .execute(serde_json::json!({"path": path_str, "content": content}))
            .await
            .unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path_str, "offset": 0, "limit": 5}))
            .await
            .unwrap();

        assert_eq!(result["lines_returned"], 5);
        assert_eq!(result["has_more_before"], false);
        assert_eq!(
            result["has_more_after"], true,
            "file has 6 lines but only 5 returned — has_more_after must be true"
        );
        let text = result["content"].as_str().unwrap();
        assert!(text.contains("     1\tline-1"));
        assert!(text.contains("     5\tline-5"));
        assert!(
            !text.contains("line-6"),
            "line-6 should not appear in output"
        );
        assert!(
            result.get("total_lines").is_none(),
            "total_lines should be absent when not at EOF"
        );
    }

    // ── extra_read_roots (sibling workspace access, #242) ─────────────────

    #[tokio::test]
    async fn test_fs_read_extra_root_allows_sibling_workspace() {
        // Simulate layout: {workspace_dir}/parent/   and {workspace_dir}/child/
        // Parent agent's fs_read is sandboxed to parent/ but granted extra read
        // on {workspace_dir}, which lets it read child/memories.md.
        let dir = tempfile::tempdir().unwrap();
        let workspace_dir = std::fs::canonicalize(dir.path()).unwrap();
        let parent_ws = workspace_dir.join("parent");
        let child_ws = workspace_dir.join("child");
        std::fs::create_dir_all(&parent_ws).unwrap();
        std::fs::create_dir_all(&child_ws).unwrap();
        let memories = child_ws.join("memories.md");
        std::fs::write(&memories, "alpha\nbeta\n").unwrap();

        let tool =
            FsReadTool::sandboxed(parent_ws).with_extra_read_roots(vec![workspace_dir.clone()]);
        let result = tool
            .execute(serde_json::json!({"path": memories.to_str().unwrap()}))
            .await
            .unwrap();
        let content = result["content"].as_str().unwrap();
        assert!(content.contains("alpha"));
        assert!(content.contains("beta"));
    }

    #[tokio::test]
    async fn test_fs_read_extra_root_does_not_widen_to_project() {
        // Extra read roots must not allow arbitrary absolute paths outside
        // both the primary sandbox root AND the extras.
        let dir = tempfile::tempdir().unwrap();
        let workspace_dir = std::fs::canonicalize(dir.path()).unwrap();
        let parent_ws = workspace_dir.join("parent");
        std::fs::create_dir_all(&parent_ws).unwrap();

        // Create an "outside" file in a completely different tempdir.
        let outside_dir = tempfile::tempdir().unwrap();
        let outside_file = outside_dir.path().join("leak.txt");
        std::fs::write(&outside_file, "secret").unwrap();

        let tool =
            FsReadTool::sandboxed(parent_ws).with_extra_read_roots(vec![workspace_dir.clone()]);
        let result = tool
            .execute(serde_json::json!({"path": outside_file.to_str().unwrap()}))
            .await;
        assert!(result.is_err(), "outside path must still be rejected");
    }

    /// Regression guard for #744: after the hardcoded denied-filename
    /// list was removed, a file named `secrets.json` in a sibling
    /// workspace reachable via an extra read root must now be readable
    /// (nothing distinguishes its basename from any other file).
    #[tokio::test]
    async fn test_fs_read_extra_root_allows_any_basename() {
        let dir = tempfile::tempdir().unwrap();
        let workspace_dir = std::fs::canonicalize(dir.path()).unwrap();
        let parent_ws = workspace_dir.join("parent");
        let child_ws = workspace_dir.join("child");
        std::fs::create_dir_all(&parent_ws).unwrap();
        std::fs::create_dir_all(&child_ws).unwrap();
        let target = child_ws.join("secrets.json");
        std::fs::write(&target, r#"{"k": "v"}"#).unwrap();

        let tool =
            FsReadTool::sandboxed(parent_ws).with_extra_read_roots(vec![workspace_dir.clone()]);
        let result = tool
            .execute(serde_json::json!({"path": target.to_str().unwrap()}))
            .await;
        assert!(
            result.is_ok(),
            "with deny list removed, read through extra root should succeed: {:?}",
            result.err()
        );
    }

    // ── Binary-file sniff (#754 item 1) ───────────────────────────────────

    #[tokio::test]
    async fn test_fs_read_binary_extension_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("icon.png");
        // Legitimate-looking PNG magic bytes — a naive content sniff might
        // still pass, so this test pins the extension-level denylist.
        std::fs::write(&path, b"\x89PNG\r\n\x1a\nfake-png-body").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        assert!(
            err.contains("binary"),
            "error should mention binary, got: {err}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_binary_content_sniff_rejected() {
        // Extensionless file whose content is binary — extension denylist
        // can't catch this, the content sniffer must.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("payload");
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"header");
        bytes.push(0u8); // a NUL byte trips the sniffer immediately
        bytes.extend_from_slice(b"body");
        std::fs::write(&path, &bytes).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        assert!(
            err.contains("binary"),
            "error should mention binary, got: {err}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_utf8_text_not_flagged_as_binary() {
        // Unicode text (non-ASCII bytes >= 0x80) must NOT be rejected.
        // Regression guard against the sniffer being too aggressive.
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("utf8.txt");
        std::fs::write(&path, "café — résumé — naïve\nこんにちは\n").unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await
            .unwrap();
        let content = result["content"].as_str().unwrap();
        assert!(content.contains("café"));
        assert!(content.contains("こんにちは"));
    }

    // ── "Did you mean?" on ENOENT (#754 item 3) ────────────────────────────

    #[tokio::test]
    async fn test_fs_read_did_you_mean_suggests_close_match() {
        // Typo'd extension — classic agent mistake.
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("foo.ts"), "export const x = 1;\n").unwrap();
        std::fs::write(dir.path().join("bar.ts"), "export const y = 2;\n").unwrap();

        let missing = dir.path().join("foo.tsx");
        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": missing.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        assert!(
            err.contains("did you mean"),
            "error should include suggestion block, got: {err}"
        );
        assert!(
            err.contains("foo.ts"),
            "closest sibling `foo.ts` should be in suggestions, got: {err}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_did_you_mean_caps_at_three() {
        // Parent dir has many files — suggestion list must be trimmed to 3.
        let dir = tempfile::tempdir().unwrap();
        for name in &["alpha", "alphb", "alphc", "alphd", "alphe", "zzz"] {
            std::fs::write(dir.path().join(name), "x").unwrap();
        }
        let missing = dir.path().join("alphz");

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": missing.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        // Count how many of the expected close names appear.
        let hits = ["alpha", "alphb", "alphc", "alphd", "alphe"]
            .iter()
            .filter(|n| err.contains(*n))
            .count();
        assert_eq!(
            hits, 3,
            "expected exactly 3 suggestions from the close set, got {hits} in: {err}"
        );
        assert!(
            !err.contains("zzz"),
            "far-away name should not be suggested: {err}"
        );
    }

    #[tokio::test]
    async fn test_fs_read_did_you_mean_silent_when_parent_missing() {
        // Parent dir doesn't exist — suggestion block must be omitted,
        // not crash.  The underlying ENOENT must still propagate.
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("absent_dir").join("deep").join("gone.txt");

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": missing.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        assert!(
            !err.contains("did you mean"),
            "should not suggest when parent can't be read: {err}"
        );
    }

    // ── Partial reads on large files (#813) ──────────────────────────────

    /// A file larger than the 256 KiB whole-file cap must be readable
    /// when the caller passes `offset` and `limit`.  This is the core
    /// regression test for #813: the size guard previously fired before
    /// the offset/limit application logic, leaving the advertised
    /// partial-read affordance dead-on-arrival.
    #[tokio::test]
    async fn test_fs_read_offset_limit_succeeds_on_large_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge.txt");
        // 1 MiB worth of short lines — well over the 256 KiB whole-file cap.
        let content: String = (1..=200_000).map(|i| format!("line-{i}\n")).collect();
        assert!(content.len() > 256 * 1024);
        std::fs::write(&path, &content).unwrap();

        // Slice request well under the response budget — should succeed.
        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 1000,
                "limit": 5
            }))
            .await
            .unwrap();

        assert_eq!(result["lines_returned"], 5);
        assert_eq!(result["has_more_before"], true);
        assert_eq!(result["has_more_after"], true);
        let text = result["content"].as_str().unwrap();
        assert!(text.contains("  1001\tline-1001"));
        assert!(text.contains("  1005\tline-1005"));
        assert!(!text.contains("line-1000\n"));
        assert!(!text.contains("line-1006"));
    }

    /// Only `offset` set (no `limit`) on a file larger than the whole-file
    /// cap must also succeed — the rejection should not fire whenever any
    /// partial-read parameter is present.
    #[tokio::test]
    async fn test_fs_read_offset_only_succeeds_on_large_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge_offset_only.txt");
        let content: String = (1..=200_000).map(|i| format!("l{i}\n")).collect();
        assert!(content.len() > 256 * 1024);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 100
            }))
            .await
            .unwrap();

        // Default limit is 2000, so we get 2000 lines starting at index 100.
        assert_eq!(result["lines_returned"], 2000);
        assert_eq!(result["has_more_before"], true);
        // The file has way more than offset+limit lines.
        assert_eq!(result["has_more_after"], true);
    }

    /// Only `limit` set (no `offset`) on a file larger than the whole-file
    /// cap must also succeed.
    #[tokio::test]
    async fn test_fs_read_limit_only_succeeds_on_large_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge_limit_only.txt");
        let content: String = (1..=200_000).map(|i| format!("l{i}\n")).collect();
        assert!(content.len() > 256 * 1024);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "limit": 50
            }))
            .await
            .unwrap();

        assert_eq!(result["lines_returned"], 50);
        assert_eq!(result["has_more_before"], false);
        assert_eq!(result["has_more_after"], true);
    }

    /// A slice request on a 1 MiB file with a `limit` so large that the
    /// returned slice itself would exceed the response byte budget must
    /// trip `byte_budget_exceeded` — the per-line accumulator gates the
    /// payload even though the whole-file size guard was skipped.
    #[tokio::test]
    async fn test_fs_read_slice_exceeding_budget_truncated() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge_slice.txt");
        // ~1 MiB of short two-byte lines.
        let content: String = (0..524_288).map(|_| "x\n").collect();
        assert!(content.len() > 256 * 1024);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 0,
                "limit": 500_000
            }))
            .await
            .unwrap();

        // The slice asks for far more bytes than `MAX_OUTPUT_BYTES`, so
        // the accumulator must trigger `byte_budget_exceeded` and stop
        // collecting before the requested limit is reached.
        assert_eq!(result["byte_budget_exceeded"], true);
        let lines_returned = result["lines_returned"].as_u64().unwrap();
        assert!(
            lines_returned < 500_000,
            "byte budget should truncate well before the requested limit, got {lines_returned}"
        );
        assert_eq!(result["has_more_after"], true);
        assert!(result["note"].as_str().unwrap().contains("truncated"));
    }

    /// Whole-file reads of files over 256 KiB must still be rejected when
    /// neither `offset` nor `limit` is passed — the new partial-read
    /// affordance must not weaken the unaccompanied whole-file guard.
    #[tokio::test]
    async fn test_fs_read_no_params_still_rejects_large_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge_full.txt");
        let content = "x".repeat(256 * 1024 + 1);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": path.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        assert!(err.contains("exceeds the maximum read size"));
        assert!(err.contains("offset"));
        assert!(err.contains("limit"));
    }

    #[tokio::test]
    async fn test_fs_read_did_you_mean_distance_ranking() {
        // Four candidates with strictly distinct Levenshtein distances from
        // the missing target.  The cap-of-3 means the furthest candidate
        // must be dropped, and the three that survive must appear in
        // distance order (smallest first).  Specifically exercises the
        // ranking logic rather than the cap — `caps_at_three` already
        // covers close-vs-far cutoff.
        let dir = tempfile::tempdir().unwrap();
        // Levenshtein distances from "foobar" (6 chars):
        //   "foobaz"   = 1 (substitute r→z)
        //   "foobxy"   = 2 (substitute a→x, r→y)
        //   "fxxxxx"   = 5 (substitute o,o,b,a,r → x)
        //   "zzzzzzzz" = 8 (all substitutions + 2 inserts)
        for name in &["foobaz", "foobxy", "fxxxxx", "zzzzzzzz"] {
            std::fs::write(dir.path().join(name), "x").unwrap();
        }
        let missing = dir.path().join("foobar");

        let result = FsReadTool::new()
            .execute(serde_json::json!({"path": missing.to_str().unwrap()}))
            .await;
        assert!(result.is_err());
        let err = result.unwrap_err().to_string();
        // With cap=3 and these distinct distances, the three closest must
        // appear in this exact order, and the furthest (zzzzzzzz, dist 8)
        // must be dropped.
        assert!(
            err.contains("did you mean: foobaz, foobxy, fxxxxx?"),
            "expected suggestions in distance order [foobaz, foobxy, fxxxxx], got: {err}"
        );
        assert!(
            !err.contains("zzzzzzzz"),
            "furthest candidate should be dropped by cap: {err}"
        );
    }

    // ── Per-line byte cap (#902) ──────────────────────────────────────────

    /// Regression guard for #902: a 1 MiB single-line file (no newlines)
    /// must NOT pull the whole file into a single allocation.  Pre-#902 the
    /// underlying `BufReader::next_line()` had no per-line cap, so this
    /// same call would allocate ~1 MiB.  Post-#902 the line allocation is
    /// bounded by `MAX_LINE_BYTES` (256 KiB) — the surplus bytes are
    /// drained without growing the buffer.
    ///
    /// After #917 lowered `MAX_OUTPUT_BYTES` to 64 KiB, the truncated line
    /// (256 KiB + marker) no longer fits in the response budget, so the
    /// per-line accumulator now trips `byte_budget_exceeded` and the
    /// over-cap line is rejected from the response — but the daemon still
    /// does not OOM, which is the point of this regression guard.
    #[tokio::test]
    async fn test_fs_read_per_line_cap_huge_single_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("megaline.txt");
        // 1 MiB of `x`s with no newlines — exceeds MAX_LINE_BYTES (256 KiB)
        // by ~4x.  Picked over multi-GB to keep the test fast and CI-safe;
        // the cap behaviour is identical at any size > MAX_LINE_BYTES.
        let content = "x".repeat(1024 * 1024);
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 0,
                "limit": 10,
            }))
            .await
            .unwrap();

        // Post-#917 the truncated line (256 KiB) exceeds the 64 KiB output
        // budget, so the byte-budget gate fires before the line is added
        // to the response.  The line is dropped from `selected_lines`, so
        // `lines_returned` is 0 and `line_truncated` stays absent.
        assert_eq!(
            result["lines_returned"], 0,
            "over-budget truncated line must be rejected from response"
        );
        assert_eq!(
            result["byte_budget_exceeded"], true,
            "byte-budget guard must fire when the per-line-truncated line exceeds the output cap"
        );
        // Sanity check on the recovery hint — no megaline content leaked.
        let text = result["content"].as_str().unwrap();
        assert!(
            text.len() < 1024,
            "content should be empty/short — over-budget line must not leak, got {} bytes",
            text.len()
        );
    }

    /// Multi-line files with all lines under the cap must read normally.
    /// `line_truncated` is absent and no inline markers are inserted.
    /// Regression guard against the per-line cap accidentally firing on
    /// reasonable inputs.
    #[tokio::test]
    async fn test_fs_read_per_line_cap_normal_multiline_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("normal.txt");
        // 500 lines, ~20 bytes each — well under MAX_LINE_BYTES.
        let content: String = (1..=500).map(|i| format!("line number {i}\n")).collect();
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 0,
                "limit": 100,
            }))
            .await
            .unwrap();

        assert_eq!(result["lines_returned"], 100);
        assert!(
            result.get("line_truncated").is_none(),
            "line_truncated must be absent when no line was truncated"
        );
        let text = result["content"].as_str().unwrap();
        assert!(
            !text.contains("[line truncated"),
            "no truncation marker should appear in normal multi-line reads, got: {}",
            text.chars().take(200).collect::<String>()
        );
        // Spot-check first and last lines of the slice.
        assert!(text.contains("     1\tline number 1"));
        assert!(text.contains("   100\tline number 100"));
        assert!(!text.contains("line number 101"));
    }

    /// A file containing one over-cap line followed by normal short lines.
    /// The first line gets allocation-capped to MAX_LINE_BYTES (256 KiB)
    /// inside `read_line_capped` — its drain-to-newline phase positions the
    /// reader at the start of line 2 — but post-#917 the 256 KiB truncated
    /// line exceeds the 64 KiB output budget and trips
    /// `byte_budget_exceeded` before being added to the response, so the
    /// follow-on short lines are not collected either.  The agent is
    /// expected to paginate past the offending line via `offset=1`.
    ///
    /// This test still guards the drain-to-newline path indirectly: if the
    /// drain were broken, `read_line_capped` would either OOM the test
    /// process or fail to terminate, neither of which happens here.
    #[tokio::test]
    async fn test_fs_read_per_line_cap_truncates_then_continues() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("mixed.txt");
        // First line: 600 KiB of `x` (well over the 256 KiB cap).
        // Subsequent lines: short, normal text.
        let mut content = "x".repeat(600 * 1024);
        content.push('\n');
        content.push_str("short_line_2\n");
        content.push_str("short_line_3\n");
        std::fs::write(&path, &content).unwrap();

        // Phase 1: offset=0 — over-cap first line trips the byte budget.
        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 0,
                "limit": 10,
            }))
            .await
            .unwrap();

        assert_eq!(
            result["lines_returned"], 0,
            "over-budget truncated first line must be rejected from response"
        );
        assert_eq!(
            result["byte_budget_exceeded"], true,
            "byte-budget guard must fire when the truncated line exceeds the output cap"
        );
        assert_eq!(result["has_more_after"], true);

        // Phase 2: offset=1 — drain-to-newline must have correctly
        // positioned the reader, so subsequent reads pick up from line 2.
        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 1,
                "limit": 10,
            }))
            .await
            .unwrap();

        let text = result["content"].as_str().unwrap();
        assert!(
            text.contains("short_line_2"),
            "second line should be readable when paginating past the over-cap line, got: {}",
            text.chars().take(200).collect::<String>()
        );
        assert!(
            text.contains("short_line_3"),
            "third line should be readable when paginating past the over-cap line"
        );
        assert_eq!(result["lines_returned"], 2);
    }

    /// Regression guard for #914: when an over-cap line lives past the
    /// requested range, the EOF-probe step (`read_line_capped` called once
    /// after the loop body to determine whether the file continues) must NOT
    /// flip `line_truncated` for that line.  The flag describes truncation
    /// in *returned* content; an over-cap line that never shows up in the
    /// response would otherwise be a phantom signal.
    #[tokio::test]
    async fn test_fs_read_peeked_past_line_does_not_set_truncated_flag() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("peek_past.txt");
        // First 3 lines are short and normal; the 4th line is over-cap (1
        // MiB single line) and lives past the requested range.  `offset=0,
        // limit=3` collects exactly the first three lines, then the EOF
        // probe reads line 4 to check whether the file ends.  Pre-#914,
        // that probe flipped `any_line_truncated`, so the response carried
        // `line_truncated: true` even though no inline marker is visible.
        let mut content = String::from("line1\nline2\nline3\n");
        content.push_str(&"x".repeat(1024 * 1024));
        content.push('\n');
        std::fs::write(&path, &content).unwrap();

        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 0,
                "limit": 3,
            }))
            .await
            .unwrap();

        let text = result["content"].as_str().unwrap();
        // Returned content has no truncation marker — the over-cap line is
        // beyond `limit` and was never collected.
        assert!(
            !text.contains("[line truncated"),
            "no truncation marker should appear in returned content, got: {}",
            text.chars().take(200).collect::<String>()
        );
        // And the flag must agree.  Pre-#914 this was `Some(true)`.
        assert!(
            result.get("line_truncated").is_none(),
            "line_truncated must not be set when no returned line was truncated, got: {:?}",
            result.get("line_truncated")
        );
        assert_eq!(result["lines_returned"], 3);
        assert_eq!(result["has_more_after"], true);
    }

    /// Companion to the above for the `read_past_end` path — when `limit`
    /// is one short of the over-cap line, the loop reads-but-discards the
    /// line at index `end` to detect that the file continues.  That
    /// discarded line must not flip `line_truncated` either.
    #[tokio::test]
    async fn test_fs_read_read_past_end_line_does_not_set_truncated_flag() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("past_end.txt");
        // Same shape as the previous test, but request only 2 lines.  The
        // loop will read line 3 (short) and stop at index `end == 2`,
        // however since `end = offset + limit = 2`, the line at index 2
        // (line3 — short) is the one consumed-but-not-collected.  To hit
        // the read_past_end path against an over-cap line, place the
        // over-cap line at index `end`.
        let mut content = String::from("alpha\nbeta\n");
        content.push_str(&"y".repeat(1024 * 1024));
        content.push('\n');
        content.push_str("delta\n");
        std::fs::write(&path, &content).unwrap();

        // limit=2 collects alpha + beta, then the loop reads the over-cap
        // line at index 2 (>= end), sets `read_past_end`, and breaks.
        let result = FsReadTool::new()
            .execute(serde_json::json!({
                "path": path.to_str().unwrap(),
                "offset": 0,
                "limit": 2,
            }))
            .await
            .unwrap();

        let text = result["content"].as_str().unwrap();
        assert!(
            !text.contains("[line truncated"),
            "no truncation marker should appear in returned content, got: {}",
            text.chars().take(200).collect::<String>()
        );
        assert!(
            result.get("line_truncated").is_none(),
            "line_truncated must not be set for the read-past-end probe, got: {:?}",
            result.get("line_truncated")
        );
        assert_eq!(result["lines_returned"], 2);
        assert_eq!(result["has_more_after"], true);
    }
}
