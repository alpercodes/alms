// SPDX-License-Identifier: Apache-2.0

//! Secure API key storage with optional encryption at rest.
//!
//! Keys are stored in a JSON file outside the project, per user
//! (`~/.config/alms/secrets.json` by default; see [`resolve_secrets_location`]
//! and [`default_secrets_path`]). When the
//! `ALMS_MASTER_KEY` environment variable is set, the file is encrypted
//! using AES-256-GCM with an HKDF-SHA256 derived key. Without the env var
//! the file is stored as plain text (with a warning log).
//!
//! Precedence: secrets file > env vars.

use crate::AlmsResult;
use aes_gcm::aead::Aead;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use hkdf::Hkdf;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Valid provider/secret names. Single source of truth for CLI, HTTP API, and UI.
pub const VALID_PROVIDERS: &[&str] = &["openai", "anthropic", "openrouter", "gemini", "telegram"];

/// Environment variable name for the master encryption key.
pub const MASTER_KEY_ENV: &str = "ALMS_MASTER_KEY";

/// How long a key change waits for another process's lock on the secrets
/// file before giving up.
const LOCK_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// Magic byte that identifies an encrypted secrets file (version 1).
const ENCRYPTED_V1: u8 = 0x01;

/// Length of the random salt used in HKDF key derivation.
const SALT_LEN: usize = 32;

/// Length of the AES-GCM nonce (96 bits per NIST recommendation).
const NONCE_LEN: usize = 12;

/// Minimum header size: version(1) + salt(32) + nonce(12) = 45 bytes.
const HEADER_LEN: usize = 1 + SALT_LEN + NONCE_LEN;

/// File name of the secrets store.
const SECRETS_FILE: &str = "secrets.json";

/// The SQLite path that opens an in-memory database.
const IN_MEMORY_DB: &str = ":memory:";

/// Environment variable that names the secrets file outright. Overrides
/// `[server].secrets_path` in `alms.toml`, which overrides the per-user
/// default ([`default_secrets_path`]).
pub const SECRETS_PATH_ENV: &str = "ALMS_SECRETS_PATH";

/// The per-user default secrets file: `~/.config/alms/secrets.json`, in the
/// directory `alms.toml` is also looked up in
/// ([`crate::config::user_config_dir`]). `None` when neither `HOME` nor
/// `USERPROFILE` is set.
///
/// # Why outside the project, and why one file per user
///
/// Until v0.2.4 the file sat beside the database, by default
/// `./.alms/secrets.json`, inside the project root that every agent's file
/// tools and `shell` work in. On Linux Landlock allows the whole project
/// root, and on macOS and Windows nothing confines `shell`, so an agent
/// could read the provider keys with one command. Landlock's allowed set is
/// the project root, a fixed list of system paths and, for the `builtin`
/// shell engine, the ALMS binary file itself
/// (`alms_sandbox::shell::exec::apply_landlock_sandbox`). No directory under
/// the home directory is in it, so a file in `~/.config/alms` is outside it
/// unless the project root is the home directory or contains it. On macOS
/// and Windows `shell` can still read it.
///
/// The file is per user, not per project: provider keys belong to the
/// operator, not to a checkout. A file keyed by project path would lose its
/// keys whenever the project moved or was renamed, and "where are my keys"
/// would get an opaque answer. Projects that need separate keys set
/// [`SECRETS_PATH_ENV`] or `[server].secrets_path`. Two gateways sharing the
/// file do not overwrite each other's changes: [`SecretsStore::set_key`] and
/// [`SecretsStore::remove_key`] re-read the file before writing it.
pub fn default_secrets_path() -> Option<PathBuf> {
    crate::config::user_config_dir().map(|dir| dir.join(SECRETS_FILE))
}

/// Where the secrets file was before v0.2.4: beside the database at
/// `db_path`. `None` for an in-memory database (`:memory:` or none), which
/// has no directory to sit beside.
///
/// Relative paths are made absolute against the current directory, as the
/// database path itself is, so logs and messages name one unambiguous file.
pub fn legacy_secrets_path(db_path: Option<&str>) -> Option<PathBuf> {
    let db_path = db_path.filter(|p| *p != IN_MEMORY_DB)?;
    let path = Path::new(db_path).parent()?.join(SECRETS_FILE);
    Some(std::path::absolute(&path).unwrap_or(path))
}

/// Something an operator should hear about the secrets file, from the
/// gateway's boot log and from every `alms auth` command alike.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecretsNotice {
    /// `preferred` does not exist, so the file is still read from `legacy`,
    /// where it was before v0.2.4.
    ReadingLegacy { legacy: PathBuf, preferred: PathBuf },
    /// `legacy` exists but is not read: `in_use` is.
    LegacyIgnored { legacy: PathBuf, in_use: PathBuf },
    /// Neither `HOME` nor `USERPROFILE` is set, so there is no per-user
    /// default; `fallback` is used.
    NoUserConfigDir { fallback: PathBuf },
}

impl SecretsNotice {
    /// The text to log or print.
    pub fn message(&self) -> String {
        match self {
            Self::ReadingLegacy { legacy, preferred } => {
                let parent = preferred
                    .parent()
                    .map(|p| p.display().to_string())
                    .unwrap_or_default();
                // `mv` is POSIX; cmd.exe calls it `move`. The paths are what
                // the operator needs, whatever their shell. `-n`: with
                // several projects upgraded at once, each one's notice names
                // the same per-user file, and a second `mv` must not
                // overwrite the keys the first one moved there.
                format!(
                    "Reading API keys from {legacy}, where secrets.json lived before v0.2.4: \
                     beside the database, which is usually inside the project root that agents' \
                     tools work in. The secrets file now belongs at {preferred}. ALMS does not \
                     move it for you. Stop the gateway, then run: mkdir -m 700 -p \"{parent}\" \
                     && mv -n \"{legacy}\" \"{preferred}\". If `mv -n` leaves the file where it \
                     is, {preferred} already holds another project's keys: either set the keys \
                     you need there with `alms auth set <provider>`, or give this project its own \
                     file by setting [server].secrets_path (or {SECRETS_PATH_ENV}) and moving \
                     {legacy} there. Until then, key changes keep going to {legacy}.",
                    legacy = legacy.display(),
                    preferred = preferred.display(),
                )
            }
            Self::LegacyIgnored { legacy, in_use } => format!(
                "{legacy} is not read: {in_use} is the secrets file in use, and the two are not \
                 merged. If this project's keys belong in {in_use}, set any you still need with \
                 `alms auth set <provider>`, then delete {legacy}, which agents' tools may be \
                 able to reach. {in_use} may be shared with other projects, so setting a key \
                 there changes it for them too. If this project needs its own keys instead, set \
                 [server].secrets_path (or {SECRETS_PATH_ENV}) to a file of its own and move \
                 {legacy} there.",
                legacy = legacy.display(),
                in_use = in_use.display(),
            ),
            Self::NoUserConfigDir { fallback } => format!(
                "Neither HOME nor USERPROFILE is set to an absolute path, so the per-user secrets file \
                 (~/.config/alms/secrets.json) cannot be located. Using {}. Set {} to choose \
                 the file.",
                fallback.display(),
                SECRETS_PATH_ENV
            ),
        }
    }
}

/// The secrets file to read and write, with what the operator should be
/// told about it. See [`resolve_secrets_location`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecretsLocation {
    /// The file to load and save.
    pub path: PathBuf,
    /// In the order they were found.
    pub notices: Vec<SecretsNotice>,
}

/// Whether `a` and `b` name one file: canonically when both exist (a data
/// directory symlinked to the database's directory is one directory), by
/// their absolute spelling otherwise.
fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// Decide which secrets file an instance uses. The one resolver, for every
/// process: the gateway calls it with its `GatewayConfig`'s paths and
/// `alms auth` through
/// [`ServerConfig::secrets_location`](crate::config::ServerConfig::secrets_location),
/// from the same configuration, so they agree (#170).
///
/// `configured` is the operator's explicit choice ([`SECRETS_PATH_ENV`] or
/// `[server].secrets_path`); without one the file is
/// [`default_secrets_path`]. That is the *preferred* file.
///
/// A file from before v0.2.4 is still honoured, never moved or merged
/// (project policy: warn, don't migrate):
///
/// - The preferred file exists: it is used. A legacy file is reported as
///   ignored.
/// - It does not, but the file beside the database
///   ([`legacy_secrets_path`]) does: that one is used, reads and writes
///   alike, so an upgraded gateway keeps its keys and no second file
///   appears. The notice says how to move it.
/// - Neither: the preferred file, created by the first key change.
///
/// `{data_dir}/secrets.json` is also reported when it is not the file beside
/// the database. That happens only under `ALMS_DB_PATH`, and it is never
/// read: before #170 `alms auth` wrote it there while every gateway read the
/// file beside the database, so its keys were never in use, and adopting
/// them could override a working key or bring back a revoked one.
pub fn resolve_secrets_location(
    configured: Option<&Path>,
    db_path: Option<&str>,
    data_dir: Option<&Path>,
) -> SecretsLocation {
    let beside_db = legacy_secrets_path(db_path);
    let in_data_dir = data_dir
        .filter(|_| db_path != Some(IN_MEMORY_DB))
        .map(|dir| {
            let path = dir.join(SECRETS_FILE);
            std::path::absolute(&path).unwrap_or(path)
        });

    let preferred = configured
        .map(|p| std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf()))
        .or_else(default_secrets_path);
    let Some(preferred) = preferred else {
        let fallback = beside_db
            .or(in_data_dir)
            .unwrap_or_else(|| Path::new("./.alms").join(SECRETS_FILE));
        let fallback = std::path::absolute(&fallback).unwrap_or(fallback);
        return SecretsLocation {
            notices: vec![SecretsNotice::NoUserConfigDir {
                fallback: fallback.clone(),
            }],
            path: fallback,
        };
    };

    // Legacy candidates that exist and are not the preferred file, each
    // with whether it may be read in its place.
    let mut legacy: Vec<(PathBuf, bool)> = Vec::new();
    for (candidate, readable) in [(beside_db, true), (in_data_dir, false)] {
        let Some(candidate) = candidate else { continue };
        if !candidate.is_file()
            || same_file(&candidate, &preferred)
            || legacy.iter().any(|(seen, _)| same_file(seen, &candidate))
        {
            continue;
        }
        legacy.push((candidate, readable));
    }

    let mut notices = Vec::new();
    let path = if preferred.exists() {
        preferred
    } else if let Some((old, _)) = legacy.iter().find(|(_, readable)| *readable) {
        notices.push(SecretsNotice::ReadingLegacy {
            legacy: old.clone(),
            preferred,
        });
        old.clone()
    } else {
        preferred
    };
    for (old, _) in legacy {
        if old != path {
            notices.push(SecretsNotice::LegacyIgnored {
                legacy: old,
                in_use: path.clone(),
            });
        }
    }
    SecretsLocation { path, notices }
}

/// In-memory secrets store backed by an optionally-encrypted JSON file.
#[derive(Clone)]
pub struct SecretsStore {
    path: PathBuf,
    keys: HashMap<String, String>,
    /// Cached master key (read from env on load, reused for save).
    master_key: Option<Vec<u8>>,
}

impl std::fmt::Debug for SecretsStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SecretsStore")
            .field("path", &self.path)
            .field("providers", &self.keys.keys().collect::<Vec<_>>())
            .field("encrypted", &self.master_key.is_some())
            .finish()
    }
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct SecretsFile {
    #[serde(default)]
    api_keys: HashMap<String, String>,
}

/// Derive a 256-bit AES key from the master key and a random salt using HKDF-SHA256.
fn derive_key(master_key: &[u8], salt: &[u8]) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(Some(salt), master_key);
    let mut okm = [0u8; 32];
    // "alms-secrets-v1" is the info string — binds the derived key to this purpose
    hk.expand(b"alms-secrets-v1", &mut okm)
        .expect("HKDF expand should never fail for 32-byte output");
    okm
}

/// Encrypt JSON bytes using AES-256-GCM.
/// Returns: version(1) || salt(32) || nonce(12) || ciphertext+tag
fn encrypt_data(plaintext: &[u8], master_key: &[u8]) -> AlmsResult<Vec<u8>> {
    let mut salt = [0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);

    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);

    let key = derive_key(master_key, &salt);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| crate::AlmsError::Runtime(format!("Failed to create cipher: {e}")))?;

    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| crate::AlmsError::Runtime(format!("Encryption failed: {e}")))?;

    let mut out = Vec::with_capacity(HEADER_LEN + ciphertext.len());
    out.push(ENCRYPTED_V1);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// Decrypt data produced by `encrypt_data`.
fn decrypt_data(data: &[u8], master_key: &[u8]) -> AlmsResult<Vec<u8>> {
    if data.len() < HEADER_LEN {
        return Err(crate::AlmsError::Runtime(
            "Encrypted secrets file is too short (corrupted?)".to_string(),
        ));
    }

    if data[0] != ENCRYPTED_V1 {
        return Err(crate::AlmsError::Runtime(format!(
            "Unknown encrypted secrets version: 0x{:02x}",
            data[0]
        )));
    }

    let salt = &data[1..1 + SALT_LEN];
    let nonce_bytes = &data[1 + SALT_LEN..HEADER_LEN];
    let ciphertext = &data[HEADER_LEN..];

    let key = derive_key(master_key, salt);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| crate::AlmsError::Runtime(format!("Failed to create cipher: {e}")))?;

    let nonce = Nonce::from_slice(nonce_bytes);
    cipher.decrypt(nonce, ciphertext).map_err(|_| {
        crate::AlmsError::Runtime(
            "Failed to decrypt secrets file. Is ALMS_MASTER_KEY correct?".to_string(),
        )
    })
}

/// Check if raw file bytes look like plain text JSON (starts with `{` or whitespace then `{`).
fn is_plaintext_json(data: &[u8]) -> bool {
    // Skip any leading whitespace (spaces, tabs, newlines, BOM)
    let trimmed = data
        .iter()
        .position(|&b| !b.is_ascii_whitespace() && b != 0xEF && b != 0xBB && b != 0xBF);
    match trimmed {
        Some(idx) => data[idx] == b'{',
        None => false, // empty file
    }
}

/// Read the master key from the environment variable, if set.
fn read_master_key() -> Option<Vec<u8>> {
    std::env::var(MASTER_KEY_ENV)
        .ok()
        .filter(|v| !v.is_empty())
        .map(|v| v.into_bytes())
}

impl SecretsStore {
    /// The file this store was loaded from and saves to (empty for
    /// [`Self::empty`]).
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Create an empty in-memory secrets store with no file backing.
    ///
    /// It holds no keys and refuses every change ([`Self::set_key`],
    /// [`Self::remove_key`]): with no file there is nowhere to persist one.
    pub fn empty() -> Self {
        Self {
            path: PathBuf::new(),
            keys: HashMap::new(),
            master_key: None,
        }
    }

    /// A store for `path` whose file exists but could not be loaded: no keys,
    /// but the path kept. What a gateway falls back to when the boot load
    /// fails. A key change then takes the file's lock, fails to re-read it
    /// ([`Self::refresh_from_disk`]) and reports why, instead of writing
    /// anything, and the file is left as it is.
    pub fn unreadable(path: impl Into<PathBuf>) -> Self {
        Self {
            path: path.into(),
            keys: HashMap::new(),
            master_key: read_master_key(),
        }
    }

    /// The boot-time encryption of a plaintext file: under the file's lock,
    /// after a re-read, like any other save. On error the in-memory keys
    /// are the ones read before, and the file is as it was.
    fn encrypt_in_place(&mut self) -> AlmsResult<()> {
        let _lock = self.lock_file()?;
        let read = self.keys.clone();
        if let Err(e) = self.refresh_from_disk().and_then(|()| {
            tracing::info!("Migrating secrets file to encrypted format");
            self.save()
        }) {
            self.keys = read;
            return Err(e);
        }
        Ok(())
    }

    /// Refuse a change on a store with no file ([`Self::empty`]).
    fn require_file(&self) -> AlmsResult<()> {
        if self.path.as_os_str().is_empty() {
            return Err(crate::AlmsError::Runtime(
                "This secrets store has no file, so the key change cannot be saved. The \
                 secrets file could not be loaded when this process started; its log says why."
                    .to_string(),
            ));
        }
        Ok(())
    }

    /// Load secrets from a file path.
    ///
    /// A missing file loads as an empty store and is not created: the first
    /// [`Self::set_key`] creates it, and its parent directory. The only write
    /// `load` makes is the in-place encryption of a plain-text file below.
    ///
    /// Reads `ALMS_MASTER_KEY` from the environment to determine encryption.
    ///
    /// If `ALMS_MASTER_KEY` is set:
    ///   - Encrypted file: decrypt with the key
    ///   - Plain text file: load and auto-encrypt (migration)
    ///
    /// If `ALMS_MASTER_KEY` is NOT set:
    ///   - Plain text file: load normally
    ///   - Encrypted file: return an error (key required)
    pub fn load(path: impl Into<PathBuf>) -> AlmsResult<Self> {
        Self::load_with_key(path, read_master_key())
    }

    /// Internal: load with an explicit master key (None = no encryption).
    /// This is the core implementation used by both `load()` and tests.
    fn load_with_key(path: impl Into<PathBuf>, master_key: Option<Vec<u8>>) -> AlmsResult<Self> {
        let path = path.into();

        // Track whether the initial load found plaintext JSON so we can
        // decide on migration without re-reading the file (avoids TOCTOU).
        let mut was_plaintext = false;

        let keys = if path.exists() {
            let raw = std::fs::read(&path).map_err(|e| {
                crate::AlmsError::Runtime(format!("Failed to read secrets file: {e}"))
            })?;

            if raw.is_empty() {
                HashMap::new()
            } else if is_plaintext_json(&raw) {
                was_plaintext = true;
                // Plain text JSON — parse it
                let content = String::from_utf8(raw).map_err(|e| {
                    crate::AlmsError::Runtime(format!("Secrets file is not valid UTF-8: {e}"))
                })?;
                let file: SecretsFile = serde_json::from_str(&content).map_err(|e| {
                    crate::AlmsError::Runtime(format!("Failed to parse secrets file: {e}"))
                })?;

                if master_key.is_some() {
                    tracing::info!("Found unencrypted secrets file — will encrypt on next save");
                } else {
                    tracing::warn!(
                        "Secrets stored unencrypted. Set {} for encryption at rest",
                        MASTER_KEY_ENV
                    );
                }

                file.api_keys
            } else if let Some(ref mk) = master_key {
                // Encrypted file — decrypt
                let plaintext = decrypt_data(&raw, mk)?;
                let content = String::from_utf8(plaintext).map_err(|e| {
                    crate::AlmsError::Runtime(format!(
                        "Decrypted secrets file is not valid UTF-8: {e}"
                    ))
                })?;
                let file: SecretsFile = serde_json::from_str(&content).map_err(|e| {
                    crate::AlmsError::Runtime(format!("Failed to parse decrypted secrets: {e}"))
                })?;
                file.api_keys
            } else {
                // Encrypted file but no master key
                return Err(crate::AlmsError::Runtime(format!(
                    "Secrets file is encrypted but {} is not set. \
                     Set the environment variable to decrypt",
                    MASTER_KEY_ENV
                )));
            }
        } else {
            if master_key.is_none() {
                tracing::warn!(
                    "No secrets file found and {} is not set. \
                     Secrets will be stored unencrypted",
                    MASTER_KEY_ENV
                );
            }
            HashMap::new()
        };

        let store = Self {
            path,
            keys,
            master_key,
        };

        // If we loaded plain text and have a master key, encrypt in place
        // (migration). Under the file's lock and after a re-read, like any
        // other save, so a key another process saved since the read above is
        // kept. If the re-read fails (another process encrypted the file
        // meanwhile, say), the migration is skipped and the store keeps the
        // keys it read.
        //
        // The encryption is an upgrade of a file that loaded fine. Any
        // failure on the way (the lock, the re-read, the save) is a WARN:
        // the file stays plaintext and the store keeps the keys it read,
        // rather than failing the load and leaving the gateway with none.
        let mut store = store;
        if was_plaintext
            && store.master_key.is_some()
            && !store.keys.is_empty()
            && let Err(e) = store.encrypt_in_place()
        {
            tracing::warn!(
                path = %store.path.display(),
                "Secrets file left unencrypted for now: {e}"
            );
        }

        Ok(store)
    }

    /// Get an API key for a provider. Returns None if not set.
    pub fn get_key(&self, provider: &str) -> Option<&str> {
        self.keys.get(provider).map(|s| s.as_str())
    }

    /// Set an API key for a provider and persist to disk.
    ///
    /// Under the file's advisory lock ([`Self::lock_file`]), re-reads the
    /// file first ([`Self::refresh_from_disk`]), so a key another process
    /// saved since this store loaded is kept. Fails, changing nothing, when
    /// the file exists but cannot be read, decrypted or parsed.
    pub fn set_key(&mut self, provider: &str, key: &str) -> AlmsResult<()> {
        self.require_file()?;
        let _lock = self.lock_file()?;
        self.refresh_from_disk()?;
        self.keys.insert(provider.to_string(), key.to_string());
        self.save()
    }

    /// Remove an API key for a provider and persist to disk.
    ///
    /// Locks and re-reads the file first, and fails closed, like
    /// [`Self::set_key`].
    pub fn remove_key(&mut self, provider: &str) -> AlmsResult<bool> {
        self.require_file()?;
        let _lock = self.lock_file()?;
        self.refresh_from_disk()?;
        let existed = self.keys.remove(provider).is_some();
        if existed {
            self.save()?;
        }
        Ok(existed)
    }

    /// Take the advisory lock that serialises read-modify-write cycles on
    /// this store's file between processes: `<file>.lock` beside it, held
    /// until the returned handle drops. `None` for a store with no file.
    ///
    /// Advisory only: it orders ALMS processes (gateways for several
    /// projects and `alms auth`), not an editor.
    fn lock_file(&self) -> AlmsResult<Option<std::fs::File>> {
        if self.path.as_os_str().is_empty() {
            return Ok(None);
        }
        create_private_parent(&self.path)?;
        let lock_path = sibling(&self.path, ".lock");
        let mut options = std::fs::OpenOptions::new();
        options.create(true).truncate(false).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            // Not through a link: where the secrets file is inside the
            // project, a sandboxed `shell` could plant `secrets.json.lock` as
            // a link, and opening it with `create` would make an empty file
            // at the link's target.
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        let file = options.open(&lock_path).map_err(|e| {
            crate::AlmsError::Runtime(format!(
                "Failed to open the secrets lock file {}: {e}",
                lock_path.display()
            ))
        })?;
        // Bounded: callers hold the gateway's in-memory store while they
        // wait, and every run start reads it.
        let deadline = std::time::Instant::now() + LOCK_WAIT;
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(Some(file)),
                Err(std::fs::TryLockError::WouldBlock) if std::time::Instant::now() < deadline => {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                Err(std::fs::TryLockError::WouldBlock) => {
                    return Err(crate::AlmsError::Runtime(format!(
                        "Another ALMS process is changing keys in {}: its lock was still held \
                         after {}s. Try again; if it persists, look for a stuck `alms auth`.",
                        self.path.display(),
                        LOCK_WAIT.as_secs()
                    )));
                }
                Err(std::fs::TryLockError::Error(e)) => {
                    return Err(crate::AlmsError::Runtime(format!(
                        "Failed to lock the secrets file {}: {e}",
                        lock_path.display()
                    )));
                }
            }
        }
    }

    /// Replace the in-memory keys with the file's before a change is saved.
    ///
    /// The default secrets file is per user (v0.2.4), so gateways for
    /// different projects, and `alms auth` beside them, can share it. Each
    /// saves its whole map, so without this a gateway's next key change
    /// would drop any key set elsewhere since it booted, and bring back any
    /// key removed elsewhere. The file is the record; this process's map is
    /// a cache of it.
    ///
    /// A missing file leaves the map as it is: the save that follows creates
    /// it. A file that exists but cannot be read, decrypted or parsed is an
    /// error, and the caller must not save. Writing this process's map over
    /// it would drop keys another process stored there, and could undo its
    /// encryption: a process without `ALMS_MASTER_KEY` would write plaintext
    /// over a file another process encrypted, and one with a different key
    /// would re-encrypt it so its owner can no longer read it.
    fn refresh_from_disk(&mut self) -> AlmsResult<()> {
        if self.path.as_os_str().is_empty() || !self.path.exists() {
            return Ok(());
        }
        let keys = Self::read_keys(&self.path, self.master_key.as_deref()).map_err(|e| {
            crate::AlmsError::Runtime(format!(
                "Not saving: the secrets file {} could not be re-read ({e}). Every process \
                 sharing it needs the same {MASTER_KEY_ENV}.",
                self.path.display()
            ))
        })?;
        self.keys = keys;
        Ok(())
    }

    /// The keys in `path`, decrypted with `master_key` when the file is
    /// encrypted. Logs nothing: [`Self::load_with_key`] owns the warnings.
    fn read_keys(path: &Path, master_key: Option<&[u8]>) -> AlmsResult<HashMap<String, String>> {
        let raw = std::fs::read(path)
            .map_err(|e| crate::AlmsError::Runtime(format!("Failed to read secrets file: {e}")))?;
        if raw.is_empty() {
            return Ok(HashMap::new());
        }
        let content = if is_plaintext_json(&raw) {
            raw
        } else {
            let Some(mk) = master_key else {
                return Err(crate::AlmsError::Runtime(format!(
                    "Secrets file is encrypted but {MASTER_KEY_ENV} is not set"
                )));
            };
            decrypt_data(&raw, mk)?
        };
        let file: SecretsFile = serde_json::from_slice(&content)
            .map_err(|e| crate::AlmsError::Runtime(format!("Failed to parse secrets file: {e}")))?;
        Ok(file.api_keys)
    }

    /// Mask a key for display: show first 4 and last 4 chars.
    /// Safe for non-ASCII keys (uses char boundaries).
    pub fn masked_key(key: &str) -> String {
        let chars: Vec<char> = key.chars().collect();
        if chars.len() <= 12 {
            return "*".repeat(chars.len());
        }
        let prefix: String = chars[..4].iter().collect();
        let suffix: String = chars[chars.len() - 4..].iter().collect();
        format!("{prefix}...{suffix}")
    }

    /// Resolve an API key for a provider from the secrets store only.
    ///
    /// The caller consults `[llm.providers.<p>].api_key_env` / `api_key`
    /// after it (`LlmClient::resolve_key_from` per run, `Gateway::new` at
    /// boot).
    ///
    /// Each provider is independent — no cross-provider alias fallback.
    /// OpenAI and OpenRouter are separate services with incompatible keys.
    pub fn resolve_key(&self, provider: &str) -> Option<String> {
        self.get_key(provider).map(|k| k.to_string())
    }

    /// Return the display status for a provider in the key-listing UI.
    ///
    /// Returns a tuple of `(configured, masked_key, source)`:
    /// - `configured`: true if a key is directly stored for this provider
    /// - `masked_key`: the masked key value, or `None` if not stored
    /// - `source`: `"secrets"` if directly stored, `"none"` if no key
    pub fn key_status(&self, provider: &str) -> (bool, Option<String>, String) {
        match self.get_key(provider) {
            Some(key) => (true, Some(Self::masked_key(key)), "secrets".to_string()),
            None => (false, None, "none".to_string()),
        }
    }

    /// Detect API key environment variables that are set in the current process.
    ///
    /// Returns a list of `(env_var_name, provider)` tuples for each detected
    /// secret env var. This only checks that a var is set. A caller warning users
    /// to migrate to `alms auth set` must skip a var a provider entry names in
    /// `api_key_env`: naming it is the operator's choice. It can still go unread,
    /// for example when a stored key outranks it
    /// (`AlmsConfig::warn_deprecated_secret_env_vars`).
    pub fn detect_deprecated_env_keys() -> Vec<(&'static str, &'static str)> {
        const DEPRECATED_VARS: &[(&str, &str)] = &[
            ("OPENROUTER_API_KEY", "openrouter"),
            ("OPENAI_API_KEY", "openai"),
            ("ANTHROPIC_API_KEY", "anthropic"),
            ("GEMINI_API_KEY", "gemini"),
            ("GOOGLE_API_KEY", "gemini"),
            ("TELEGRAM_BOT_TOKEN", "telegram"),
        ];
        DEPRECATED_VARS
            .iter()
            .filter(|(var, _)| std::env::var(var).ok().filter(|v| !v.is_empty()).is_some())
            .copied()
            .collect()
    }

    /// Save secrets to disk, encrypting if a master key is available.
    ///
    /// Uses atomic write (write-to-temp, fsync, rename) so a crash mid-write
    /// cannot corrupt the secrets file.  On Windows, where rename-over-existing
    /// may fail, we fall back to a direct write.
    fn save(&self) -> AlmsResult<()> {
        self.require_file()?;
        let file = SecretsFile {
            api_keys: self.keys.clone(),
        };
        let json = serde_json::to_string_pretty(&file)
            .map_err(|e| crate::AlmsError::Runtime(format!("Failed to serialize secrets: {e}")))?;

        create_private_parent(&self.path)?;

        let data = if let Some(ref mk) = self.master_key {
            encrypt_data(json.as_bytes(), mk)?
        } else {
            tracing::warn!(
                "Saving secrets unencrypted. Set {} for encryption at rest",
                MASTER_KEY_ENV
            );
            json.into_bytes()
        };

        // Atomic write: temp file -> fsync -> rename.
        // If rename fails (Windows can reject rename-over-existing), fall back
        // to a direct write so we don't lose the data entirely.
        //
        // On Unix, the temp file is created with mode 0600 to prevent any
        // window where the secrets file is world-readable (TOCTOU fix).
        // Unique per save: two processes saving at once must not write, or
        // rename, each other's half-written temp file.
        let tmp_path = sibling(
            &self.path,
            &format!(".tmp-{}-{:016x}", std::process::id(), rand::random::<u64>()),
        );
        let atomic_ok = (|| -> std::io::Result<()> {
            {
                use std::io::Write;

                // `create_new`: the name is unique, so anything already
                // there (a planted link included) is refused, not written
                // through.
                #[cfg(unix)]
                let mut f = {
                    use std::os::unix::fs::OpenOptionsExt;
                    std::fs::OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .mode(0o600)
                        .open(&tmp_path)?
                };

                #[cfg(not(unix))]
                let mut f = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&tmp_path)?;

                f.write_all(&data)?;
                f.sync_all()?;
            }
            std::fs::rename(&tmp_path, &self.path)?;
            Ok(())
        })();

        if let Err(rename_err) = atomic_ok {
            // Clean up temp file if it exists
            let _ = std::fs::remove_file(&tmp_path);
            tracing::warn!(
                "Atomic rename failed ({}), falling back to direct write",
                rename_err
            );
            std::fs::write(&self.path, &data).map_err(|e| {
                crate::AlmsError::Runtime(format!("Failed to write secrets file: {e}"))
            })?;
            // Only this path needs the chmod: the renamed temp file was
            // created 0600. Doing it after a successful rename could fail
            // the save (on a filesystem that rejects chmod) once the file
            // already holds the change, leaving this process's keys behind
            // the file's.
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let perms = std::fs::Permissions::from_mode(0o600);
                std::fs::set_permissions(&self.path, perms).map_err(|e| {
                    crate::AlmsError::Runtime(format!(
                        "Failed to set secrets file permissions: {e}"
                    ))
                })?;
            }
        }

        Ok(())
    }
}

/// `path` with `suffix` appended to its file name: `secrets.json` becomes
/// `secrets.json.lock`. The file tools refuse every such sibling of a
/// protected secrets file.
fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    path.with_file_name(name)
}

/// Create `path`'s parent directory if it is missing, mode 0700 on Unix for
/// every directory created: the per-user default puts the file in a
/// directory ALMS may be the first to create.
fn create_private_parent(path: &Path) -> AlmsResult<()> {
    let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) else {
        return Ok(());
    };
    if parent.is_dir() {
        return Ok(());
    }
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder
        .create(parent)
        .map_err(|e| crate::AlmsError::Runtime(format!("Failed to create secrets directory: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    // -- resolve_secrets_location (v0.2.4: outside the project) -------------

    use alms_test_support::process_env::{VarGuard, lock};

    /// A home directory, a project with the pre-v0.2.4 `.alms/` inside it,
    /// and `HOME` pointed at the former for as long as this lives.
    struct Layout {
        // Dropped in this order: HOME is put back before the lock goes.
        _home_var: VarGuard,
        _env: alms_test_support::process_env::EnvLock,
        _scratch: tempfile::TempDir,
        home: PathBuf,
        data_dir: PathBuf,
        db_path: String,
    }

    fn layout() -> Layout {
        let env = lock();
        let scratch = tempfile::tempdir().unwrap();
        let home = scratch.path().join("home");
        let data_dir = scratch.path().join("project").join(".alms");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(&data_dir).unwrap();
        Layout {
            _home_var: VarGuard::set("HOME", &home),
            _env: env,
            db_path: data_dir.join("alms.db").display().to_string(),
            home,
            data_dir,
            _scratch: scratch,
        }
    }

    impl Layout {
        fn new_file(&self) -> PathBuf {
            self.home.join(".config").join("alms").join("secrets.json")
        }
        fn old_file(&self) -> PathBuf {
            self.data_dir.join("secrets.json")
        }
        fn resolve(&self, configured: Option<&Path>) -> SecretsLocation {
            resolve_secrets_location(configured, Some(&self.db_path), Some(&self.data_dir))
        }
    }

    fn write(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, r#"{"api_keys":{}}"#).unwrap();
    }

    #[test]
    fn a_fresh_install_keeps_its_secrets_in_the_users_config_dir() {
        let l = layout();
        let location = l.resolve(None);
        assert_eq!(location.path, l.new_file());
        assert!(
            !location.path.starts_with(l.data_dir.parent().unwrap()),
            "outside the project root"
        );
        assert!(location.notices.is_empty(), "{:?}", location.notices);
    }

    #[test]
    fn an_upgraded_install_still_reads_its_old_file_and_is_told_to_move_it() {
        let l = layout();
        write(&l.old_file());
        let location = l.resolve(None);
        assert_eq!(location.path, l.old_file(), "keys keep working");
        assert_eq!(
            location.notices,
            vec![SecretsNotice::ReadingLegacy {
                legacy: l.old_file(),
                preferred: l.new_file(),
            }]
        );
        let message = location.notices[0].message();
        assert!(message.contains("mv -n \""), "{message}");
        assert!(message.contains("Stop the gateway"), "{message}");
        assert!(!l.new_file().exists(), "nothing was moved or copied");
    }

    #[test]
    fn with_both_files_the_new_one_wins_and_the_old_one_is_reported() {
        let l = layout();
        write(&l.old_file());
        write(&l.new_file());
        let location = l.resolve(None);
        assert_eq!(location.path, l.new_file());
        assert_eq!(
            location.notices,
            vec![SecretsNotice::LegacyIgnored {
                legacy: l.old_file(),
                in_use: l.new_file(),
            }]
        );
        let message = location.notices[0].message();
        assert!(message.contains("not merged"), "{message}");
        assert!(message.contains("delete"), "{message}");
    }

    #[test]
    fn an_explicit_path_wins_over_the_default() {
        let l = layout();
        let chosen = l.home.join("keys").join("work.json");
        let location = l.resolve(Some(&chosen));
        assert_eq!(location.path, chosen);
        // An old file still bridges the gap until the chosen one exists.
        write(&l.old_file());
        assert_eq!(l.resolve(Some(&chosen)).path, l.old_file());
        write(&chosen);
        assert_eq!(l.resolve(Some(&chosen)).path, chosen);
    }

    /// Before #170 `alms auth` wrote `{data_dir}/secrets.json` under
    /// `ALMS_DB_PATH`, a file no gateway read; it is reported, never adopted.
    #[test]
    fn a_data_dir_file_beside_no_database_is_reported_and_never_read() {
        let l = layout();
        let db_dir = l.home.join("db");
        std::fs::create_dir_all(&db_dir).unwrap();
        write(&l.old_file());
        let location = resolve_secrets_location(
            None,
            Some(db_dir.join("alms.db").to_str().unwrap()),
            Some(&l.data_dir),
        );
        assert_eq!(location.path, l.new_file());
        assert_eq!(
            location.notices,
            vec![SecretsNotice::LegacyIgnored {
                legacy: l.old_file(),
                in_use: l.new_file(),
            }]
        );
    }

    #[test]
    fn an_in_memory_database_has_no_legacy_file() {
        let l = layout();
        write(&l.old_file());
        let location = resolve_secrets_location(None, Some(":memory:"), Some(&l.data_dir));
        assert_eq!(location.path, l.new_file());
        assert!(location.notices.is_empty(), "{:?}", location.notices);
    }

    #[test]
    fn without_a_home_the_old_location_is_used_and_said() {
        let l = layout();
        let _no_home = VarGuard::remove("HOME");
        let _no_profile = VarGuard::remove("USERPROFILE");
        let location = l.resolve(None);
        assert_eq!(location.path, l.old_file());
        assert!(matches!(
            location.notices.as_slice(),
            [SecretsNotice::NoUserConfigDir { .. }]
        ));
    }

    #[test]
    fn a_relative_database_path_gives_an_absolute_legacy_path() {
        let _lock = lock();
        let path = legacy_secrets_path(Some("state/alms.db")).unwrap();
        assert_eq!(
            path,
            std::env::current_dir()
                .unwrap()
                .join("state")
                .join("secrets.json")
        );
        assert_eq!(legacy_secrets_path(Some(":memory:")), None);
        assert_eq!(legacy_secrets_path(None), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_data_dir_symlinked_to_the_database_dir_is_one_legacy_file() {
        let l = layout();
        let alias = l.home.join("alias");
        std::os::unix::fs::symlink(&l.data_dir, &alias).unwrap();
        write(&l.old_file());
        let location = resolve_secrets_location(None, Some(&l.db_path), Some(&alias));
        assert_eq!(location.path, l.old_file());
        assert_eq!(location.notices.len(), 1, "{:?}", location.notices);
    }

    // -- two gateways, one per-user file ------------------------------------

    // -- Tim's re-review of #218 ---------------------------------------------

    /// B1: a store with no file refuses a change and writes nothing, not
    /// even a temp file in the working directory.
    #[test]
    fn a_store_with_no_file_refuses_changes_and_writes_nothing() {
        let _env = lock();
        let cwd = tempfile::tempdir().unwrap();
        let _cwd = alms_test_support::process_env::CurrentDirGuard::set(cwd.path());
        let mut store = SecretsStore::empty();
        let err = store
            .set_key("anthropic", "sk-ant-PLAINTEXT")
            .expect_err("nowhere to save");
        assert!(err.to_string().contains("no file"), "{err}");
        assert!(store.remove_key("anthropic").is_err());
        assert!(store.get_key("anthropic").is_none());
        assert_eq!(std::fs::read_dir(cwd.path()).unwrap().count(), 0);
    }

    /// A failure while encrypting a plaintext file at boot (here a lock
    /// file planted as a link) leaves the file plaintext and keeps the keys
    /// it read, instead of failing the load.
    #[cfg(unix)]
    #[test]
    fn a_failed_boot_encryption_keeps_the_keys() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        let plaintext = r#"{"api_keys":{"anthropic":"sk-ant-readable"}}"#;
        std::fs::write(&path, plaintext).unwrap();
        std::os::unix::fs::symlink(
            dir.path().join("elsewhere"),
            dir.path().join("secrets.json.lock"),
        )
        .unwrap();

        let store = SecretsStore::load_with_key(&path, Some(b"new-master-key".to_vec()))
            .expect("a readable file must load");
        assert_eq!(store.get_key("anthropic"), Some("sk-ant-readable"));
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            plaintext,
            "left plaintext"
        );
    }

    /// NB3: a lock file planted as a link is not followed.
    #[cfg(unix)]
    #[test]
    fn a_lock_file_planted_as_a_link_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        let target = dir.path().join("elsewhere.json");
        std::os::unix::fs::symlink(&target, dir.path().join("secrets.json.lock")).unwrap();
        let mut store = SecretsStore::load_with_key(&path, None).unwrap();
        assert!(store.set_key("openrouter", "sk-or-x").is_err());
        assert!(!target.exists(), "nothing created at the link's target");
    }

    // -- Tim's review of #218 ------------------------------------------------

    /// B1: a process that cannot read the shared file must not save over it.
    /// Project B (no master key) loaded the file while it was plaintext;
    /// project A then encrypted it and set a key.
    #[test]
    fn a_save_fails_closed_when_the_file_is_encrypted_without_this_key() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        std::fs::write(&path, r#"{"api_keys":{"openrouter":"sk-or-shared"}}"#).unwrap();
        let mut b = SecretsStore::load_with_key(&path, None).unwrap();
        let mut a = SecretsStore::load_with_key(&path, Some(b"key-a".to_vec())).unwrap();
        a.set_key("anthropic", "sk-ant-from-a").unwrap();
        let encrypted = std::fs::read(&path).unwrap();
        assert!(!is_plaintext_json(&encrypted), "A encrypted it");

        let err = b
            .set_key("gemini", "gm-from-b")
            .expect_err("B must not save");
        assert!(err.to_string().contains(MASTER_KEY_ENV), "{err}");
        assert!(b.remove_key("openrouter").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), encrypted, "untouched");
        assert_eq!(
            b.get_key("gemini"),
            None,
            "a refused change is not kept in memory either"
        );

        // A different key is refused the same way.
        let mut c = SecretsStore::load_with_key(&path, Some(b"key-a".to_vec())).unwrap();
        c.master_key = Some(b"key-c".to_vec());
        assert!(c.set_key("gemini", "gm-from-c").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), encrypted);
        let a_again = SecretsStore::load_with_key(&path, Some(b"key-a".to_vec())).unwrap();
        assert_eq!(a_again.get_key("anthropic"), Some("sk-ant-from-a"));
    }

    #[test]
    fn a_save_fails_closed_when_the_file_is_corrupt() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        let mut store = SecretsStore::load_with_key(&path, None).unwrap();
        std::fs::write(&path, "{ not json").unwrap();
        assert!(store.set_key("openrouter", "sk-or-x").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{ not json");
    }

    /// S1: concurrent savers, each with its own stale map, all land, and no
    /// temp file is left behind.
    #[test]
    fn concurrent_saves_from_separate_stores_lose_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        let handles: Vec<_> = (0..4)
            .map(|t| {
                let path = path.clone();
                std::thread::spawn(move || {
                    let mut store = SecretsStore::load_with_key(&path, None).unwrap();
                    for i in 0..10 {
                        store.set_key(&format!("p{t}-{i}"), "k").unwrap();
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let store = SecretsStore::load_with_key(&path, None).unwrap();
        for t in 0..4 {
            for i in 0..10 {
                assert!(
                    store.get_key(&format!("p{t}-{i}")).is_some(),
                    "p{t}-{i} lost"
                );
            }
        }
        let leftovers: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    /// S2: the directory ALMS creates for the file is private.
    #[cfg(unix)]
    #[test]
    fn the_secrets_directory_is_created_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config").join("alms").join("secrets.json");
        let mut store = SecretsStore::load_with_key(&path, None).unwrap();
        store.set_key("openrouter", "sk-or-x").unwrap();
        for d in [
            path.parent().unwrap(),
            path.parent().unwrap().parent().unwrap(),
        ] {
            let mode = std::fs::metadata(d).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o700, "{}", d.display());
        }
        // The file is 0600 from its temp file alone: no chmod runs after the
        // rename (it could fail the save once the file holds the change).
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        store.set_key("anthropic", "sk-ant-y").unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "a later save keeps it private");
    }

    /// S3: the move the notice gives never overwrites a file already there,
    /// and both notices offer a file of the project's own.
    #[test]
    fn the_notices_never_overwrite_and_offer_a_file_of_its_own() {
        let reading = SecretsNotice::ReadingLegacy {
            legacy: PathBuf::from("/p/.alms/secrets.json"),
            preferred: PathBuf::from("/h/.config/alms/secrets.json"),
        }
        .message();
        assert!(reading.contains("mv -n \""), "{reading}");
        assert!(reading.contains("mkdir -m 700 -p"), "{reading}");
        assert!(reading.contains("beside the database"), "{reading}");
        let ignored = SecretsNotice::LegacyIgnored {
            legacy: PathBuf::from("/p/.alms/secrets.json"),
            in_use: PathBuf::from("/h/.config/alms/secrets.json"),
        }
        .message();
        for message in [&reading, &ignored] {
            assert!(message.contains("secrets_path"), "{message}");
            assert!(message.contains(SECRETS_PATH_ENV), "{message}");
        }
    }

    /// S4: an empty or relative HOME would put the "per-user" file inside
    /// the working directory, the project root. It counts as no home.
    #[test]
    fn an_empty_or_relative_home_is_no_home() {
        for home in ["", "relative/home"] {
            let l = layout();
            let _home = VarGuard::set("HOME", home);
            let _profile = VarGuard::remove("USERPROFILE");
            let location = l.resolve(None);
            assert!(location.path.is_absolute(), "{}", location.path.display());
            assert!(
                matches!(
                    location.notices.as_slice(),
                    [SecretsNotice::NoUserConfigDir { .. }]
                ),
                "HOME={home:?}: {:?}",
                location.notices
            );
        }
    }

    /// S4: `~` in an explicit path is the home directory.
    #[test]
    fn a_tilde_in_secrets_path_is_the_home_directory() {
        let l = layout();
        let config = crate::config::ServerConfig {
            secrets_path: "~/keys/work.json".into(),
            data_dir: l.data_dir.display().to_string(),
            ..Default::default()
        };
        assert_eq!(
            config.configured_secrets_path(),
            Some(l.home.join("keys").join("work.json"))
        );
        let untouched = crate::config::ServerConfig {
            secrets_path: "~other/keys.json".into(),
            ..Default::default()
        };
        assert_eq!(
            untouched.configured_secrets_path(),
            Some(PathBuf::from("~other/keys.json"))
        );
    }

    /// The per-user default means projects share one file, so a store must
    /// not overwrite a key another process saved since it loaded.
    #[test]
    fn a_save_keeps_keys_another_process_wrote_since_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        let mut first = SecretsStore::load_with_key(&path, None).unwrap();
        let mut second = SecretsStore::load_with_key(&path, None).unwrap();

        first.set_key("openrouter", "sk-or-from-project-a").unwrap();
        second
            .set_key("anthropic", "sk-ant-from-project-b")
            .unwrap();

        let on_disk = SecretsStore::load_with_key(&path, None).unwrap();
        assert_eq!(on_disk.get_key("openrouter"), Some("sk-or-from-project-a"));
        assert_eq!(on_disk.get_key("anthropic"), Some("sk-ant-from-project-b"));

        // A removal elsewhere is not undone by a later save here.
        second.remove_key("anthropic").unwrap();
        first.set_key("gemini", "gm-from-project-a").unwrap();
        let on_disk = SecretsStore::load_with_key(&path, None).unwrap();
        assert_eq!(on_disk.get_key("anthropic"), None);
        assert_eq!(on_disk.get_key("gemini"), Some("gm-from-project-a"));
        assert_eq!(on_disk.get_key("openrouter"), Some("sk-or-from-project-a"));
    }

    #[test]
    fn test_set_get_remove() {
        let tmp = std::env::temp_dir().join(format!("alms-secrets-{}", uuid::Uuid::new_v4()));
        let path = tmp.join("secrets.json");
        // Use load_with_key(None) to avoid env var dependency
        let mut store = SecretsStore::load_with_key(&path, None).unwrap();

        assert!(store.get_key("openai").is_none());

        store.set_key("openai", "sk-test-key-12345").unwrap();
        assert_eq!(store.get_key("openai"), Some("sk-test-key-12345"));

        // Verify persisted (reload without key — should be plain text)
        let store2 = SecretsStore::load_with_key(&path, None).unwrap();
        assert_eq!(store2.get_key("openai"), Some("sk-test-key-12345"));

        // Remove
        assert!(store.remove_key("openai").unwrap());
        assert!(store.get_key("openai").is_none());
        assert!(!store.remove_key("openai").unwrap()); // already gone

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_masked_key() {
        assert_eq!(
            SecretsStore::masked_key("sk-test-key-12345678"),
            "sk-t...5678"
        );
        assert_eq!(SecretsStore::masked_key("short"), "*****");
    }

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        let master_key = b"test-master-key-very-secret-1234";
        let plaintext = b"hello world, this is secret data";

        let encrypted = encrypt_data(plaintext, master_key).unwrap();
        assert_ne!(encrypted.as_slice(), plaintext);
        assert_eq!(encrypted[0], ENCRYPTED_V1);
        assert!(encrypted.len() > HEADER_LEN);

        let decrypted = decrypt_data(&encrypted, master_key).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn test_encrypt_wrong_key_fails() {
        let master_key = b"correct-key";
        let wrong_key = b"wrong-key!!";
        let plaintext = b"secret data";

        let encrypted = encrypt_data(plaintext, master_key).unwrap();
        let result = decrypt_data(&encrypted, wrong_key);
        assert!(result.is_err());
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains("ALMS_MASTER_KEY"),
            "Error should mention ALMS_MASTER_KEY: {err_msg}"
        );
    }

    #[test]
    fn test_encrypt_truncated_data_fails() {
        let master_key = b"test-key";
        let plaintext = b"data";

        let encrypted = encrypt_data(plaintext, master_key).unwrap();
        // Truncate to less than header size
        let truncated = &encrypted[..10];
        let result = decrypt_data(truncated, master_key);
        assert!(result.is_err());
    }

    #[test]
    fn test_is_plaintext_json() {
        assert!(is_plaintext_json(b"{}"));
        assert!(is_plaintext_json(b"  {\"key\": \"val\"}"));
        assert!(is_plaintext_json(b"\n\t{\"api_keys\":{}}"));
        assert!(!is_plaintext_json(b"\x01random-encrypted-bytes"));
        assert!(!is_plaintext_json(b""));
        assert!(!is_plaintext_json(b"   ")); // whitespace only
    }

    #[test]
    fn test_encrypted_secrets_roundtrip_via_store() {
        let mk = b"test-roundtrip-key-32-chars-long!".to_vec();

        let tmp = std::env::temp_dir().join(format!("alms-secrets-enc-{}", uuid::Uuid::new_v4()));
        let path = tmp.join("secrets.json");

        // Create and save encrypted
        let mut store = SecretsStore::load_with_key(&path, Some(mk.clone())).unwrap();
        store.set_key("openai", "sk-encrypted-test-key").unwrap();
        store.set_key("anthropic", "sk-ant-encrypted-key").unwrap();

        // Verify file is NOT plain text JSON
        let raw = std::fs::read(&path).unwrap();
        assert_eq!(raw[0], ENCRYPTED_V1, "File should start with version byte");
        assert!(
            !is_plaintext_json(&raw),
            "File should not look like plain JSON"
        );

        // Re-load and verify contents
        let store2 = SecretsStore::load_with_key(&path, Some(mk)).unwrap();
        assert_eq!(store2.get_key("openai"), Some("sk-encrypted-test-key"));
        assert_eq!(store2.get_key("anthropic"), Some("sk-ant-encrypted-key"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_migration_plaintext_to_encrypted() {
        let tmp =
            std::env::temp_dir().join(format!("alms-secrets-migrate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let path = tmp.join("secrets.json");

        // Write a plain text secrets file directly
        let plain = SecretsFile {
            api_keys: HashMap::from([("openai".to_string(), "sk-plain-key".to_string())]),
        };
        let json = serde_json::to_string_pretty(&plain).unwrap();
        std::fs::write(&path, &json).unwrap();

        // Verify it's plain text
        assert!(is_plaintext_json(&std::fs::read(&path).unwrap()));

        // Load with master key — should trigger migration
        let mk = b"migration-test-key-long-enough!!".to_vec();
        let store = SecretsStore::load_with_key(&path, Some(mk.clone())).unwrap();
        assert_eq!(store.get_key("openai"), Some("sk-plain-key"));

        // Verify file is now encrypted
        let raw = std::fs::read(&path).unwrap();
        assert_eq!(
            raw[0], ENCRYPTED_V1,
            "File should be encrypted after migration"
        );
        assert!(!is_plaintext_json(&raw));

        // Re-load to confirm encrypted file works
        let store2 = SecretsStore::load_with_key(&path, Some(mk)).unwrap();
        assert_eq!(store2.get_key("openai"), Some("sk-plain-key"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_no_key_encrypted_file_errors() {
        let tmp = std::env::temp_dir().join(format!("alms-secrets-nokey-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let path = tmp.join("secrets.json");

        // Create an encrypted file using the low-level encrypt function directly
        let plain = SecretsFile {
            api_keys: HashMap::from([("openai".to_string(), "sk-test".to_string())]),
        };
        let json = serde_json::to_string_pretty(&plain).unwrap();
        let encrypted = encrypt_data(json.as_bytes(), b"nokey-test-key-is-long-enough!!!").unwrap();
        std::fs::write(&path, &encrypted).unwrap();

        // Try to load without a key — should fail
        let result = SecretsStore::load_with_key(&path, None);
        assert!(result.is_err());
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains(MASTER_KEY_ENV),
            "Error should mention {MASTER_KEY_ENV}: {err_msg}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_no_key_plaintext_fallback() {
        let tmp =
            std::env::temp_dir().join(format!("alms-secrets-nokey-plain-{}", uuid::Uuid::new_v4()));
        let path = tmp.join("secrets.json");

        let mut store = SecretsStore::load_with_key(&path, None).unwrap();
        store.set_key("openai", "sk-plain-fallback").unwrap();

        // Verify file is plain text JSON
        let raw = std::fs::read(&path).unwrap();
        assert!(
            is_plaintext_json(&raw),
            "Without master key, file should be plain text"
        );

        // Verify content
        let content = String::from_utf8(raw).unwrap();
        assert!(content.contains("sk-plain-fallback"));

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_unique_ciphertexts() {
        // Same plaintext encrypted twice should produce different ciphertexts
        // because salt and nonce are random
        let master_key = b"uniqueness-test-key";
        let plaintext = b"same data";

        let enc1 = encrypt_data(plaintext, master_key).unwrap();
        let enc2 = encrypt_data(plaintext, master_key).unwrap();

        assert_ne!(
            enc1, enc2,
            "Two encryptions of the same data should differ (random salt/nonce)"
        );

        // But both should decrypt to the same thing
        let dec1 = decrypt_data(&enc1, master_key).unwrap();
        let dec2 = decrypt_data(&enc2, master_key).unwrap();
        assert_eq!(dec1, dec2);
        assert_eq!(dec1, plaintext);
    }

    #[test]
    fn test_derive_key_deterministic() {
        let master = b"test-master";
        let salt = b"test-salt-that-is-32-bytes-long!";
        let key1 = derive_key(master, salt);
        let key2 = derive_key(master, salt);
        assert_eq!(key1, key2, "Same inputs must produce same derived key");
    }

    #[test]
    fn test_derive_key_differs_by_salt() {
        let master = b"test-master";
        let salt1 = b"salt-aaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let salt2 = b"salt-bbbbbbbbbbbbbbbbbbbbbbbbbbbb";
        let key1 = derive_key(master, salt1);
        let key2 = derive_key(master, salt2);
        assert_ne!(key1, key2, "Different salts must produce different keys");
    }

    #[test]
    fn test_corrupted_ciphertext_fails_gracefully() {
        let master_key = b"corruption-test-key-long-enough!";
        let plaintext = b"sensitive data that must be authenticated";

        let mut encrypted = encrypt_data(plaintext, master_key).unwrap();

        // Flip a byte in the middle of the ciphertext body (past the header).
        // This exercises the GCM authentication tag check specifically —
        // the key is correct, but the ciphertext has been tampered with.
        let flip_idx = HEADER_LEN + (encrypted.len() - HEADER_LEN) / 2;
        encrypted[flip_idx] ^= 0xFF;

        let result = decrypt_data(&encrypted, master_key);
        assert!(
            result.is_err(),
            "Corrupted ciphertext must be rejected by GCM auth tag verification"
        );
        let err_msg = result.unwrap_err().to_string();
        assert!(
            err_msg.contains("ALMS_MASTER_KEY"),
            "Error should hint at key/corruption issue: {err_msg}"
        );
    }

    #[test]
    fn test_resolve_key_no_env_fallback() {
        // resolve_key must NOT fall back to env vars — only secrets store.
        // Set the env var first, then verify resolve_key ignores it.
        let _lock = alms_test_support::process_env::lock();
        let _key = alms_test_support::process_env::VarGuard::set(
            "OPENAI_API_KEY",
            "sk-env-should-be-ignored",
        );

        let store = SecretsStore::empty();
        let result = store.resolve_key("openai");

        assert!(
            result.is_none(),
            "resolve_key must not fall back to env vars, even when OPENAI_API_KEY is set"
        );
    }

    #[test]
    fn test_resolve_key_from_store() {
        let tmp = std::env::temp_dir().join(format!("alms-secrets-{}", uuid::Uuid::new_v4()));
        let path = tmp.join("secrets.json");
        let mut store = SecretsStore::load_with_key(&path, None).unwrap();
        store.set_key("openai", "sk-from-store").unwrap();

        assert_eq!(store.resolve_key("openai"), Some("sk-from-store".into()));
        assert!(store.resolve_key("anthropic").is_none());

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_resolve_key_openai_does_not_fall_back_to_openrouter() {
        // OpenAI and OpenRouter are separate services — no alias fallback.
        let mut store = SecretsStore::empty();
        store.keys.insert("openrouter".into(), "sk-or-key".into());

        assert!(
            store.resolve_key("openai").is_none(),
            "resolve_key('openai') must NOT fall back to openrouter"
        );
    }

    #[test]
    fn test_resolve_key_openrouter_does_not_fall_back_to_openai() {
        // Reverse direction: key stored under "openai", queried as "openrouter".
        let mut store = SecretsStore::empty();
        store.keys.insert("openai".into(), "sk-oai-key".into());

        assert!(
            store.resolve_key("openrouter").is_none(),
            "resolve_key('openrouter') must NOT fall back to openai"
        );
    }

    #[test]
    fn test_resolve_key_each_provider_independent() {
        // When both keys exist, each resolves only its own.
        let mut store = SecretsStore::empty();
        store.keys.insert("openai".into(), "sk-oai".into());
        store.keys.insert("openrouter".into(), "sk-or".into());

        assert_eq!(store.resolve_key("openai"), Some("sk-oai".into()));
        assert_eq!(store.resolve_key("openrouter"), Some("sk-or".into()));
        assert!(store.resolve_key("anthropic").is_none());
    }

    #[test]
    fn test_valid_providers_includes_telegram() {
        assert!(
            VALID_PROVIDERS.contains(&"telegram"),
            "VALID_PROVIDERS must include telegram"
        );
    }

    #[test]
    fn test_key_status_direct() {
        let mut store = SecretsStore::empty();
        store
            .keys
            .insert("openai".into(), "sk-test-key-12345678".into());

        let (configured, masked, source) = store.key_status("openai");
        assert!(configured, "Directly stored key should be configured");
        assert_eq!(masked, Some("sk-t...5678".into()));
        assert_eq!(source, "secrets");
    }

    #[test]
    fn test_key_status_no_alias() {
        // Storing an openrouter key should NOT make openai appear configured.
        let mut store = SecretsStore::empty();
        store
            .keys
            .insert("openrouter".into(), "sk-or-test-key-abcd".into());

        let (configured, masked, source) = store.key_status("openai");
        assert!(!configured, "openai should not be configured");
        assert!(masked.is_none(), "No masked key for unconfigured provider");
        assert_eq!(source, "none");
    }

    #[test]
    fn test_key_status_none() {
        let store = SecretsStore::empty();

        let (configured, masked, source) = store.key_status("anthropic");
        assert!(!configured);
        assert!(masked.is_none());
        assert_eq!(source, "none");
    }

    #[test]
    fn test_key_status_both_direct() {
        // When both openai and openrouter have directly stored keys,
        // each should report source="secrets" independently.
        let mut store = SecretsStore::empty();
        store
            .keys
            .insert("openai".into(), "sk-oai-direct-key-1234".into());
        store
            .keys
            .insert("openrouter".into(), "sk-or-direct-key-5678".into());

        let (configured, masked, source) = store.key_status("openai");
        assert!(configured, "openai should be directly configured");
        assert_eq!(masked, Some("sk-o...1234".into()));
        assert_eq!(source, "secrets");

        let (configured, masked, source) = store.key_status("openrouter");
        assert!(configured, "openrouter should be directly configured");
        assert_eq!(masked, Some("sk-o...5678".into()));
        assert_eq!(source, "secrets");
    }
}
