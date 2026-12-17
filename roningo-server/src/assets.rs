use crate::AppState;
use axum::{
    extract::{Multipart, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde_json::{json, Value};
use std::sync::Arc;

fn sanitize_glb_filename(raw: &str) -> Result<String, (StatusCode, Json<Value>)> {
    let base = std::path::Path::new(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty()
        || cleaned.contains("..")
        || !cleaned.to_lowercase().ends_with(".glb")
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Only self-contained .glb files are supported" })),
        ));
    }
    Ok(cleaned)
}

pub async fn list_assets(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let custom_dir = state.assets_dir.join("custom");
    let _ = tokio::fs::create_dir_all(&custom_dir).await;

    let mut list = Vec::new();
    for (dir, prefix) in [(&state.assets_dir, "./assets"), (&custom_dir, "./assets/custom")] {
        if let Ok(mut entries) = tokio::fs::read_dir(dir).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if name.to_lowercase().ends_with(".glb") {
                    list.push(json!({
                        "name": name,
                        "url": format!("{prefix}/{name}"),
                        "custom": prefix.ends_with("custom")
                    }));
                }
            }
        }
    }
    list.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
    Ok(Json(json!({ "assets": list })))
}

pub async fn upload_asset(
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    mut multipart: Multipart,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let custom_dir = state.assets_dir.join("custom");
    tokio::fs::create_dir_all(&custom_dir).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
    })?;

    while let Some(field) = multipart.next_field().await.map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("Multipart error: {e}") })),
        )
    })? {
        let filename = field.file_name().unwrap_or("model.glb").to_string();
        let safe_name = sanitize_glb_filename(&filename)?;
        let bytes = field.bytes().await.map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("Read upload failed: {e}") })),
            )
        })?;
        if bytes.len() > 50 * 1024 * 1024 {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                Json(json!({ "error": "File exceeds 50 MB limit" })),
            ));
        }

        let dest = custom_dir.join(&safe_name);
        tokio::fs::write(&dest, &bytes).await.map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string() })),
            )
        })?;

        let client_id = headers
            .get("x-roningo-client")
            .and_then(|h| h.to_str().ok())
            .map(String::from);
        state.broadcast("asset_added", &safe_name, client_id);

        return Ok(Json(json!({
            "ok": true,
            "name": safe_name,
            "url": format!("./assets/custom/{safe_name}"),
            "bytes": bytes.len()
        })));
    }

    Err((
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": "No file field provided" })),
    ))
}
