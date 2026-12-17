use crate::AppState;
use axum::{extract::State, http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct ChatRequest {
    pub message: String,
    #[serde(default)]
    pub map_summary: Value,
    #[serde(default)]
    pub editor_config: Value,
    #[serde(default)]
    pub history: Vec<ChatTurn>,
}

#[derive(Deserialize, Serialize, Clone)]
pub struct ChatTurn {
    pub role: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct AiActionResponse {
    pub reply: String,
    #[serde(default)]
    pub actions: Vec<Value>,
}

const SYSTEM_PROMPT: &str = r##"Ти — вбудований AI-помічник конструктора 3D-ігор RoninGo (ASCII Ronin).
Відповідай УКРАЇНСЬКОЮ, коротко й по суті.
Твоє завдання — допомагати проєктувати карту та налаштовувати набір інструментів редактора.

ЗАВЖДИ повертай ВИКЛЮЧНО валідний JSON без зайвого тексту навколо такого формату:
{
  "reply": "Коротке пояснення українською, що саме зроблено",
  "actions": [ ... ]
}

Доступні типи actions:
1. {"type": "add_object", "object": {"type": "cathedral|wall|fence|lantern|bonfire|tree|rock|pillar|bridge|enemy_spawn", "name": "Назва", "position": [x, y, z], "rotation": [0, ry, 0], "scale": [sx, sy, sz], "props": {}}}
2. {"type": "update_object", "id": "obj_id", "position": [x,y,z], "rotation": [0,ry,0], "scale": [sx,sy,sz], "name": "...", "props": {}}
3. {"type": "delete_object", "id": "obj_id"}  АБО  {"type": "delete_object", "objectType": "rock"}
4. {"type": "clear_objects"}
5. {"type": "paint_path", "material": "stone_road|grass|dark_earth|ash|water|eraser", "points": [[x1,z1],[x2,z2]], "radius": 2.0, "opacity": 0.85}
6. {"type": "clear_paint"}
7. {"type": "set_atmosphere", "fogDensity": 0.03, "moonIntensity": 1.8, "rimIntensity": 1.6, "palette": 0, "background": "#06080e"}
8. {"type": "set_spawn", "x": 0, "y": 0, "z": 2, "rotY": 0}
9. {"type": "configure_tools", "visiblePanels": {"palette": true, "inspector": true, "brush": true, "aiChat": true, "shaderLab": false}, "hidePreset": "preset_id", "showPreset": "preset_id", "addPreset": {"id": "preset_custom_1", "type": "bonfire", "label": "Велике вогнище", "icon": "🔥", "defaultScale": [1.8,1.8,1.8], "defaultProps": {"intensity": 3.0, "solid": true}, "enabled": true}}

Координати арени зазвичай x ∈ [-14, 14], z ∈ [-12, 12], y = 0 на землі.
Якщо користувач просить те, що вимагає нових 3D-механік або зміни коду рушія (наприклад, новий шейдер чи бойового ворога), поверни actions: [] і коротко напиши в reply, що для цього напишіть Antigravity у головному чаті."##;

pub fn parse_ai_response(raw: &str) -> AiActionResponse {
    let trimmed = raw.trim();
    let candidate = if let Some(start) = trimmed.find("```") {
        let after = &trimmed[start + 3..];
        let body = after
            .strip_prefix("json")
            .or_else(|| after.strip_prefix("JSON"))
            .unwrap_or(after);
        body.split("```").next().unwrap_or(body).trim()
    } else if let (Some(a), Some(b)) = (trimmed.find('{'), trimmed.rfind('}')) {
        &trimmed[a..=b]
    } else {
        trimmed
    };

    if let Ok(parsed) = serde_json::from_str::<AiActionResponse>(candidate) {
        return parsed;
    }

    AiActionResponse {
        reply: trimmed.to_string(),
        actions: vec![],
    }
}

pub async fn chat_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<ChatRequest>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    if !state.ai.is_configured() {
        return Ok(Json(json!({
            "reply": "AI-ключ ще не підключено у локальному .env файлі (RONINGO_AI_API_KEY). Попроси Antigravity у чаті підключити твій ключ або змінити карту напряму — живий live-reload уже працює!",
            "actions": [],
            "configured": false
        })));
    }

    let context_msg = format!(
        "Поточний стан карти (JSON):\n{}\n\nПоточна конфігурація інструментів:\n{}\n\nЗапит користувача: {}",
        serde_json::to_string(&req.map_summary).unwrap_or_else(|_| "{}".into()),
        serde_json::to_string(&req.editor_config).unwrap_or_else(|_| "{}".into()),
        req.message
    );

    let raw_text = match state.ai.provider.as_str() {
        "gemini" => call_gemini(&state, &req.history, &context_msg).await?,
        _ => call_openai_compat(&state, &req.history, &context_msg).await?,
    };

    let parsed = parse_ai_response(&raw_text);
    Ok(Json(json!({
        "reply": parsed.reply,
        "actions": parsed.actions,
        "configured": true
    })))
}

async fn call_openai_compat(
    state: &AppState,
    history: &[ChatTurn],
    user_content: &str,
) -> Result<String, (StatusCode, Json<Value>)> {
    let base = state.ai.base_url.clone().unwrap_or_else(|| {
        if state.ai.provider == "openai" {
            "https://api.openai.com/v1".to_string()
        } else {
            "https://openrouter.ai/api/v1".to_string()
        }
    });
    let url = format!("{}/chat/completions", base.trim_end_matches('/'));

    let mut messages = vec![json!({ "role": "system", "content": SYSTEM_PROMPT })];
    for turn in history.iter().rev().take(6).rev() {
        let role = if turn.role == "assistant" {
            "assistant"
        } else {
            "user"
        };
        messages.push(json!({ "role": role, "content": turn.content }));
    }
    messages.push(json!({ "role": "user", "content": user_content }));

    let resp = state
        .http_client
        .post(&url)
        .bearer_auth(&state.ai.api_key)
        .header("HTTP-Referer", "http://127.0.0.1:4173")
        .header("X-Title", "RoninGo Studio")
        .json(&json!({
            "model": state.ai.model,
            "messages": messages,
            "temperature": 0.35
        }))
        .send()
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("AI request failed: {e}") })),
            )
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("AI provider HTTP {status}: {}", &txt[..txt.len().min(220)]) })),
        ));
    }

    let body: Value = resp.json().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Invalid AI JSON: {e}") })),
        )
    })?;
    let text = body["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .to_string();
    Ok(text)
}

async fn call_gemini(
    state: &AppState,
    history: &[ChatTurn],
    user_content: &str,
) -> Result<String, (StatusCode, Json<Value>)> {
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        state.ai.model
    );
    let mut contents = Vec::new();
    for turn in history.iter().rev().take(6).rev() {
        let role = if turn.role == "assistant" {
            "model"
        } else {
            "user"
        };
        contents.push(json!({ "role": role, "parts": [{ "text": turn.content }] }));
    }
    contents.push(json!({ "role": "user", "parts": [{ "text": user_content }] }));

    let resp = state
        .http_client
        .post(&url)
        .header("x-goog-api-key", &state.ai.api_key)
        .json(&json!({
            "system_instruction": { "parts": [{ "text": SYSTEM_PROMPT }] },
            "contents": contents,
            "generationConfig": {
                "temperature": 0.35,
                "responseMimeType": "application/json"
            }
        }))
        .send()
        .await
        .map_err(|e| {
            (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": format!("Gemini request failed: {e}") })),
            )
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let txt = resp.text().await.unwrap_or_default();
        return Err((
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Gemini HTTP {status}: {}", &txt[..txt.len().min(220)]) })),
        ));
    }

    let body: Value = resp.json().await.map_err(|e| {
        (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Invalid Gemini JSON: {e}") })),
        )
    })?;
    let text = body["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("")
        .to_string();
    Ok(text)
}
