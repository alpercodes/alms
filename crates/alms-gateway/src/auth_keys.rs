// SPDX-License-Identifier: Apache-2.0

//! HTTP handlers for API key management.
//!
//! GET    /auth/keys           — list providers with keys (masked)
//! PUT    /auth/keys           — set a key for a provider
//! DELETE /auth/keys/{provider} — remove a key

use crate::api_error;
use crate::server::AppState;
use alms_core::secrets::{SecretsStore, VALID_PROVIDERS};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
    response::IntoResponse,
};
use serde::Deserialize;

/// GET /auth/keys — list which providers have keys (masked values only).
///
/// Only shows keys from the secrets store. Env var keys are ignored for
/// security (agents can read env vars via shell_exec).
///
/// Each entry includes:
/// - `configured`: true only if a key is **directly stored** under this provider
/// - `key`: masked key value (present when directly stored)
/// - `source`: `"secrets"` (direct) or `"none"` (not set)
pub async fn list_keys(State(state): State<AppState>) -> impl IntoResponse {
    let secrets = state.secrets.read();
    let keys: Vec<serde_json::Value> = VALID_PROVIDERS
        .iter()
        .map(|p| {
            let (configured, masked, source) = secrets.key_status(p);
            serde_json::json!({
                "provider": p,
                "configured": configured,
                "key": masked,
                "source": source,
            })
        })
        .collect();
    Json(serde_json::json!({ "keys": keys }))
}

#[derive(Debug, Deserialize)]
pub struct SetKeyRequest {
    pub provider: String,
    pub key: String,
}

/// PUT /auth/keys — set an API key for a provider.
pub async fn set_key(
    State(state): State<AppState>,
    Json(req): Json<SetKeyRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    if !VALID_PROVIDERS.contains(&req.provider.as_str()) {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "INVALID_PROVIDER",
            format!(
                "Unknown provider '{}'. Must be one of: {}",
                req.provider,
                VALID_PROVIDERS.join(", ")
            ),
        ));
    }
    if req.key.is_empty() {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "EMPTY_KEY",
            "API key cannot be empty",
        ));
    }

    let masked = SecretsStore::masked_key(&req.key);
    let (provider, key) = (req.provider.clone(), req.key.clone());
    change_keys(&state, move |store| store.set_key(&provider, &key))
        .await
        .map_err(|e| api_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", e))?;

    // The new key may be the fix for a failing summary on this provider. The
    // next run's summary says whether it was.
    state
        .run_manager
        .clear_summary_problems(|_, failure| failure.provider == req.provider);

    Ok(Json(serde_json::json!({
        "ok": true,
        "provider": req.provider,
        "key": masked,
    })))
}

/// Apply one key change to the gateway's secrets store.
///
/// Off the async workers (`spawn_blocking`): the change waits, up to its
/// bound, for the secrets file's cross-process lock and does file I/O. It
/// runs on a clone of the store under [`AppState::secrets_change`], which
/// serialises this process's changes, and the shared store's write lock is
/// taken only to swap the result in. So a slow change never blocks the
/// readers of `state.secrets`, and a failed one leaves the store as it was.
async fn change_keys<T: Send + 'static>(
    state: &AppState,
    change: impl FnOnce(&mut alms_core::secrets::SecretsStore) -> alms_core::AlmsResult<T>
    + Send
    + 'static,
) -> Result<T, String> {
    let secrets = std::sync::Arc::clone(&state.secrets);
    let serialise = std::sync::Arc::clone(&state.secrets_change);
    tokio::task::spawn_blocking(move || {
        let _one_at_a_time = serialise.lock();
        let mut store = secrets.read().clone();
        let result = change(&mut store).map_err(|e| e.to_string())?;
        *secrets.write() = store;
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// DELETE /auth/keys/{provider} — remove a stored API key.
pub async fn remove_key(
    State(state): State<AppState>,
    Path(provider): Path<String>,
) -> Result<Json<serde_json::Value>, (StatusCode, Json<serde_json::Value>)> {
    if !VALID_PROVIDERS.contains(&provider.as_str()) {
        return Err(api_error(
            StatusCode::BAD_REQUEST,
            "INVALID_PROVIDER",
            format!(
                "Unknown provider '{}'. Must be one of: {}",
                provider,
                VALID_PROVIDERS.join(", ")
            ),
        ));
    }
    let to_remove = provider.clone();
    let existed = change_keys(&state, move |store| store.remove_key(&to_remove))
        .await
        .map_err(|e| api_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL", e))?;

    Ok(Json(serde_json::json!({
        "ok": true,
        "removed": existed,
        "provider": provider,
    })))
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use tower::ServiceExt;

    /// Tim's B1 on the #218 re-review: a gateway that could not load its
    /// secrets file at boot (encrypted, and this process has no
    /// `ALMS_MASTER_KEY`) refuses a key change with the reason, and writes
    /// nothing: not the file, and no plaintext temp file anywhere.
    #[tokio::test]
    async fn a_key_change_on_an_unloadable_secrets_file_is_refused_and_writes_nothing() {
        use alms_test_support::process_env::{CurrentDirGuard, VarGuard, lock};
        let _env = lock();
        let dir = tempfile::tempdir().unwrap();
        let cwd = tempfile::tempdir().unwrap();
        let _cwd = CurrentDirGuard::set(cwd.path());
        let path = dir.path().join("secrets.json");
        {
            let _key = VarGuard::set(alms_core::secrets::MASTER_KEY_ENV, "another-projects-key");
            alms_core::secrets::SecretsStore::load(&path)
                .unwrap()
                .set_key("openrouter", "sk-or-encrypted")
                .unwrap();
        }
        let _no_key = VarGuard::remove(alms_core::secrets::MASTER_KEY_ENV);
        let before = std::fs::read(&path).unwrap();
        let before_dir: Vec<_> = std::fs::read_dir(dir.path()).unwrap().collect();

        let state = crate::test_support::TestAppState::new()
            .secrets_path(&path)
            .build();
        assert_eq!(
            state.secrets.read().path(),
            path,
            "the fallback store keeps the file's path"
        );
        let response = crate::server::routes::protected_router()
            .with_state(state.clone())
            .oneshot(
                Request::put("/auth/keys")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        serde_json::json!({ "provider": "anthropic", "key": "sk-ant-PLAINTEXT" })
                            .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
        let body = axum::body::to_bytes(response.into_body(), 64 * 1024)
            .await
            .unwrap();
        let body = String::from_utf8_lossy(&body);
        assert!(body.contains("ALMS_MASTER_KEY"), "{body}");

        assert_eq!(
            std::fs::read(&path).unwrap(),
            before,
            "the file is untouched"
        );
        let after_dir: Vec<_> = std::fs::read_dir(dir.path()).unwrap().collect();
        assert!(
            after_dir.len() <= before_dir.len() + 1,
            "at most the lock file"
        );
        assert_eq!(
            std::fs::read_dir(cwd.path()).unwrap().count(),
            0,
            "nothing written to the working directory"
        );
        assert!(state.secrets.read().get_key("anthropic").is_none());
    }

    /// While a key change waits for another process's lock on the secrets
    /// file, readers of the in-memory store (every run start) are not
    /// blocked, and the change lands once the lock is released.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_key_change_waiting_on_the_file_lock_does_not_block_readers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.json");
        let state = crate::test_support::TestAppState::new()
            .secrets_path(&path)
            .build();
        let other_process = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.path().join("secrets.json.lock"))
            .unwrap();
        other_process.lock().unwrap();

        let router = crate::server::routes::protected_router().with_state(state.clone());
        let change = tokio::spawn(async move {
            router
                .oneshot(
                    Request::put("/auth/keys")
                        .header("content-type", "application/json")
                        .body(Body::from(
                            serde_json::json!({ "provider": "anthropic", "key": "sk-ant-waits" })
                                .to_string(),
                        ))
                        .unwrap(),
                )
                .await
                .unwrap()
        });
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        assert!(!change.is_finished(), "the change waits for the file lock");
        assert!(
            state.secrets.try_read().is_some(),
            "readers are not blocked while it waits"
        );

        other_process.unlock().unwrap();
        let response = change.await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            state.secrets.read().get_key("anthropic"),
            Some("sk-ant-waits")
        );
    }
}
