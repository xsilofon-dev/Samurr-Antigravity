use crate::AppState;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use serde_json::{json, Value};
use std::sync::Arc;

pub async fn get_config(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let path = state.maps_dir.join("editor-config.json");
    let raw = tokio::fs::read_to_string(&path).await.map_err(|_| {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "editor-config.json not found" })),
        )
    })?;
    let val: Value = serde_json::from_str(&raw).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
    })?;
    Ok(Json(val))
}

pub async fn put_config(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(payload): Json<Value>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !payload.is_object() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Config must be a JSON object" })),
        ));
    }
    let _ = tokio::fs::create_dir_all(&state.maps_dir).await;
    let final_path = state.maps_dir.join("editor-config.json");
    let tmp_path = state.maps_dir.join("editor-config.json.tmp");
    let serialized = serde_json::to_string_pretty(&payload).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
    })?;
    tokio::fs::write(&tmp_path, serialized).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
    })?;
    tokio::fs::rename(&tmp_path, &final_path)
        .await
        .map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
        })?;

    let client_id = headers
        .get("x-roningo-client")
        .and_then(|h| h.to_str().ok())
        .map(String::from);
    state.broadcast("config_updated", "editor-config", client_id);

    Ok(Json(json!({ "ok": true })))
}
