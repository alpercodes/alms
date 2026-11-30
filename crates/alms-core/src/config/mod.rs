// SPDX-License-Identifier: Apache-2.0

//! Unified configuration for ALMS.
//!
//! Loads config with layered precedence:
//! 1. Compiled defaults
//! 2. Config file (alms.toml)
//! 3. Environment variables (`ALMS_*` prefix)
//!
//! LLM API keys and the global Telegram bot token live in the secrets file,
//! per user outside the project (`~/.config/alms/secrets.json` by default;
//! `[server].secrets_path` or `ALMS_SECRETS_PATH` choose another), written by
//! `alms auth set` or `PUT /auth/keys`. No env var is read for an LLM key
//! unless a provider entry names one in `api_key_env`. An entry can also hold
//! a literal `api_key`, and the store outranks both (`docs/config.md`). The
//! gateway bearer token comes only from `ALMS_AUTH_TOKEN`, and a per-agent
//! Telegram token is stored on the agent record.

mod budget;
mod summary_pair;
mod types;

#[cfg(test)]
mod tests;

pub use budget::{
    TokenBudgetError, ValidationMode, provider_context_window, validate_token_budget,
};
pub use summary_pair::{SummaryPairError, check_summary_pair, normalize_summary_field};
pub use types::{
    AnthropicConfig, AuthScheme, ChannelsConfig, ContextConfig, DEFAULT_AGENT_MAX_TOKENS,
    FsEditConfig, GeminiConfig, LlmConfig, LoggingConfig, OpenAiConfig, ProviderEntry,
    ProviderKind, ProviderQuirks, ReasoningEffort, RunSummaryMode, SecurityConfig, ServerConfig,
    SessionConfig, ShellClassificationMode, ShellEngine, ShellPermissions, ShellSpillConfig,
    ToolOutputTruncateConfig, ToolsConfig, builtin_base_url, provider_requires_api_key,
};
pub use types::{is_known_provider, unknown_provider_message};

use crate::{AlmsError, AlmsResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tracing::{info, warn};

/// Top-level ALMS configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AlmsConfig {
    pub server: ServerConfig,
    pub llm: LlmConfig,
    pub session: SessionConfig,
    pub context: ContextConfig,
    pub tools: ToolsConfig,
    pub channels: ChannelsConfig,
    pub logging: LoggingConfig,
    /// Security knobs the operator sets in `alms.toml` and that are NOT
    /// mutable via `PATCH /settings` (#947). See [`SecurityConfig`] for
    /// the threat model.
    pub security: SecurityConfig,
    /// The config file this configuration was read from, if any: what
    /// [`Self::from_file`] read. Not part of the file format.
    #[serde(skip)]
    pub config_file: Option<PathBuf>,
}

impl Default for AlmsConfig {
    fn default() -> Self {
        let mut llm = LlmConfig::default();
        // Ensure the built-in provider sugar entries are present so that
        // `default() → validate()` (the common short-circuit in tests and
        // CLI fallbacks) passes without requiring the full `load()` path.
        llm.ensure_builtin_providers();
        Self {
            server: ServerConfig::default(),
            llm,
            session: SessionConfig::default(),
            context: ContextConfig::default(),
            tools: ToolsConfig::default(),
            channels: ChannelsConfig::default(),
            logging: LoggingConfig::default(),
            security: SecurityConfig::default(),
            config_file: None,
        }
    }
}

impl AlmsConfig {
    /// Load config with full layered precedence:
    /// defaults -> config file -> env vars
    pub fn load() -> AlmsResult<Self> {
        let mut config = Self::default();

        // Try to load config file
        let config_path = Self::find_config_file();
        if let Some(path) = &config_path {
            let file_config = Self::from_file(path)?;
            config = file_config;
            info!("Loaded config from {}", path.display());
        }

        // Populate built-in provider entries (openai / openrouter / anthropic / gemini)
        // so `llm.providers` always contains them, regardless of whether the
        // user wrote the classic flat form or the new generic form.
        //
        // Order matters: we ensure sugar entries exist BEFORE env overrides so
        // that `apply_env_overrides` can propagate `ALMS_LLM_BASE_URL` /
        // `ALMS_LLM_MODEL` into the resolved provider entry. Without this,
        // env overrides to the sugar providers would land only on the flat
        // `llm.base_url` / `llm.model` fields and be silently discarded by the
        // runtime `From<LlmConfig>` impl, which prefers the entry values.
        config.llm.ensure_builtin_providers();

        // Apply env var overrides
        config.apply_env_overrides();

        // Resolve data_dir to an absolute path so that downstream consumers
        // (db_path(), agents_dir(), shell_exec env) never interpret it
        // relative to a changed cwd. This is the canonical fix for issue #300
        // (stray data/alms.db inside agent workspace directories).
        config.server.data_dir = crate::resolve_to_absolute(Path::new(&config.server.data_dir));

        // Resolve project_root (#945) only when explicitly configured. An
        // empty value defers resolution to runtime so a fresh `Default` does
        // not silently pin a stale cwd into the config.
        if !config.server.project_root.is_empty() {
            config.server.project_root =
                crate::resolve_to_absolute(Path::new(&config.server.project_root));
        }

        // Check for legacy ./data directory and warn about migration.
        config.warn_legacy_data_dir();

        // Normalize episodic memory settings (soft corrections with warnings)
        config.context.normalize_episodic();
        config.llm.normalize_models();

        // Validate
        config.validate()?;

        Ok(config)
    }

    /// Load config, exiting if a config file exists but can't be used (#924).
    ///
    /// This is the path the gateway entrypoint (`alms gateway`) uses.
    ///
    /// - **No config file:** compiled defaults plus env overrides. This is the
    ///   genuine bootstrapping case (first run, fresh install).
    /// - **A file that can't be read or parsed, or that fails `validate()`:**
    ///   **fatal**. The process exits non-zero, and stderr names the file and
    ///   the problem. A single typo must not swap the whole file for defaults:
    ///   that would drop `shell_policy` and `[security]`, send runs to the
    ///   default provider and open a different database. The recovery is on
    ///   the operator (fix the config), not the daemon (drop the config and
    ///   pretend nothing happened).
    ///
    /// Env overrides can also fail `validate()`, with or without a file.
    ///
    /// Use this whenever the validation invariant must hold (gateway boot,
    /// scheduler, anything that drives runs). It also resolves `data_dir` to an
    /// absolute path.
    ///
    /// **Behaviour scope (#924 follow-up).** This entry-point is shared
    /// across the gateway boot path *and* every CLI subcommand that goes
    /// through `helpers::open_db_with_config()` (`alms agent ...`,
    /// `alms session ...`, `alms job list` / `alms job show`,
    /// `alms run create --agent`, plus `alms auth`). A config file that can't
    /// be read or parsed, or a validation failure, therefore aborts the
    /// process for those CLI commands too, not just `alms gateway`. This is the
    /// intended shape — discarding the operator's intent silently would
    /// be just as wrong on a CLI invocation as on daemon boot — but it
    /// is wider than the issue title suggests. Commands that never use the
    /// config (`alms health`, `alms dashboard`, `alms completions`) don't call
    /// this, so a broken file doesn't stop them.
    ///
    /// Calls `std::process::exit(1)` on failure. The fallible
    /// shape lives in [`Self::load_or_default_fallible`] for unit
    /// testing.
    pub fn load_or_default() -> Self {
        match Self::load_or_default_fallible() {
            Ok(cfg) => cfg,
            Err(e) => {
                // `e` already starts with "Invalid configuration:".
                eprintln!("Error: {e}");
                // Name the file this load used: a validation error does not,
                // and it may be the home config rather than `./alms.toml`.
                let fix = match Self::find_config_file() {
                    Some(path) => format!(
                        "Fix it in {} or in the ALMS_* environment variable that sets it",
                        path.display()
                    ),
                    None => "No config file was found, so fix the ALMS_* environment \
                             variable that sets it"
                        .to_string(),
                };
                eprintln!(
                    "ALMS will not run with this configuration. {fix}, then run the command again."
                );
                std::process::exit(1);
            }
        }
    }

    /// Inner of [`Self::load_or_default`] — same semantics, but returns
    /// the error instead of exiting the process. Exposed for unit testing
    /// the fail-fast contract from #924.
    ///
    /// Contract:
    /// - No config file: `Ok(default-shaped config)`.
    /// - File-load failures (IO, TOML parse) and validation failures: returns
    ///   `Err(InvalidConfig(...))`. The process-exit wrapper turns this into a
    ///   non-zero exit with a helpful stderr message.
    pub fn load_or_default_fallible() -> AlmsResult<Self> {
        // Step 1: read + parse the config file, or use defaults when there
        // is none. A file that exists but can't be used is an error. The
        // eventual `validate()` call below still applies; defaults are
        // guaranteed to pass validation, but env-var overrides could still
        // produce an invalid config that fails the fail-fast check.
        let mut config = match Self::find_config_file() {
            Some(path) => {
                let config = Self::from_file(&path)?;
                info!("Loaded config from {}", path.display());
                config
            }
            None => Self::default(),
        };

        // Step 2: layer env overrides + provider sugar + path resolution +
        // soft normalisations. Mirrors `load()` so the two paths produce
        // structurally identical configs.
        config.llm.ensure_builtin_providers();
        config.apply_env_overrides();
        config.server.data_dir = crate::resolve_to_absolute(Path::new(&config.server.data_dir));
        // Resolve project_root (#945) only when the field is non-empty —
        // an empty value means "fall back to current_dir at the moment a
        // gateway / runtime asks". Pre-resolving an empty value here would
        // pin a stale cwd onto the config, which is exactly the behaviour
        // we want `resolved_project_root()` to side-step.
        if !config.server.project_root.is_empty() {
            config.server.project_root =
                crate::resolve_to_absolute(Path::new(&config.server.project_root));
        }
        config.warn_legacy_data_dir();
        config.context.normalize_episodic();
        config.llm.normalize_models();

        // Step 3: fail-fast on validation errors (#924). A
        // hand-edited `alms.toml` (or an env-var override) that
        // violates an invariant must NOT be silently replaced with
        // defaults — the operator's intent is then discarded and runs
        // proceed against the wrong config. Propagate the error so the
        // wrapper can exit non-zero with a helpful message.
        config.validate()?;

        Ok(config)
    }

    /// Load from a specific file path
    pub fn from_file(path: &Path) -> AlmsResult<Self> {
        let content = std::fs::read_to_string(path).map_err(|e| {
            AlmsError::InvalidConfig(format!("cannot read {}: {}", path.display(), e))
        })?;

        let mut config: Self = toml::from_str(&content).map_err(|e| {
            AlmsError::InvalidConfig(format!("cannot parse {}: {}", path.display(), e))
        })?;
        config.config_file = Some(std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf()));

        Ok(config)
    }

    /// Every place a config file is looked for, in lookup order:
    /// `./alms.toml`, then `~/.config/alms/config.toml`. A file created at
    /// either is read at the next start, so the gateway keeps the file tools
    /// away from both, not only from the one in use.
    pub fn config_file_candidates() -> Vec<PathBuf> {
        let local = std::path::absolute("alms.toml").unwrap_or_else(|_| PathBuf::from("alms.toml"));
        std::iter::once(local)
            .chain(user_config_dir().map(|dir| dir.join("config.toml")))
            .collect()
    }

    /// Find config file in standard locations
    fn find_config_file() -> Option<PathBuf> {
        // Presence, not usability: `exists()` follows symlinks, so a dangling
        // link would count as absent and fall through to defaults or the next
        // location. `from_file` then reports a present file it can't read.
        // A lookup denied by permissions still counts as absent.
        let present = |p: &Path| std::fs::symlink_metadata(p).is_ok();

        // 1. Current directory. Absolute, so every message names the full
        //    path even when the working directory isn't obvious.
        let local = std::path::absolute("alms.toml").unwrap_or_else(|_| PathBuf::from("alms.toml"));
        if present(&local) {
            return Some(local);
        }

        // 2. Home config directory
        if let Some(dir) = user_config_dir() {
            let home_config = dir.join("config.toml");
            if present(&home_config) {
                return Some(home_config);
            }
        }

        None
    }

    /// Apply environment variable overrides.
    ///
    /// The one secret read here is the gateway bearer token (`ALMS_AUTH_TOKEN`).
    /// LLM API keys and Telegram tokens are not read here; the module docs say
    /// where they come from.
    ///
    /// Callers must invoke [`LlmConfig::ensure_builtin_providers`] before
    /// this method so that sugar provider entries (`openai`, `openrouter`,
    /// `anthropic`, `gemini`) exist in `llm.providers`. When `ALMS_LLM_BASE_URL` or
    /// `ALMS_LLM_MODEL` is set, the override is propagated into the
    /// resolved provider entry as well as the flat `llm.base_url` /
    /// `llm.model` fields; the runtime `From<LlmConfig>` impl prefers the
    /// entry values, so propagation is required for env overrides to win
    /// end-to-end.
    pub fn apply_env_overrides(&mut self) {
        // LLM settings (non-secret only)
        if let Ok(provider) = std::env::var("ALMS_LLM_PROVIDER") {
            self.llm.provider = provider.to_lowercase();
        }
        // NOTE: API key is NOT loaded from env vars. Use `alms auth set`.
        if let Ok(url) =
            std::env::var("ALMS_LLM_BASE_URL").or_else(|_| std::env::var("LLM_BASE_URL"))
        {
            self.llm.base_url = url.clone();
            // Also propagate to the resolved provider entry so the runtime
            // `From` impl (which prefers entry values) honours the override.
            if let Some(entry) = self.llm.providers.get_mut(&self.llm.provider) {
                entry.base_url = url;
            }
        }
        // #126: a blank value is "not set", so the next source is tried, and
        // alms.toml keeps its model if neither has one.
        let non_blank = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        if let Some(model) = non_blank("ALMS_LLM_MODEL").or_else(|| non_blank("DEFAULT_MODEL")) {
            let model = model.trim();
            self.llm.model = model.to_string();
            // Same propagation rationale as `base_url` above.
            if let Some(entry) = self.llm.providers.get_mut(&self.llm.provider) {
                entry.model = Some(model.to_string());
            }
        }
        if let Ok(val) = std::env::var("ALMS_LLM_MOCK") {
            self.llm.mock = matches!(val.to_lowercase().as_str(), "1" | "true" | "yes");
        }
        if let Ok(val) = std::env::var("ALMS_LLM_STREAM_CHUNK_TIMEOUT")
            && let Ok(n) = val.parse()
        {
            self.llm.stream_chunk_timeout_secs = n;
        }

        // Server settings
        if let Ok(bind) = std::env::var("ALMS_BIND") {
            self.server.bind = bind;
        }
        if let Ok(data_dir) = std::env::var("ALMS_DATA_DIR") {
            self.server.data_dir = data_dir;
        }
        if let Ok(path) = std::env::var(crate::secrets::SECRETS_PATH_ENV)
            && !path.trim().is_empty()
        {
            self.server.secrets_path = path;
        }
        // Project root (#945) — the workspace v2 sandbox boundary.
        // Stored as the raw string here; the gateway resolves it to an
        // absolute path via `ServerConfig::resolved_project_root`. CLI
        // `--project <path>` overrides by writing into this same field
        // before `serve_with_config` runs.
        if let Ok(project_root) = std::env::var("ALMS_PROJECT_ROOT") {
            self.server.project_root = project_root;
        }
        if let Ok(token) = std::env::var("ALMS_AUTH_TOKEN") {
            self.server.auth_token = Some(token);
        }

        // NOTE: Telegram token is NOT loaded from env vars. Use `alms auth set telegram <token>`.

        // Tools / sandbox settings
        if let Ok(val) = std::env::var("ALMS_SANDBOX_ROOT") {
            self.tools.sandbox_root = val;
        }
        if let Ok(val) = std::env::var("ALMS_SHELL_POLICY") {
            self.tools.shell_policy = val;
        }
        if let Ok(val) = std::env::var("ALMS_SHELL_CLASSIFICATION_MODE") {
            match val.to_ascii_lowercase().as_str() {
                "off" => self.tools.shell_classification_mode = types::ShellClassificationMode::Off,
                "warn" => {
                    self.tools.shell_classification_mode = types::ShellClassificationMode::Warn
                }
                "block_destructive" => {
                    self.tools.shell_classification_mode =
                        types::ShellClassificationMode::BlockDestructive
                }
                "strict" => {
                    self.tools.shell_classification_mode = types::ShellClassificationMode::Strict
                }
                other => warn!(
                    value = %other,
                    "Ignoring ALMS_SHELL_CLASSIFICATION_MODE: expected off|warn|block_destructive|strict"
                ),
            }
        }

        // Context settings
        if let Ok(val) = std::env::var("ALMS_CONTEXT_STRATEGY") {
            self.context.strategy = val;
        }
        if let Ok(val) = std::env::var("ALMS_MAX_INPUT_TOKENS")
            && let Ok(n) = val.parse()
        {
            self.context.max_input_tokens = n;
        }
        if let Ok(val) = std::env::var("ALMS_RUN_SUMMARY_MODE") {
            // FromStr always succeeds — unrecognized values become Unknown,
            // which normalize_episodic() will convert to Llm with a warning.
            self.context.run_summary_mode = val.parse().unwrap_or_default();
        }
        if let Ok(val) = std::env::var("ALMS_RUN_SUMMARY_BUDGET")
            && let Ok(n) = val.parse()
        {
            self.context.run_summary_budget = n;
        }
        if let Ok(val) = std::env::var("ALMS_SUMMARY_MAX_TOKENS")
            && let Ok(n) = val.parse()
        {
            self.context.summary_max_tokens = n;
        }

        // Logging settings
        if let Ok(val) = std::env::var("ALMS_LOG_FILE_ENABLED") {
            self.logging.file_enabled = matches!(val.to_lowercase().as_str(), "1" | "true" | "yes");
        }
        if let Ok(val) = std::env::var("ALMS_LOG_DIR") {
            self.logging.log_dir = Some(val);
        }
        if let Ok(val) = std::env::var("ALMS_LOG_FILE_LEVEL") {
            self.logging.file_level = val;
        }
        if let Ok(val) = std::env::var("ALMS_LOG_ROTATION") {
            self.logging.rotation = val;
        }
    }

    /// Validate config. Returns error on invalid values.
    pub fn validate(&self) -> AlmsResult<()> {
        // LLM validation. Suppress the warning when the selected provider
        // entry declares `api_key_env` or an inline `api_key` — those paths
        // resolve the key at request time, so a missing `llm.api_key` isn't
        // the user's problem (see PR #770 review feedback).
        let entry_has_key_source = self
            .llm
            .providers
            .get(&self.llm.provider)
            .is_some_and(|e| e.api_key_env.is_some() || e.api_key.is_some());
        if !self.llm.mock && self.llm.api_key.is_none() && !entry_has_key_source {
            warn!(
                "No LLM API key configured. Run `alms auth set <provider> <key>` to store a key, or enable mock mode with ALMS_LLM_MOCK=1"
            );
        }

        // Provider must either match a built-in sugar name or be declared
        // as an entry in `[llm.providers.<name>]`. `ensure_builtin_providers`
        // guarantees the sugar names are always present in the map, so a
        // single lookup is sufficient.
        if !self.llm.mock && !self.llm.providers.contains_key(&self.llm.provider) {
            let mut known: Vec<&str> = self.llm.providers.keys().map(|s| s.as_str()).collect();
            known.sort();
            return Err(AlmsError::InvalidConfig(format!(
                "llm.provider '{}' is not defined — add a `[llm.providers.{}]` entry \
                 to alms.toml. Known providers: {:?}",
                self.llm.provider, self.llm.provider, known
            )));
        }

        // Provider entries must have a non-empty base_url.
        for (name, entry) in &self.llm.providers {
            if entry.base_url.is_empty() {
                return Err(AlmsError::InvalidConfig(format!(
                    "llm.providers.{name} is missing a base_url"
                )));
            }
        }

        if self.llm.timeout_secs == 0 {
            return Err(AlmsError::InvalidConfig(
                "llm.timeout_secs must be > 0".into(),
            ));
        }

        if self.llm.stream_chunk_timeout_secs == 0 {
            return Err(AlmsError::InvalidConfig(
                "llm.stream_chunk_timeout_secs must be > 0".into(),
            ));
        }

        // Context validation. #869: `compact` is the new canonical strategy
        // name; `sliding-summary` is accepted as a back-compat alias and
        // rewritten to `compact` by the `ContextConfig::Deserialize` impl
        // and `normalize_episodic`. Both are listed here so a hand-edited
        // `alms.toml` whose strategy bypasses both rewrite paths still
        // validates cleanly.
        let valid_strategies = ["compact", "sliding-summary", "full", "truncate"];
        if !valid_strategies.contains(&self.context.strategy.as_str()) {
            return Err(AlmsError::InvalidConfig(format!(
                "context.strategy must be one of {:?}, got '{}'",
                valid_strategies, self.context.strategy
            )));
        }

        if self.context.max_input_tokens == 0 {
            return Err(AlmsError::InvalidConfig(
                "context.max_input_tokens must be > 0".into(),
            ));
        }
        // #869: `recent_window > 0` check is gone — the field is gone too.
        // The two `compact_*` knobs are bounded by `normalize_episodic`'s
        // soft clamps; no hard validate-time check is needed.

        // Pair-only validation for `[context].summary_provider` /
        // `[context].summary_model` (#877). The PATCH layer and the
        // per-agent CRUD path already reject asymmetric inputs, but a
        // hand-edited `alms.toml` can land the daemon in that shape
        // without going through either. Validate at config-load time so
        // the daemon refuses to start rather than silently shipping a
        // half-configured summary path. The rule itself is
        // `check_summary_pair`; the deserializer has already mapped the
        // `""` clear sentinel to `None`.
        if let Err(e) = check_summary_pair(
            self.context.summary_provider.as_deref(),
            self.context.summary_model.as_deref(),
        ) {
            return Err(AlmsError::InvalidConfig(format!(
                "[context] {e} — the summary wire-model namespace is independent of the \
                 agent's primary provider, so a half-set pair cannot be resolved; remove \
                 both to fall through to the agent's primary provider/model"
            )));
        }

        // Cross-section validation: session storage must hold at least one
        // full context window, otherwise the ContextBuilder could request more
        // tokens than the session retains.
        if self.session.max_context_tokens < self.context.max_input_tokens {
            return Err(AlmsError::InvalidConfig(format!(
                "session.max_context_tokens ({}) must be >= context.max_input_tokens ({}) — \
                 the session storage limit must be at least as large as the LLM context window budget",
                self.session.max_context_tokens, self.context.max_input_tokens
            )));
        }

        // Tools validation
        if self.tools.timeout_secs == 0 {
            return Err(AlmsError::InvalidConfig(
                "tools.timeout_secs must be > 0".into(),
            ));
        }

        let valid_policies = ["sandboxed", "unrestricted"];
        if !valid_policies.contains(&self.tools.shell_policy.as_str()) {
            return Err(AlmsError::InvalidConfig(format!(
                "tools.shell_policy must be one of {:?}, got '{}'",
                valid_policies, self.tools.shell_policy
            )));
        }

        // Logging validation
        let valid_rotations = ["daily", "hourly", "never"];
        if !valid_rotations.contains(&self.logging.rotation.as_str()) {
            return Err(AlmsError::InvalidConfig(format!(
                "logging.rotation must be one of {:?}, got '{}'",
                valid_rotations, self.logging.rotation
            )));
        }

        let valid_levels = ["trace", "debug", "info", "warn", "error"];
        if !valid_levels.contains(&self.logging.file_level.as_str()) {
            return Err(AlmsError::InvalidConfig(format!(
                "logging.file_level must be one of {:?}, got '{}'",
                valid_levels, self.logging.file_level
            )));
        }

        // Security validation (#947). Empty / whitespace-only entries in
        // `allow_full_os_access` are caught here so a hand-edited TOML
        // can't accidentally widen the blast radius of every unnamed
        // agent (`SecurityConfig::is_full_os_access_agent` already
        // shortcircuits on empty input, but rejecting at load time
        // surfaces the operator error explicitly rather than silently
        // discarding the broken entry).
        for (idx, name) in self.security.allow_full_os_access.iter().enumerate() {
            if name.trim().is_empty() {
                return Err(AlmsError::InvalidConfig(format!(
                    "security.allow_full_os_access[{idx}] is empty — every entry must \
                     name a registered agent. Remove the empty string or replace it \
                     with the agent's name."
                )));
            }
        }

        // Token-budget cross-validation against the provider's published
        // context window (#919). Pre-#919 a misconfigured budget surfaced
        // as an opaque downstream 4xx mid-run; this catches it at load
        // time using the runtime's default `agent.max_tokens` as the
        // output reservation. Per-agent overrides are re-validated at
        // run-create time in the gateway.
        //
        // Skipped for `mock = true` since the mock client does not enforce
        // a real provider's cap.
        if !self.llm.mock {
            self.validate_token_budget()?;
        }

        Ok(())
    }

    /// Cross-validate `[context].max_input_tokens + DEFAULT_AGENT_MAX_TOKENS`
    /// against the published context window for the configured
    /// `(llm.provider, llm.model)` pair (#919).
    ///
    /// At config-load time the per-agent `max_tokens` override is unknown
    /// (it lives in [`crate::registry::AgentRecord`] and only flows in at
    /// run-create time), so the load-time check uses the runtime's default
    /// of 32K. The gateway re-runs the same validator at per-run
    /// model-resolve time with the resolved per-agent value so a `PUT
    /// /agents/{id}` that lowers `max_tokens` below the load-time default
    /// is still caught downstream.
    ///
    /// Returns `Ok(())` when:
    /// - the table has no entry for the `(provider, model)` pair (we don't
    ///   know the cap → can't enforce without false positives), OR
    /// - the sum fits the published cap, OR
    /// - the operator opted out via `ALMS_LLM_BUDGET_VALIDATION=warn`
    ///   (warn-logged at `target = "alms.config"` and accepted).
    ///
    /// Returns `Err(AlmsError::InvalidConfig)` only when strict mode is
    /// active AND the table-known cap is exceeded.
    fn validate_token_budget(&self) -> AlmsResult<()> {
        // Resolve the effective model the same way the runtime adapter
        // does: prefer the resolved provider entry's `model` override,
        // fall through to the flat `llm.model`. Mirrors the precedence
        // baked into `From<LlmConfig> for runtime::LlmConfig`.
        let effective_model = self
            .llm
            .resolved_provider()
            .and_then(|e| e.model.as_deref())
            .unwrap_or(self.llm.model.as_str());

        match budget::validate_token_budget(
            &self.llm.provider,
            effective_model,
            self.context.max_input_tokens,
            types::DEFAULT_AGENT_MAX_TOKENS,
        ) {
            Ok(()) => Ok(()),
            Err(err) => match budget::ValidationMode::from_env() {
                budget::ValidationMode::Strict => Err(AlmsError::InvalidConfig(err.message())),
                budget::ValidationMode::Warn => {
                    warn!(
                        target: "alms.config",
                        provider = %err.provider,
                        model = %err.model,
                        max_input_tokens = err.max_input_tokens,
                        max_tokens = err.max_tokens,
                        effective_total = err.effective_total,
                        provider_cap = err.provider_cap,
                        "{}",
                        err.message()
                    );
                    Ok(())
                }
            },
        }
    }

    /// Warn if a legacy `./data` directory exists but the new `.alms/`
    /// directory does not. This helps users who upgrade from older versions
    /// discover that the default data directory has changed.
    ///
    /// Does not auto-migrate — too risky. Just logs a warning.
    fn warn_legacy_data_dir(&self) {
        // Only warn when the default `.alms` directory is in use (not a
        // custom ALMS_DATA_DIR override). We check the *raw* default value
        // before absolute-path resolution.
        let data_path = Path::new(&self.server.data_dir);

        // The data_dir has already been resolved to an absolute path at
        // this point, so check whether it ends with `.alms`.
        let is_default = data_path.file_name().is_some_and(|name| name == ".alms");

        if !is_default {
            return;
        }

        // Check for legacy ./data in the parent directory (the workspace root).
        if let Some(parent) = data_path.parent() {
            let legacy_dir = parent.join("data");
            if legacy_dir.is_dir() && !data_path.is_dir() {
                warn!(
                    legacy = %legacy_dir.display(),
                    current = %data_path.display(),
                    "Found legacy data directory. The default data directory has \
                     changed from ./data to ./.alms. To migrate, run: \
                     mv {} {}",
                    legacy_dir.display(),
                    data_path.display(),
                );
            }
        }
    }

    /// Ensure the data directory exists, creating it if necessary.
    ///
    /// Logs a message when a new `.alms/` directory is created (first run),
    /// similar to how `git init` reports creating `.git/`.
    pub fn ensure_data_dir(&self) {
        let data_path = Path::new(&self.server.data_dir);
        let already_exists = data_path.is_dir();

        if let Err(e) = std::fs::create_dir_all(data_path) {
            warn!(
                path = %data_path.display(),
                error = %e,
                "Could not create data directory"
            );
            return;
        }

        if !already_exists {
            info!(
                path = %data_path.display(),
                "Initialized ALMS data directory"
            );
        }
    }

    /// Check for deprecated API key environment variables and log warnings.
    ///
    /// Should be called at startup (e.g. in `main.rs`). Detects env vars that
    /// were previously used to configure secrets and warns the user to migrate
    /// to `alms auth set`.
    ///
    /// A var a provider entry names in `api_key_env` gets no warning: naming it is
    /// the operator's choice. It can still go unread, for example when a stored key
    /// outranks it (`docs/config.md`).
    pub fn warn_deprecated_secret_env_vars(&self) {
        let mut deprecated = crate::secrets::SecretsStore::detect_deprecated_env_keys();
        deprecated.retain(|(var, _)| {
            !self
                .llm
                .providers
                .values()
                .any(|entry| entry.api_key_env.as_deref() == Some(*var))
        });
        if deprecated.is_empty() {
            return;
        }
        for (var, provider) in &deprecated {
            warn!(
                env_var = %var,
                provider = %provider,
                "API key env var detected but IGNORED for security. \
                 Migrate to: alms auth set {provider} <key>"
            );
        }
        warn!(
            "An LLM key env var is read only if a provider entry names it in `api_key_env`; \
             the Telegram bot token is never read from TELEGRAM_BOT_TOKEN. Store keys securely \
             with `alms auth set <provider> <key>` (encrypted with ALMS_MASTER_KEY)."
        );
    }
}

/// The per-user ALMS config directory, `~/.config/alms`, on every platform:
/// `alms.toml`'s home fallback (`config.toml`) and, since v0.2.4, the
/// default secrets file live here. `None` when neither `HOME` nor
/// `USERPROFILE` is set.
pub fn user_config_dir() -> Option<PathBuf> {
    dirs_path().map(|home| home.join(".config").join("alms"))
}

/// Get home directory path (cross-platform): `HOME`, else `USERPROFILE`.
///
/// An empty or relative value is ignored. A relative "home" would resolve
/// against the working directory, which is the project root, and so put the
/// per-user secrets file inside the project.
pub(crate) fn dirs_path() -> Option<PathBuf> {
    ["HOME", "USERPROFILE"]
        .into_iter()
        .filter_map(std::env::var_os)
        .map(PathBuf::from)
        .find(|path| path.is_absolute())
}

/// Expand a leading `~` (alone, or followed by a path separator) to the home
/// directory. Anything else, including `~user`, is returned unchanged, as is
/// everything when there is no usable home directory.
pub fn expand_tilde(path: &str) -> PathBuf {
    let rest = if path == "~" {
        Some("")
    } else {
        path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\"))
    };
    match (rest, dirs_path()) {
        (Some(""), Some(home)) => home,
        (Some(rest), Some(home)) => home.join(rest),
        _ => PathBuf::from(path),
    }
}
