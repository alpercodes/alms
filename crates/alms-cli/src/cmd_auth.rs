// SPDX-License-Identifier: Apache-2.0

//! CLI commands for managing API key credentials.
//!
//! ```text
//! alms auth set <provider>       — set API key (prompts on stdin)
//! alms auth list                 — list providers with keys (masked)
//! alms auth remove <provider>    — remove a stored key
//! ```
//!
//! Omitting the key argument reads it from stdin, which keeps it out of
//! `argv` — so out of `ps` output and shell history. That is the only
//! property claimed: the prompt does **not** suppress terminal echo, so
//! the key is visible as it is typed.
//!
//! # Where a key change lands (#145)
//!
//! A gateway loads its secrets file (per user,
//! `~/.config/alms/secrets.json` by default) **once, at boot** and every key
//! lookup afterwards reads that in-memory store. So a `set` that only
//! writes the file leaves an already-running daemon unaware of a key the
//! operator can plainly see on disk, and the next run still fails to
//! authenticate — a failure that looks like success.
//!
//! `set` and `remove` therefore probe `GET /health` first ([`route_key_change`]):
//! when a gateway answers, the change goes over HTTP to *that process*
//! instead of to the file. Nothing is lost by not writing the file
//! ourselves — the handler's `SecretsStore::set_key` persists to the
//! daemon's own secrets file, so the change still survives a restart —
//! and writing both would mean two processes writing one file, where the
//! daemon's next save (it writes its whole map) decides the outcome.
//!
//! Both commands write their result to a caller-supplied sink rather than
//! to `println!`, so the `--json` body — including the `target` field a
//! script reads to tell a live change from a file write — is asserted by
//! tests rather than merely exercised. `list` is untouched by #145 and
//! still prints directly.
//!
//! # Which file (#170)
//!
//! The file these commands read and write is [`secrets_file`], the same one
//! a gateway started with the same configuration loads: both resolve it
//! with `alms_core::secrets::resolve_secrets_location` from the same
//! inputs. Before #170 this module used `{data_dir}/secrets.json` while the
//! gateway used the database's directory, and `ALMS_DB_PATH` split them.
//! Since v0.2.4 the default is per user, outside the project
//! (`ALMS_SECRETS_PATH` or `[server].secrets_path` choose another), and a
//! pre-v0.2.4 file beside the database is still used while it is the only
//! one; every command then says how to move it.

use crate::helpers::{GatewayProbe, api_delete_json, api_put, probe_gateway};
use alms_core::AlmsConfig;
use alms_core::secrets::{SecretsStore, VALID_PROVIDERS};
use clap::Subcommand;
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Subcommand, Debug)]
pub(crate) enum AuthCommands {
    /// Set an API key for a provider
    Set {
        #[arg(help = set_provider_help())]
        provider: String,
        /// API key (if omitted, reads from stdin)
        key: Option<String>,
    },
    /// List providers with stored keys
    List,
    /// Remove a stored API key
    Remove {
        /// Provider name to remove
        provider: String,
    },
}

/// Where a key change made by `set` / `remove` should land.
#[derive(Debug, PartialEq, Eq)]
enum KeyTarget {
    /// A gateway answered `/health` — send the change to that process so
    /// it takes effect on the next run (the `telegram` token at its next
    /// restart; see [`running_gateway_outcome`]). It persists the change
    /// itself.
    RunningGateway,
    /// Write the secrets file directly. `warning` is set when *something*
    /// answered at the URL but not healthily: it may or may not be an ALMS
    /// gateway, so the file write stands, and the operator is told that a
    /// gateway there would need a restart.
    SecretsFile { warning: Option<String> },
}

impl KeyTarget {
    /// The `target` field of `--json` output.
    fn label(&self) -> &'static str {
        match self {
            KeyTarget::RunningGateway => "gateway",
            KeyTarget::SecretsFile { .. } => "secrets_file",
        }
    }
}

/// Decide where a key change goes from the outcome of the `/health` probe.
///
/// Split out from the commands so the routing rule is testable without a
/// socket; `probe_gateway` (shared with `alms dashboard`) is what turns a
/// URL into the [`GatewayProbe`] fed in here.
fn route_key_change(probe: GatewayProbe, url: &str) -> KeyTarget {
    match probe {
        GatewayProbe::Healthy => KeyTarget::RunningGateway,
        GatewayProbe::Unhealthy(status) => KeyTarget::SecretsFile {
            warning: Some(format!(
                "Warning: {url}/health returned HTTP {status} — wrote the secrets file rather \
                 than asking the gateway. If a gateway is running there, restart it to pick \
                 this up."
            )),
        },
        GatewayProbe::Unreachable(_) => KeyTarget::SecretsFile { warning: None },
    }
}

/// What a change a running gateway accepted does there, for the human
/// output of `set` and `remove`.
///
/// Every run re-resolves an LLM provider's key from the gateway's live
/// secrets store, so a change to one applies from the next run. The
/// `telegram` bot token is the exception: the gateway reads it once, when
/// it starts its Telegram channel, so a change to it is persisted but
/// reaches the channel only at the next restart (Tim S1 on #194).
fn running_gateway_outcome(provider: &str, url: &str) -> String {
    if provider == "telegram" {
        format!(
            "sent to the gateway at {url}. Restart the gateway to apply it: it reads the \
             Telegram bot token once, when it starts its Telegram channel."
        )
    } else {
        format!("applied to the gateway at {url}, no restart needed.")
    }
}

/// The secrets file `alms auth` reads and writes for `config`.
///
/// `main` resolves it here, and the #170 parity test compares it with the
/// file a gateway built from the same config loads. It is
/// [`ServerConfig::resolved_secrets_path`](alms_core::config::ServerConfig::resolved_secrets_path).
pub(crate) fn secrets_file(config: &AlmsConfig) -> PathBuf {
    config.server.resolved_secrets_path()
}

/// Run one `alms auth` subcommand against `secrets_path` (from
/// [`secrets_file`]), then print what the gateway would log about the
/// secrets files at boot: a pre-v0.2.4 file still in use, or one that is
/// not read.
///
/// The notice comes *after* the command, whether it succeeded or not, so it
/// describes the files as the command left them. Printed first, it told an
/// operator with only the old file to `mv` it into place, and then `set`
/// created the canonical file: the `mv` would have overwritten the key just
/// set (Tim B1 on #188).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run(
    cmd: AuthCommands,
    json: bool,
    url: &str,
    config: &AlmsConfig,
    secrets_path: &Path,
    client: &reqwest::Client,
    out: &mut dyn Write,
    err: &mut dyn Write,
) -> anyhow::Result<()> {
    let result = match cmd {
        AuthCommands::Set { provider, key } => {
            auth_set(client, url, secrets_path, &provider, key, json, out).await
        }
        AuthCommands::List => auth_list(secrets_path, json),
        AuthCommands::Remove { provider } => {
            auth_remove(client, url, secrets_path, &provider, json, out).await
        }
    };
    print_secrets_notices(config, err);
    result
}

/// Print the [`alms_core::secrets::SecretsNotice`]s for `config`, the ones a gateway
/// logs at boot, on every `alms auth` command until the operator acts on
/// them. Nothing is moved or merged here; see
/// [`alms_core::secrets::resolve_secrets_location`] for why.
///
/// Resolved afresh, after the command, so it describes the files as the
/// command left them.
fn print_secrets_notices(config: &AlmsConfig, err: &mut dyn Write) {
    for notice in config.server.secrets_location().notices {
        let _ = writeln!(err, "Warning: {}", notice.message());
    }
}

/// Refusing to fall back to the file after a running gateway rejects the
/// change: writing it then would restore exactly the silent failure #145
/// is about.
///
/// Names `secrets_path`, the file this command would have written. #168 left
/// the path out because the CLI and the gateway resolved the file from
/// different inputs, which `ALMS_DB_PATH` could split (Tim S1 on #168). Both
/// now use one resolver (#170), so the path printed is the
/// one a gateway started with this same configuration reads. The message
/// says "this same configuration" on purpose: the gateway at `url` may have
/// been started from somewhere else.
fn gateway_refused(url: &str, err: &anyhow::Error, secrets_path: &Path) -> anyhow::Error {
    anyhow::anyhow!(
        "The gateway at {url} rejected the change: {err}\n\
         Nothing was written to {path}: a gateway reads its secrets file once, at boot, so \
         writing that file now would look like success and change nothing while this one runs.\n\
         Set ALMS_AUTH_TOKEN if the gateway requires a token, or stop the gateway and run this \
         again to write {path}, the file a gateway started with this same configuration reads.",
        path = secrets_path.display()
    )
}

/// `alms auth set --help` text for `<PROVIDER>`, built from the list
/// `reject_unknown_provider` checks so the two cannot disagree.
fn set_provider_help() -> String {
    format!("Provider name: {}", VALID_PROVIDERS.join(", "))
}

fn reject_unknown_provider(provider: &str) -> anyhow::Result<()> {
    if !VALID_PROVIDERS.contains(&provider) {
        anyhow::bail!(
            "Unknown provider '{}'. Must be one of: {}",
            provider,
            VALID_PROVIDERS.join(", ")
        );
    }
    Ok(())
}

pub(crate) async fn auth_set(
    client: &reqwest::Client,
    url: &str,
    secrets_path: &Path,
    provider: &str,
    key: Option<String>,
    json: bool,
    out: &mut dyn Write,
) -> anyhow::Result<()> {
    reject_unknown_provider(provider)?;

    let key = match key {
        Some(k) => k,
        None => {
            // Read from stdin (one line). Prompted before the probe so the
            // 3s health deadline never sits between the operator and the
            // prompt.
            eprint!("Enter API key for {}: ", provider);
            let mut line = String::new();
            std::io::stdin().read_line(&mut line)?;
            line.trim().to_string()
        }
    };

    if key.is_empty() {
        anyhow::bail!("API key cannot be empty");
    }

    let masked = SecretsStore::masked_key(&key);
    let target = route_key_change(probe_gateway(client, url).await, url);

    match &target {
        KeyTarget::RunningGateway => {
            let body = serde_json::json!({ "provider": provider, "key": key });
            api_put(client, url, "auth/keys", &body)
                .await
                .map_err(|e| gateway_refused(url, &e, secrets_path))?;
        }
        KeyTarget::SecretsFile { warning } => {
            if let Some(warning) = warning {
                eprintln!("{warning}");
            }
            let mut store = SecretsStore::load(secrets_path)?;
            store.set_key(provider, &key)?;
        }
    }

    if json {
        writeln!(
            out,
            "{}",
            serde_json::json!({
                "ok": true,
                "provider": provider,
                "key": masked,
                "target": target.label(),
            })
        )?;
    } else {
        match target {
            KeyTarget::RunningGateway => writeln!(
                out,
                "Saved API key for '{provider}': {masked} — {}",
                running_gateway_outcome(provider, url)
            )?,
            KeyTarget::SecretsFile { .. } => {
                writeln!(out, "Saved API key for '{provider}': {masked}")?
            }
        }
    }
    Ok(())
}

pub(crate) fn auth_list(secrets_path: &Path, json: bool) -> anyhow::Result<()> {
    let store = SecretsStore::load(secrets_path)?;

    if json {
        let entries: Vec<serde_json::Value> = VALID_PROVIDERS
            .iter()
            .map(|p| {
                let (configured, masked, source) = store.key_status(p);
                serde_json::json!({
                    "provider": p,
                    "configured": configured,
                    "key": masked,
                    "source": source,
                })
            })
            .collect();
        println!("{}", serde_json::to_string_pretty(&entries)?);
    } else {
        println!("{:<15} {:<16} KEY", "PROVIDER", "SOURCE");
        println!("{}", "-".repeat(55));
        for p in VALID_PROVIDERS {
            let (configured, masked, _source) = store.key_status(p);
            let display_source = if configured {
                "secrets".to_string()
            } else {
                "not set".to_string()
            };
            let display_key = masked.unwrap_or_default();
            println!("{:<15} {:<16} {}", p, display_source, display_key);
        }
    }
    Ok(())
}

pub(crate) async fn auth_remove(
    client: &reqwest::Client,
    url: &str,
    secrets_path: &Path,
    provider: &str,
    json: bool,
    out: &mut dyn Write,
) -> anyhow::Result<()> {
    reject_unknown_provider(provider)?;

    let target = route_key_change(probe_gateway(client, url).await, url);

    // Same routing as `set`, and for the same reason plus one: a removal
    // that only reaches the file leaves the daemon holding the revoked key
    // *and* writes it back on its next save.
    let existed = match &target {
        KeyTarget::RunningGateway => {
            let resp = api_delete_json(client, url, &format!("auth/keys/{provider}"))
                .await
                .map_err(|e| gateway_refused(url, &e, secrets_path))?;
            // The handler always sends `removed`, so this default is
            // defensive only — and of the two, `false` under-claims where
            // `true` would report a revocation nothing confirmed. On a
            // credential path, prefer the one that makes an operator check
            // (Tim S3 on #168).
            resp.get("removed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
        }
        KeyTarget::SecretsFile { warning } => {
            if let Some(warning) = warning {
                eprintln!("{warning}");
            }
            let mut store = SecretsStore::load(secrets_path)?;
            store.remove_key(provider)?
        }
    };

    if json {
        writeln!(
            out,
            "{}",
            serde_json::json!({
                "ok": true,
                "removed": existed,
                "provider": provider,
                "target": target.label(),
            })
        )?;
    } else if !existed {
        writeln!(out, "No API key stored for '{provider}'")?;
    } else {
        match target {
            KeyTarget::RunningGateway => writeln!(
                out,
                "Removed API key for '{provider}' — {}",
                running_gateway_outcome(provider, url)
            )?,
            KeyTarget::SecretsFile { .. } => writeln!(out, "Removed API key for '{provider}'")?,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::helpers::api_client;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const TEST_KEY: &str = "sk-test-key-0123456789";

    #[test]
    fn set_help_lists_every_accepted_provider() {
        use clap::Subcommand;

        let mut auth = AuthCommands::augment_subcommands(clap::Command::new("auth"));
        let help = auth
            .find_subcommand_mut("set")
            .expect("auth has a set subcommand")
            .render_help()
            .to_string();

        for provider in VALID_PROVIDERS {
            assert!(help.contains(provider), "{provider} missing from: {help}");
        }
    }

    fn health_ok() -> Mock {
        Mock::given(method("GET"))
            .and(path("/health"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "status": "healthy"
            })))
    }

    /// A gateway that takes a `PUT /auth/keys` and answers like the real
    /// handler does.
    async fn gateway_accepting_keys() -> MockServer {
        let server = MockServer::start().await;
        health_ok().mount(&server).await;
        Mock::given(method("PUT"))
            .and(path("/auth/keys"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "ok": true, "provider": "openrouter", "key": "sk-t...6789",
            })))
            .mount(&server)
            .await;
        server
    }

    /// A URL nothing is listening on: bind to let the OS pick a free port,
    /// then drop so the probe meets connection-refused.
    fn dead_url() -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        format!("http://127.0.0.1:{port}")
    }

    /// The secrets file inside a test's temp dir.
    fn file_in(dir: &tempfile::TempDir) -> PathBuf {
        dir.path().join("secrets.json")
    }

    fn secrets_of(file: &Path) -> SecretsStore {
        SecretsStore::load(file).unwrap()
    }

    fn as_json(out: Vec<u8>) -> serde_json::Value {
        serde_json::from_slice(&out).expect("--json must emit one JSON object")
    }

    #[test]
    fn test_route_key_change_healthy_gateway_takes_the_change() {
        assert_eq!(
            route_key_change(GatewayProbe::Healthy, "http://127.0.0.1:8080"),
            KeyTarget::RunningGateway
        );
    }

    #[test]
    fn test_route_key_change_no_gateway_writes_the_file_without_a_warning() {
        // Nothing is running, so there is nothing to restart and nothing
        // to warn about — this is the first-run path.
        assert_eq!(
            route_key_change(
                GatewayProbe::Unreachable("connection refused".into()),
                "http://127.0.0.1:8080"
            ),
            KeyTarget::SecretsFile { warning: None }
        );
    }

    /// Something answered but not healthily — it may not be a gateway at
    /// all, so the file write stands. The warning is the whole value of
    /// this arm: it is the only path where a key can still land somewhere
    /// a running process will not read.
    #[test]
    fn test_route_key_change_unhealthy_warns_about_a_restart() {
        let target = route_key_change(
            GatewayProbe::Unhealthy(reqwest::StatusCode::BAD_GATEWAY),
            "http://127.0.0.1:8080",
        );
        let KeyTarget::SecretsFile { warning } = target else {
            panic!("an unhealthy probe must still write the file, got {target:?}");
        };
        let warning = warning.expect("an unhealthy probe must warn");
        assert!(warning.contains("502"), "got {warning:?}");
        assert!(warning.contains("restart"), "got {warning:?}");
    }

    /// The bug in #145: with a gateway running, the key has to reach *that
    /// process*. It must not be written to the file the daemon read at
    /// boot and will never read again.
    #[tokio::test]
    async fn test_auth_set_sends_the_key_to_a_running_gateway_and_skips_the_file() {
        let server = gateway_accepting_keys().await;
        let dir = tempfile::tempdir().unwrap();

        auth_set(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            Some(TEST_KEY.into()),
            false,
            &mut std::io::sink(),
        )
        .await
        .unwrap();

        let requests = server.received_requests().await.unwrap();
        let put = requests
            .iter()
            .find(|r| r.method == wiremock::http::Method::PUT)
            .expect("the key must be PUT to the running gateway");
        assert_eq!(put.url.path(), "/auth/keys");
        let body: serde_json::Value = serde_json::from_slice(&put.body).unwrap();
        assert_eq!(body["provider"], "openrouter");
        assert_eq!(body["key"], TEST_KEY);

        assert!(
            !file_in(&dir).exists(),
            "the daemon persists the key itself; a second writer would race its next save"
        );
    }

    /// No gateway: the file write is still the right answer, unchanged.
    #[tokio::test]
    async fn test_auth_set_writes_the_file_when_no_gateway_answers() {
        let dir = tempfile::tempdir().unwrap();
        auth_set(
            &api_client().unwrap(),
            &dead_url(),
            &file_in(&dir),
            "openrouter",
            Some(TEST_KEY.into()),
            false,
            &mut std::io::sink(),
        )
        .await
        .unwrap();

        assert_eq!(
            secrets_of(&file_in(&dir)).get_key("openrouter"),
            Some(TEST_KEY)
        );
    }

    /// `target` is the one field a script needs to tell a live change from
    /// a file write, so both of its values are pinned here rather than
    /// left to the routing tests — those prove where the change *went*,
    /// not what the CLI *said* about it (Tim S2 on #168).
    #[tokio::test]
    async fn test_auth_set_json_names_the_target_that_took_the_change() {
        let server = gateway_accepting_keys().await;
        let dir = tempfile::tempdir().unwrap();
        let mut out = Vec::new();

        auth_set(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            Some(TEST_KEY.into()),
            true,
            &mut out,
        )
        .await
        .unwrap();

        let body = as_json(out);
        assert_eq!(body["target"], "gateway");
        assert_eq!(body["ok"], true);
        assert_eq!(body["provider"], "openrouter");
        assert_eq!(
            body["key"], "sk-t...6789",
            "the key must be masked in output"
        );

        let mut out = Vec::new();
        auth_set(
            &api_client().unwrap(),
            &dead_url(),
            &file_in(&dir),
            "openrouter",
            Some(TEST_KEY.into()),
            true,
            &mut out,
        )
        .await
        .unwrap();

        assert_eq!(as_json(out)["target"], "secrets_file");
    }

    /// "No restart needed" holds for an LLM provider key, which every run
    /// re-resolves, and not for the `telegram` bot token, which the gateway
    /// reads once, when it starts its Telegram channel (Tim S1 on #194).
    #[tokio::test]
    async fn test_auth_set_says_a_telegram_token_needs_a_restart() {
        let server = gateway_accepting_keys().await;
        let dir = tempfile::tempdir().unwrap();

        let mut out = Vec::new();
        auth_set(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            Some(TEST_KEY.into()),
            false,
            &mut out,
        )
        .await
        .unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(text.contains("no restart needed"), "got {text:?}");

        let mut out = Vec::new();
        auth_set(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "telegram",
            Some(TEST_KEY.into()),
            false,
            &mut out,
        )
        .await
        .unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(!text.contains("no restart needed"), "got {text:?}");
        assert!(
            text.contains("Restart the gateway to apply it"),
            "got {text:?}"
        );
        assert!(
            !file_in(&dir).exists(),
            "the running gateway persists a telegram change itself; the CLI writes no file"
        );
    }

    #[tokio::test]
    async fn test_auth_remove_says_a_telegram_token_needs_a_restart() {
        let server = MockServer::start().await;
        health_ok().mount(&server).await;
        Mock::given(method("DELETE"))
            .and(path("/auth/keys/telegram"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "ok": true, "removed": true, "provider": "telegram",
            })))
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        let mut out = Vec::new();
        auth_remove(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "telegram",
            false,
            &mut out,
        )
        .await
        .unwrap();

        let text = String::from_utf8(out).unwrap();
        assert!(
            text.starts_with("Removed API key for 'telegram'"),
            "got {text:?}"
        );
        assert!(!text.contains("no restart needed"), "got {text:?}");
        assert!(
            text.contains("Restart the gateway to apply it"),
            "got {text:?}"
        );
        assert!(
            !file_in(&dir).exists(),
            "the running gateway persists a telegram change itself; the CLI writes no file"
        );
    }

    /// A gateway that answers `/health` but rejects the write — a token
    /// the CLI's shell does not have is the common case. Falling back to
    /// the file here would re-create #145 exactly: a file the running
    /// daemon never re-reads, and a success message.
    #[tokio::test]
    async fn test_auth_set_fails_loudly_when_the_gateway_rejects_the_key() {
        let server = MockServer::start().await;
        health_ok().mount(&server).await;
        Mock::given(method("PUT"))
            .and(path("/auth/keys"))
            .respond_with(ResponseTemplate::new(401).set_body_json(serde_json::json!({
                "error": { "code": "UNAUTHORIZED", "message": "Missing or invalid Bearer token" },
            })))
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        let err = auth_set(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            Some(TEST_KEY.into()),
            false,
            &mut std::io::sink(),
        )
        .await
        .expect_err("a rejected key must not be reported as saved");

        let msg = err.to_string();
        assert!(msg.contains("401"), "got {msg:?}");
        assert!(msg.contains("ALMS_AUTH_TOKEN"), "got {msg:?}");
        // #170: with one resolver the file can be named again; #168 left it
        // out because the CLI and the gateway could disagree about it.
        assert!(
            msg.contains(&file_in(&dir).display().to_string()),
            "the refusal must name the file this command would write; got {msg:?}"
        );
        assert!(
            !file_in(&dir).exists(),
            "a rejected key must not be written to a file nothing will re-read"
        );
    }

    /// Revocation has the sharper version of the same failure: a key
    /// removed from the file only is still live in the daemon, and the
    /// daemon's next save writes it back.
    #[tokio::test]
    async fn test_auth_remove_revokes_on_the_running_gateway_and_leaves_the_file_alone() {
        let server = MockServer::start().await;
        health_ok().mount(&server).await;
        Mock::given(method("DELETE"))
            .and(path("/auth/keys/openrouter"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "ok": true, "removed": true, "provider": "openrouter",
            })))
            .mount(&server)
            .await;

        // The daemon owns the file in this state; the CLI must not touch it.
        let dir = tempfile::tempdir().unwrap();
        secrets_of(&file_in(&dir))
            .set_key("openrouter", "sk-daemon-owned-key")
            .unwrap();

        let mut out = Vec::new();
        auth_remove(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            true,
            &mut out,
        )
        .await
        .unwrap();

        let deletes = server.received_requests().await.unwrap();
        assert!(
            deletes
                .iter()
                .any(|r| r.method == wiremock::http::Method::DELETE
                    && r.url.path() == "/auth/keys/openrouter"),
            "the removal must reach the running gateway"
        );
        let body = as_json(out);
        assert_eq!(body["target"], "gateway");
        assert_eq!(body["removed"], true);
        assert_eq!(
            secrets_of(&file_in(&dir)).get_key("openrouter"),
            Some("sk-daemon-owned-key"),
            "the gateway rewrites the file from its own map; the CLI must not race it"
        );
    }

    /// A 2xx whose body does not carry `removed` is not evidence that a
    /// key was revoked. Reporting one anyway is the failure mode worth
    /// avoiding on a credential path: under-claiming makes an operator
    /// check, over-claiming makes them stop (Tim S3 on #168).
    #[tokio::test]
    async fn test_auth_remove_does_not_claim_a_revocation_the_gateway_did_not_confirm() {
        let server = MockServer::start().await;
        health_ok().mount(&server).await;
        Mock::given(method("DELETE"))
            .and(path("/auth/keys/openrouter"))
            .respond_with(
                ResponseTemplate::new(200).set_body_json(serde_json::json!({ "ok": true })),
            )
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        let mut out = Vec::new();
        auth_remove(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            true,
            &mut out,
        )
        .await
        .unwrap();

        assert_eq!(
            as_json(out)["removed"],
            false,
            "a missing `removed` must not be read as a confirmed revocation"
        );
    }

    #[tokio::test]
    async fn test_auth_remove_edits_the_file_when_no_gateway_answers() {
        let dir = tempfile::tempdir().unwrap();
        secrets_of(&file_in(&dir))
            .set_key("openrouter", TEST_KEY)
            .unwrap();

        let mut out = Vec::new();
        auth_remove(
            &api_client().unwrap(),
            &dead_url(),
            &file_in(&dir),
            "openrouter",
            true,
            &mut out,
        )
        .await
        .unwrap();

        let body = as_json(out);
        assert_eq!(body["target"], "secrets_file");
        assert_eq!(body["removed"], true);
        assert_eq!(secrets_of(&file_in(&dir)).get_key("openrouter"), None);
    }

    /// An unknown provider is rejected before any probe, so a typo never
    /// depends on whether a gateway happens to be up.
    #[tokio::test]
    async fn test_auth_set_rejects_an_unknown_provider_without_a_gateway() {
        let dir = tempfile::tempdir().unwrap();
        let err = auth_set(
            &api_client().unwrap(),
            &dead_url(),
            &file_in(&dir),
            "not-a-provider",
            Some(TEST_KEY.into()),
            false,
            &mut std::io::sink(),
        )
        .await
        .expect_err("unknown providers must be rejected");
        assert!(err.to_string().contains("Unknown provider"));
    }

    /// The removal twin of
    /// [`test_auth_set_fails_loudly_when_the_gateway_rejects_the_key`]: the
    /// refusal names the file, and the file keeps the key.
    #[tokio::test]
    async fn test_auth_remove_fails_loudly_when_the_gateway_rejects_the_removal() {
        let server = MockServer::start().await;
        health_ok().mount(&server).await;
        Mock::given(method("DELETE"))
            .and(path("/auth/keys/openrouter"))
            .respond_with(ResponseTemplate::new(401).set_body_json(serde_json::json!({
                "error": { "code": "UNAUTHORIZED", "message": "Missing or invalid Bearer token" },
            })))
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        secrets_of(&file_in(&dir))
            .set_key("openrouter", TEST_KEY)
            .unwrap();
        let err = auth_remove(
            &api_client().unwrap(),
            &server.uri(),
            &file_in(&dir),
            "openrouter",
            false,
            &mut std::io::sink(),
        )
        .await
        .expect_err("a rejected removal must not be reported as done");

        let msg = err.to_string();
        assert!(msg.contains("401"), "got {msg:?}");
        assert!(msg.contains("ALMS_AUTH_TOKEN"), "got {msg:?}");
        assert!(
            msg.contains(&file_in(&dir).display().to_string()),
            "the refusal must name the file this command would edit; got {msg:?}"
        );
        assert_eq!(
            secrets_of(&file_in(&dir)).get_key("openrouter"),
            Some(TEST_KEY),
            "a rejected removal must leave the file alone"
        );
    }

    // -- v0.2.4: one secrets file, outside the project, for CLI and gateway --

    /// A project with the pre-v0.2.4 `.alms/` inside it, and a configuration
    /// that names the per-user file explicitly, so no test here reads
    /// `HOME`, which other tests in this binary do not lock.
    struct Install {
        _scratch: tempfile::TempDir,
        config: AlmsConfig,
        old_file: PathBuf,
        new_file: PathBuf,
    }

    fn install() -> Install {
        let scratch = tempfile::tempdir().unwrap();
        let data_dir = scratch.path().join("project").join(".alms");
        std::fs::create_dir_all(&data_dir).unwrap();
        let new_file = scratch.path().join("home/.config/alms/secrets.json");
        let config = AlmsConfig {
            server: alms_core::config::ServerConfig {
                data_dir: data_dir.display().to_string(),
                secrets_path: new_file.display().to_string(),
                ..Default::default()
            },
            ..Default::default()
        };
        Install {
            old_file: data_dir.join("secrets.json"),
            new_file,
            config,
            _scratch: scratch,
        }
    }

    fn notices(config: &AlmsConfig) -> String {
        let mut err = Vec::new();
        print_secrets_notices(config, &mut err);
        String::from_utf8(err).unwrap()
    }

    /// Every `alms auth` command says what the gateway logs at boot: the old
    /// file is still in use and how to move it, or that it is ignored.
    #[test]
    fn every_command_names_a_pre_v0_2_4_secrets_file() {
        let i = install();
        assert_eq!(notices(&i.config), "", "nothing to report");
        assert_eq!(secrets_file(&i.config), i.new_file);

        secrets_of(&i.old_file)
            .set_key("openrouter", "sk-or-set-before-the-upgrade")
            .unwrap();
        assert_eq!(
            secrets_file(&i.config),
            i.old_file,
            "still used while it is the only one, as the gateway does"
        );
        let notice = notices(&i.config);
        assert!(
            notice.contains(&i.old_file.display().to_string()),
            "{notice}"
        );
        assert!(
            notice.contains(&i.new_file.display().to_string()),
            "{notice}"
        );
        assert!(notice.contains("mv -n \""), "{notice}");

        secrets_of(&i.new_file)
            .set_key("anthropic", "sk-ant-new")
            .unwrap();
        assert_eq!(secrets_file(&i.config), i.new_file, "the new one wins");
        let notice = notices(&i.config);
        assert!(notice.contains("not merged"), "{notice}");
        assert!(notice.contains("delete"), "{notice}");
        assert!(!notice.contains("mv -n \""), "{notice}");
    }

    /// With only the old file on disk, `set` writes to it: the file in use.
    /// So no new file appears, and the `mv` the notice gives cannot
    /// overwrite a key just set (Tim B1 on #188).
    #[tokio::test]
    async fn set_writes_the_file_in_use_and_the_notice_still_holds() {
        let i = install();
        secrets_of(&i.old_file)
            .set_key("openrouter", "sk-or-old")
            .unwrap();

        let (mut out, mut err) = (Vec::new(), Vec::new());
        run(
            AuthCommands::Set {
                provider: "anthropic".into(),
                key: Some(TEST_KEY.into()),
            },
            false,
            &dead_url(),
            &i.config,
            &secrets_file(&i.config),
            &api_client().unwrap(),
            &mut out,
            &mut err,
        )
        .await
        .unwrap();

        assert_eq!(secrets_of(&i.old_file).get_key("anthropic"), Some(TEST_KEY));
        assert_eq!(
            secrets_of(&i.old_file).get_key("openrouter"),
            Some("sk-or-old")
        );
        assert!(!i.new_file.exists(), "nothing was moved or created");
        let notice = String::from_utf8(err).unwrap();
        assert!(notice.contains("mv -n \""), "{notice}");
    }

    /// A failed command still gets the notice: the operator is most likely
    /// to be looking for a missing key then.
    #[tokio::test]
    async fn the_notice_is_printed_when_the_command_fails() {
        let i = install();
        secrets_of(&i.old_file)
            .set_key("openrouter", "sk-or-old")
            .unwrap();

        let mut err = Vec::new();
        run(
            AuthCommands::Remove {
                provider: "not-a-provider".into(),
            },
            false,
            &dead_url(),
            &i.config,
            &secrets_file(&i.config),
            &api_client().unwrap(),
            &mut std::io::sink(),
            &mut err,
        )
        .await
        .expect_err("unknown providers must be rejected");

        let notice = String::from_utf8(err).unwrap();
        assert!(
            notice.contains(&i.old_file.display().to_string()),
            "{notice}"
        );
    }

    /// Set by [`cli_and_gateway_resolve_the_same_secrets_file`] for its
    /// children; [`secrets_parity_child`] does nothing without it.
    const PARITY_CHILD_ENV: &str = "ALMS_TEST_SECRETS_PARITY_CHILD";
    /// Marker before the child's JSON result.
    const PARITY_LINE: &str = "SECRETS-PARITY ";

    /// Child half of the #170 parity test. It resolves the secrets file from
    /// its own environment, working directory and config file, as `alms
    /// auth` does and as a gateway built from the same config does, and
    /// prints both. It only does anything when the parent spawns it, in a
    /// scratch directory with a controlled environment.
    #[test]
    #[ignore = "spawned by cli_and_gateway_resolve_the_same_secrets_file"]
    fn secrets_parity_child() {
        if std::env::var_os(PARITY_CHILD_ENV).is_none() {
            return;
        }
        let config = AlmsConfig::load_or_default();
        let cli = secrets_file(&config);
        let gateway = alms_gateway::Gateway::new(
            alms_gateway::GatewayConfig::from_alms_config_with_env(&config),
        )
        .expect("a gateway must build from this config");
        let gateway_file = gateway.secrets_handle().read().path().to_path_buf();
        println!(
            "{PARITY_LINE}{}",
            serde_json::json!({
                "cli": cli,
                "gateway": gateway_file,
                "notice": notices(&config),
            })
        );
    }

    /// The invariant #170 is about: for any configuration, `alms auth` and a
    /// gateway started with that configuration use one secrets file. Since
    /// v0.2.4 each case also pins where that is: the per-user file under
    /// `HOME` unless the operator names one, or a pre-v0.2.4 file beside the
    /// database while it is the only one.
    ///
    /// `HOME`, `ALMS_DB_PATH` and the rest are read from the process
    /// environment, so each configuration runs in a child process of this
    /// test binary with its own. Nothing here mutates this process's
    /// environment, which other tests read concurrently, and no child sees
    /// the real home directory.
    #[test]
    fn cli_and_gateway_resolve_the_same_secrets_file() {
        struct Case {
            name: &'static str,
            env: Vec<(&'static str, String)>,
            toml: Option<String>,
            /// Relative paths are against the case's working directory.
            expected: PathBuf,
            /// `Some(reported)`: write `.alms/secrets.json` first, and expect
            /// the `alms auth` notice to name it (or not).
            legacy: Option<bool>,
        }

        let scratch = tempfile::tempdir().unwrap();
        // Canonical, because the child's working directory comes back
        // canonical (macOS puts temp dirs behind /var -> /private/var).
        let root = scratch.path().canonicalize().unwrap();
        let home = root.join("home");
        let per_user = home.join(".config").join("alms").join("secrets.json");
        let elsewhere = root.join("elsewhere");
        let db_elsewhere = elsewhere.join("alms.db").display().to_string();
        let data = root.join("data");
        let chosen = root.join("keys").join("chosen.json");

        let cases = [
            Case {
                name: "defaults",
                env: vec![],
                toml: None,
                expected: per_user.clone(),
                legacy: None,
            },
            Case {
                name: "upgraded default layout",
                env: vec![],
                toml: None,
                expected: PathBuf::from(".alms/secrets.json"),
                legacy: Some(true),
            },
            Case {
                name: "ALMS_DB_PATH outside the data dir",
                env: vec![("ALMS_DB_PATH", db_elsewhere.clone())],
                toml: None,
                expected: per_user.clone(),
                // Written by `alms auth` before #170, never read by a gateway.
                legacy: Some(true),
            },
            Case {
                name: "ALMS_DATA_DIR",
                env: vec![("ALMS_DATA_DIR", data.display().to_string())],
                toml: None,
                expected: per_user.clone(),
                legacy: None,
            },
            Case {
                name: "ALMS_SECRETS_PATH",
                env: vec![("ALMS_SECRETS_PATH", chosen.display().to_string())],
                toml: None,
                expected: chosen.clone(),
                legacy: None,
            },
            Case {
                name: "secrets_path in alms.toml",
                env: vec![],
                toml: Some(format!(
                    "[server]\nsecrets_path = {:?}\n",
                    chosen.display().to_string()
                )),
                expected: chosen.clone(),
                legacy: None,
            },
            Case {
                name: "ALMS_SECRETS_PATH over alms.toml",
                env: vec![("ALMS_SECRETS_PATH", per_user.display().to_string())],
                toml: Some(format!(
                    "[server]\nsecrets_path = {:?}\n",
                    chosen.display().to_string()
                )),
                expected: per_user.clone(),
                legacy: None,
            },
            // No database directory, so no file from before v0.2.4 to
            // honour, and the usual `.alms/secrets.json` is not reported.
            Case {
                name: "in-memory ALMS_DB_PATH",
                env: vec![("ALMS_DB_PATH", ":memory:".to_string())],
                toml: None,
                expected: per_user.clone(),
                legacy: Some(false),
            },
        ];

        for case in cases {
            let name = case.name;
            let cwd = root.join(name.replace(' ', "-"));
            std::fs::create_dir_all(&cwd).unwrap();
            std::fs::create_dir_all(&elsewhere).unwrap();
            if let Some(toml) = &case.toml {
                std::fs::write(cwd.join("alms.toml"), toml).unwrap();
            }
            // Every case with a legacy file uses the default data dir.
            let legacy_file = cwd.join(".alms").join("secrets.json");
            if case.legacy.is_some() {
                std::fs::create_dir_all(cwd.join(".alms")).unwrap();
                std::fs::write(&legacy_file, r#"{"api_keys":{}}"#).unwrap();
            }

            let mut child = std::process::Command::new(std::env::current_exe().unwrap());
            child
                .args([
                    "cmd_auth::tests::secrets_parity_child",
                    "--exact",
                    "--ignored",
                    "--nocapture",
                    "--test-threads=1",
                ])
                .current_dir(&cwd)
                // On Windows this also drops `SystemRoot`, which some
                // system calls need. Unverified (CI is Linux): pass it
                // through under `cfg(windows)` if a Windows run fails here.
                .env_clear()
                // A scratch home: never the real `~/.config/alms`.
                .env("HOME", &home)
                .env("ALMS_LLM_MOCK", "1")
                .env(PARITY_CHILD_ENV, "1");
            for (key, value) in &case.env {
                child.env(key, value);
            }
            let output = child.output().unwrap();
            let stdout = String::from_utf8_lossy(&output.stdout);
            assert!(
                output.status.success(),
                "[{name}] child failed:\n{stdout}\n{}",
                String::from_utf8_lossy(&output.stderr)
            );
            // libtest prints "test <name> ... " on the same line first.
            let line = stdout
                .lines()
                .find_map(|l| l.split_once(PARITY_LINE).map(|(_, json)| json))
                .unwrap_or_else(|| panic!("[{name}] the child printed no result:\n{stdout}"));
            let resolved: serde_json::Value = serde_json::from_str(line).unwrap();
            let (cli, gateway) = (
                PathBuf::from(resolved["cli"].as_str().unwrap()),
                PathBuf::from(resolved["gateway"].as_str().unwrap()),
            );

            assert_eq!(
                cli, gateway,
                "[{name}] `alms auth` and the gateway must use the same secrets file"
            );
            assert_eq!(cli, cwd.join(&case.expected), "[{name}] where the file is");
            let notice = resolved["notice"].as_str().unwrap();
            let names_legacy = notice.contains(&legacy_file.display().to_string());
            match case.legacy {
                Some(reported) => assert_eq!(
                    names_legacy,
                    reported,
                    "[{name}] notice for {}: {notice:?}",
                    legacy_file.display()
                ),
                None => assert_eq!(notice, "", "[{name}] no legacy file to report"),
            }
        }
    }
}
