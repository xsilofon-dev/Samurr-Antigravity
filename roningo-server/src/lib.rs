pub mod ai;
pub mod assets;
pub mod config;
pub mod maps;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, State,
    },
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::sync::broadcast;
use tower_http::{cors::CorsLayer, services::ServeDir};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WsEvent {
    pub event: String,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
}

#[derive(Clone, Debug)]
pub struct AiSettings {
    pub provider: String,
    pub api_key: String,
    pub model: String,
    pub base_url: Option<String>,
}

impl AiSettings {
    pub fn from_env() -> Self {
        let provider = std::env::var("RONINGO_AI_PROVIDER")
            .unwrap_or_else(|_| "openrouter".to_string())
            .trim()
            .to_lowercase();
        let api_key = std::env::var("RONINGO_AI_API_KEY")
            .or_else(|_| match provider.as_str() {
                "gemini" => std::env::var("GEMINI_API_KEY"),
                "openai" => std::env::var("OPENAI_API_KEY"),
                _ => std::env::var("OPENROUTER_API_KEY"),
            })
            .unwrap_or_default()
            .trim()
            .to_string();
        let model = std::env::var("RONINGO_AI_MODEL").unwrap_or_else(|_| match provider.as_str() {
            "gemini" => "gemini-2.5-flash".to_string(),
            "openai" => "gpt-4o-mini".to_string(),
            _ => "google/gemini-2.5-flash".to_string(),
        });
        let base_url = std::env::var("RONINGO_AI_BASE_URL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        Self {
            provider,
            api_key,
            model,
            base_url,
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.api_key.is_empty()
    }
}

#[derive(Clone)]
pub struct AppState {
    pub root_dir: PathBuf,
    pub maps_dir: PathBuf,
    pub assets_dir: PathBuf,
    pub tx: broadcast::Sender<WsEvent>,
    pub http_client: reqwest::Client,
    pub ai: AiSettings,
}

impl AppState {
    pub fn new(root_dir: PathBuf, ai: AiSettings) -> Self {
        let maps_dir = root_dir.join("maps");
        let assets_dir = root_dir.join("assets");
        let (tx, _) = broadcast::channel(64);
        let http_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(45))
            .build()
            .expect("reqwest client");
        Self {
            root_dir,
            maps_dir,
            assets_dir,
            tx,
            http_client,
            ai,
        }
    }

    pub fn broadcast(&self, event: &str, id: &str, client_id: Option<String>) {
        let _ = self.tx.send(WsEvent {
            event: event.to_string(),
            id: id.to_string(),
            client_id,
        });
    }
}

async fn health(State(state): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({
        "status": "ok",
        "engine": "RoninGo",
        "version": "0.1.0",
        "aiConfigured": state.ai.is_configured(),
        "aiProvider": state.ai.provider,
        "aiModel": state.ai.model,
    }))
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, state))
}

async fn handle_ws(socket: WebSocket, state: Arc<AppState>) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = state.tx.subscribe();

    let send_task = tokio::spawn(async move {
        while let Ok(evt) = rx.recv().await {
            if let Ok(text) = serde_json::to_string(&evt) {
                if sender.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
        }
    });

    while let Some(Ok(msg)) = receiver.next().await {
        if matches!(msg, Message::Close(_)) {
            break;
        }
    }
    send_task.abort();
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let static_service = ServeDir::new(&state.root_dir).append_index_html_on_directories(true);

    let api = Router::new()
        .route("/api/health", get(health))
        .route("/api/maps", get(maps::list_maps))
        .route(
            "/api/maps/{id}",
            get(maps::get_map)
                .put(maps::put_map)
                .delete(maps::delete_map),
        )
        .route(
            "/api/editor-config",
            get(config::get_config).put(config::put_config),
        )
        .route(
            "/api/assets",
            get(assets::list_assets)
                .post(assets::upload_asset)
                .layer(DefaultBodyLimit::max(52 * 1024 * 1024)),
        )
        .route("/api/ai/chat", post(ai::chat_handler))
        .route("/ws", get(ws_handler))
        .with_state(state);

    api.fallback_service(static_service)
        .layer(CorsLayer::permissive())
}

pub fn spawn_file_watcher(state: Arc<AppState>) -> Option<RecommendedWatcher> {
    let maps_dir = state.maps_dir.clone();
    let assets_custom = state.assets_dir.join("custom");
    let _ = std::fs::create_dir_all(&maps_dir);
    let _ = std::fs::create_dir_all(&assets_custom);

    let tx = state.tx.clone();
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(evt) = res {
            let is_write = matches!(
                evt.kind,
                EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_)
            );
            if !is_write {
                return;
            }
            for path in evt.paths {
                emit_fs_event(&tx, &path);
            }
        }
    })
    .ok()?;

    let _ = watcher.watch(&maps_dir, RecursiveMode::NonRecursive);
    let _ = watcher.watch(&assets_custom, RecursiveMode::NonRecursive);
    Some(watcher)
}

fn emit_fs_event(tx: &broadcast::Sender<WsEvent>, path: &Path) {
    let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
        return;
    };
    if name.ends_with(".tmp") {
        return;
    }
    if name == "editor-config.json" {
        let _ = tx.send(WsEvent {
            event: "config_updated".to_string(),
            id: "editor-config".to_string(),
            client_id: None,
        });
    } else if let Some(id) = name.strip_suffix(".json") {
        let _ = tx.send(WsEvent {
            event: "map_updated".to_string(),
            id: id.to_string(),
            client_id: None,
        });
    } else if name.to_lowercase().ends_with(".glb") {
        let _ = tx.send(WsEvent {
            event: "asset_added".to_string(),
            id: name.to_string(),
            client_id: None,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tempfile::TempDir;
    use tower::ServiceExt;

    fn test_app() -> (TempDir, Router) {
        let tmp = TempDir::new().unwrap();
        std::fs::create_dir_all(tmp.path().join("maps")).unwrap();
        std::fs::create_dir_all(tmp.path().join("assets/custom")).unwrap();
        std::fs::write(
            tmp.path().join("maps/cathedral.json"),
            r#"{"version":1,"id":"cathedral","name":"Собор","objects":[]}"#,
        )
        .unwrap();
        std::fs::write(
            tmp.path().join("maps/editor-config.json"),
            r#"{"version":1,"visiblePanels":{"palette":true},"paletteItems":[]}"#,
        )
        .unwrap();
        let state = Arc::new(AppState::new(
            tmp.path().to_path_buf(),
            AiSettings {
                provider: "openrouter".into(),
                api_key: String::new(),
                model: "google/gemini-2.5-flash".into(),
                base_url: None,
            },
        ));
        (tmp, build_router(state))
    }

    #[tokio::test]
    async fn health_and_map_crud_work() {
        let (_tmp, app) = test_app();

        // Health
        let res = app
            .clone()
            .oneshot(Request::get("/api/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(body["engine"], "RoninGo");
        assert_eq!(body["aiConfigured"], false);

        // List maps excludes editor-config.json
        let res = app
            .clone()
            .oneshot(Request::get("/api/maps").body(Body::empty()).unwrap())
            .await
            .unwrap();
        let list: Value =
            serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(list["maps"].as_array().unwrap().len(), 1);
        assert_eq!(list["maps"][0]["id"], "cathedral");

        // Create second map via PUT
        let res = app
            .clone()
            .oneshot(
                Request::put("/api/maps/forest_arena")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        r#"{"version":1,"id":"forest_arena","name":"Ліс","objects":[]}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        // Delete forest_arena works, but deleting last remaining map fails
        let res = app
            .clone()
            .oneshot(
                Request::delete("/api/maps/forest_arena")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .clone()
            .oneshot(
                Request::delete("/api/maps/cathedral")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn rejects_path_traversal_map_ids() {
        let (_tmp, app) = test_app();
        for bad in ["..secret", "foo.bar", "editor-config"] {
            let res = app
                .clone()
                .oneshot(
                    Request::get(format!("/api/maps/{bad}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::BAD_REQUEST, "failed for {bad}");
        }
    }

    #[tokio::test]
    async fn editor_config_roundtrip() {
        let (_tmp, app) = test_app();
        let res = app
            .clone()
            .oneshot(
                Request::put("/api/editor-config")
                    .header("content-type", "application/json")
                    .body(Body::from(
                        r#"{"version":1,"visiblePanels":{"palette":false},"paletteItems":[]}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);

        let res = app
            .clone()
            .oneshot(
                Request::get("/api/editor-config")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        let cfg: Value =
            serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
        assert_eq!(cfg["visiblePanels"]["palette"], false);
    }

    #[test]
    fn ai_json_extractor_handles_fences_and_plain_text() {
        let fenced = "```json\n{\"reply\":\"Додав 2 ліхтарі\",\"actions\":[{\"type\":\"add_object\",\"object\":{\"type\":\"lantern\",\"position\":[2,0,2]}}]}\n```";
        let parsed = ai::parse_ai_response(fenced);
        assert_eq!(parsed.reply, "Додав 2 ліхтарі");
        assert_eq!(parsed.actions.len(), 1);

        let plain = "Це потребує змін у коді рушія, попросіть Antigravity.";
        let parsed_plain = ai::parse_ai_response(plain);
        assert_eq!(parsed_plain.reply, plain);
        assert!(parsed_plain.actions.is_empty());
    }
}
