use crate::AppState;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde_json::{json, Value};
use std::sync::Arc;

pub fn validate_map_id(id: &str) -> Result<(), (StatusCode, Json<Value>)> {
    if id.is_empty()
        || id.len() > 64
        || id == "editor-config"
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid map id (use letters, digits, _ or -)" })),
        ));
    }
    Ok(())
}

pub async fn list_maps(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let _ = tokio::fs::create_dir_all(&state.maps_dir).await;
    let mut entries = tokio::fs::read_dir(&state.maps_dir).await.map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": e.to_string() })),
        )
    })?;

    let mut maps = Vec::new();
    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !fname.ends_with(".json") || fname == "editor-config.json" {
            continue;
        }
        let id = fname.trim_end_matches(".json").to_string();
        let name = tokio::fs::read_to_string(&path)
            .await
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.get("name").and_then(|n| n.as_str()).map(String::from))
            .unwrap_or_else(|| id.clone());
        maps.push(json!({ "id": id, "name": name }));
    }
    maps.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    Ok(Json(json!({ "maps": maps })))
}

pub async fn get_map(
    Path(id): Path<String>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    validate_map_id(&id)?;
    let path = state.maps_dir.join(format!("{id}.json"));
    let raw = tokio::fs::read_to_string(&path).await.map_err(|_| {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("Map '{id}' not found") })),
        )
    })?;
    let val: Value = serde_json::from_str(&raw).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Corrupt map JSON: {e}") })),
        )
    })?;
    Ok(Json(val))
}

pub async fn put_map(
    Path(id): Path<String>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
    Json(mut payload): Json<Value>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    validate_map_id(&id)?;
    if !payload.is_object() {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Map payload must be a JSON object" })),
        ));
    }
    if let Some(obj) = payload.as_object_mut() {
        obj.insert("id".to_string(), Value::String(id.clone()));
    }

    let _ = tokio::fs::create_dir_all(&state.maps_dir).await;
    let final_path = state.maps_dir.join(format!("{id}.json"));
    let tmp_path = state.maps_dir.join(format!("{id}.json.tmp"));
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
    state.broadcast("map_updated", &id, client_id);

    Ok(Json(json!({ "ok": true, "id": id })))
}

pub async fn delete_map(
    Path(id): Path<String>,
    headers: HeaderMap,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    validate_map_id(&id)?;

    // Refuse deleting the last remaining map
    let mut count = 0usize;
    if let Ok(mut entries) = tokio::fs::read_dir(&state.maps_dir).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            if let Some(n) = entry.file_name().to_str() {
                if n.ends_with(".json") && n != "editor-config.json" {
                    count += 1;
                }
            }
        }
    }
    if count <= 1 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Cannot delete the last remaining map" })),
        ));
    }

    let path = state.maps_dir.join(format!("{id}.json"));
    tokio::fs::remove_file(&path).await.map_err(|_| {
        (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("Map '{id}' not found") })),
        )
    })?;

    let client_id = headers
        .get("x-roningo-client")
        .and_then(|h| h.to_str().ok())
        .map(String::from);
    state.broadcast("map_deleted", &id, client_id);

    Ok(Json(json!({ "ok": true, "id": id })))
}
