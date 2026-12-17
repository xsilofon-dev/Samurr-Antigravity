use roningo_server::{build_router, spawn_file_watcher, AiSettings, AppState};
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let root_dir = std::env::var("RONINGO_ROOT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            let cwd = std::env::current_dir().expect("cwd");
            if cwd.join("index.html").exists() {
                cwd
            } else if cwd.parent().is_some_and(|p| p.join("index.html").exists()) {
                cwd.parent().unwrap().to_path_buf()
            } else {
                cwd
            }
        });

    let host = std::env::var("RONINGO_HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = std::env::var("RONINGO_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(4173);

    let ai = AiSettings::from_env();
    let state = Arc::new(AppState::new(root_dir.clone(), ai));
    let _watcher = spawn_file_watcher(state.clone());

    let app = build_router(state.clone());
    let addr: SocketAddr = format!("{host}:{port}").parse().expect("valid host:port");
    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind RoninGo server");

    tracing::info!(
        "⚔️  RoninGo server running at http://127.0.0.1:{port} (root: {}, AI: {})",
        root_dir.display(),
        if state.ai.is_configured() {
            format!("{}/{}", state.ai.provider, state.ai.model)
        } else {
            "not configured (.env)".to_string()
        }
    );

    axum::serve(listener, app).await.expect("serve RoninGo");
}
