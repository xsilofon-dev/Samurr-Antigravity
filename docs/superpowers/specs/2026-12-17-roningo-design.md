# RoninGo v0.1 — Design Specification

**Date:** 2026-12-17  
**Repository:** `xsilofon-dev/Samurr-Antigravity` (`/home/lelik/Antygravity/d/Samurr-Antigravity`)  
**Status:** Draft (pending review & approval)

---

## 1. Intent & Why

Build **RoninGo** — a Rust-backed 3D game construction studio built directly on top of the existing **ASCII Ronin** (`Samurr`) Dual-Resolution GLSL engine.

Instead of hardcoding scenes in JavaScript (`cathedralScene.js`), the creator wants to:
- Visually construct maps by placing, moving, rotating, scaling, and deleting 3D objects (built-in gothic props, spawns, lights, and custom `.glb` models).
- Paint the ground/map directly with a brush (stone paths, grass, ash, water, etc.).
- Switch between **Editor** and **Play** mode in one click to immediately test the map with the full ASCII Ronin (14-bone auto-rig, Verlet cape, Iaido 3-hit combo, PC & Tablet controls).
- Have an **AI Assistant** both directly inside the RoninGo window (to edit the map, adjust atmosphere, and add/hide/configure editor tools live) and seamlessly bridged with Antigravity (for live file sync and deeper engine/code extensions).

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals (v0.1)
1. **Rust Backend (`roningo-server`):** Fast local server in Rust (`axum` + `tokio`) serving the frontend, persisting maps as clean JSON (`maps/*.json`), managing `.glb` asset uploads, watching files for live hot-reload over WebSocket (`/ws`), and proxying AI assistant requests (`/api/ai/chat`) without exposing API keys to the browser.
2. **Data-Driven World (`maps/*.json`):** Convert the existing hardcoded cathedral scene into the default `maps/cathedral.json` so every object, light, atmosphere setting, arena boundary, spawn point, and painted ground texture is editable and serializable.
3. **Interactive 3D Editor + 1-Click Play:**
   - Toggle `🛠️ Редактор` ↔ `▶️ Грати` without reloading the page.
   - Object placement palette (cathedral/buildings, walls, fence segments, lanterns, trees, rocks, bonfires, player spawn, enemy spawn markers, and user `.glb` assets).
   - Selection via raycasting + interactive transform controls (translate/rotate/scale gizmo + inspector numeric inputs) + Undo/Redo (`Ctrl+Z` / `Ctrl+Y`) + duplicate/delete (`Delete`).
   - Ground brush tool to paint terrain layers (stone road, dark earth, grass, ash, water) onto a high-res paintable ground canvas texture saved with the map.
4. **Built-In AI Assistant Panel + Live Antigravity Bridge:**
   - Collapsible Ukrainian-language chat panel inside RoninGo.
   - AI executes structured, validated actions against the live map (`add_object`, `update_object`, `delete_object`, `clear_objects`, `paint_path`, `set_atmosphere`, `configure_tools`) with automatic Undo snapshots so any AI edit can be reverted in one click.
   - Toolset configuration (`maps/editor-config.json`) lets the AI assistant add/remove/hide/show panels, custom object presets, and palette buttons dynamically without restarting the server.
   - Live file watcher on `maps/` broadcasts changes over WebSocket so edits made by Antigravity in this workspace appear immediately in RoninGo.
5. **Static GitHub Pages Compatibility:** Opening `index.html` statically (e.g. on `xsilofon-dev.github.io/Samurr-Antigravity/`) gracefully detects the absence of `roningo-server`, hides server-only editor save/AI features, and loads `maps/cathedral.json` cleanly in Play mode.

### Non-Goals (v0.1)
- No enemy combat AI, HP/damage system, quests, or inventory yet (only enemy spawn markers on the map so combat can plug in cleanly in v0.2).
- No native Tauri desktop packaging yet (explicitly deferred until Option 1 is validated; architecture stays Tauri-ready).
- No multiplayer or remote cloud database.
- No rewriting the Three.js / GLSL shader / auto-rig / Verlet cape into Bevy/WGSL.

### Anti-Goals (What Would Make This a Failure)
- Touching or pushing to the original `xsilofon-dev/Samurr` repository.
- Breaking the existing Dual-Res GLSL ASCII visual look (4px hero normal-edge grid, 6px world Sobel grid), 14-bone auto-rig, Verlet cape physics, or tablet touch controls.
- Exposing or committing any API keys, tokens, or `.env` files to Git or browser JavaScript.
- Requiring `sudo` or heavy system packages to build/run Option 1.
- Complex/cluttered UX with English jargon — UI must stay crisp, Ukrainian, and uncluttered.

---

## 3. Constraints

- **Workspace & Repo:** All work lives exclusively inside `/home/lelik/Antygravity/d/Samurr-Antigravity` (`origin` = `xsilofon-dev/Samurr-Antigravity`).
- **Toolchain:** `node`/`npm` and `build-essential`/`pkg-config` are already installed. Rust (`rustup` + `cargo`) is not yet installed and will be installed locally into `$HOME/.cargo` (no `sudo`).
- **Secrets Safety:** AI API keys are loaded strictly server-side by `roningo-server` from a gitignored `.env` file (or environment variables), never committed and never sent to the frontend.
- **No Frontend Build Step Required (Keep It Lean):** Existing frontend runs native ES modules with Three.js vendored in `./vendor/`. Keep frontend dependency-free / zero-bundler so static GitHub Pages works directly from root `index.html` and hot-reload is instant.
- **Performance:** Maintain 60 FPS in Play mode (keep `renderer.setPixelRatio(1)` and the 3-pass render pipeline intact; editor gizmos/grid render only in Editor mode and stay hidden in Play mode and `heroNormalRT`).

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **1. Rust Backend (`axum`) + Three.js/GLSL Editor** | Local Rust server for maps/assets/live-reload/AI proxy + browser-based RoninGo 3D editor reusing existing `Samurr` engine verbatim. | Zero `sudo` dependencies, fastest path to full editor + Play mode, works on PC & tablet over LAN, directly wrappable in Tauri later. | **Picked (User Choice)** |
| **2. Rust Desktop App (Tauri) + Three.js/GLSL** | Same frontend inside a native WebKitGTK window via Tauri. | Requires `sudo apt` GTK/WebKit dev packages upfront; extra build overhead while iterating rapidly. | Deferred (easy follow-up) |
| **3. Pure Native Rust 3D (Bevy + egui)** | Rewrite entire 3D engine, Dual-Res ASCII shader, 14-bone auto-rig, Verlet cape, and editor in Rust/WGSL. | 5–10× longer time to v0.1; loses instant browser/tablet/GitHub Pages compatibility. | Rejected for v0.1 |

---

## 5. Architecture & Technical Design

### 5.1 Repository Layout

```text
Samurr-Antigravity/
├── index.html                    # Unified RoninGo Studio + Play entry point
├── maps/
│   ├── cathedral.json            # Default map (migrated from cathedralScene.js)
│   └── editor-config.json        # Data-driven toolset visibility & custom presets
├── assets/
│   ├── ronin_3d_opt.glb          # Existing Ronin model
│   └── custom/                   # Uploaded .glb models (managed by Rust server)
├── src/
│   ├── main.js                   # App bootstrap, mode switch (Editor <-> Play), render loop
│   ├── shaders/asciiShader.js    # Existing Dual-Res GLSL ASCII post-pass (unchanged core)
│   ├── entities/                 # Existing ronin.js, autoRig.js, capePhysics.js
│   ├── touchControls.js          # Existing multitouch controls
│   ├── world/
│   │   ├── mapSchema.js          # Shared defaults, validation helpers, procedural prop builders
│   │   └── worldBuilder.js       # Builds/updates Three.js worldGroup + painted ground from map JSON
│   └── editor/
│       ├── editorController.js   # Raycasting, selection, transform gizmo/drag, undo/redo, keyboard shortcuts
│       ├── brushEngine.js        # Paintable ground canvas texture (roads, grass, stone, ash, water)
│       ├── editorUi.js           # Dynamic Ukrainian panels driven by editor-config.json
│       ├── aiAssistantUi.js      # Built-in AI chat panel + action execution + undo hook
│       └── serverBridge.js       # REST client + WebSocket live-reload + graceful static fallback
├── roningo-server/               # Rust crate (axum + tokio + reqwest + notify)
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs               # HTTP router, static serving, WS broadcast, file watcher
│       ├── maps.rs               # CRUD /api/maps, validation, atomic JSON writes
│       ├── assets.rs             # GET /api/assets, POST /api/assets (multipart .glb upload)
│       ├── config.rs             # GET/PUT /api/editor-config
│       └── ai.rs                 # POST /api/ai/chat (LLM proxy + structured scene action parser)
├── .env.example                  # Documented env vars for AI provider (no real keys)
└── .gitignore                    # Ignores .env, roningo-server/target/
```

### 5.2 Map JSON Format (`maps/<name>.json`)

```json
{
  "version": 1,
  "id": "cathedral",
  "name": "Готичний собор",
  "atmosphere": {
    "background": "#06080e",
    "fogColor": "#06080e",
    "fogDensity": 0.032,
    "moonIntensity": 1.85,
    "rimIntensity": 1.6,
    "palette": 0
  },
  "arena": {
    "width": 60,
    "depth": 60,
    "bounds": { "minX": -14, "maxX": 14, "minZ": -5.5, "maxZ": 12 }
  },
  "spawn": { "x": 0, "y": 0, "z": 0, "rotY": 0 },
  "groundPaint": {
    "resolution": 512,
    "baseColor": "#2d3544",
    "strokes": [
      { "material": "stone_road", "points": [[0, 6], [0, -4]], "radius": 2.2, "opacity": 0.9 }
    ]
  },
  "objects": [
    {
      "id": "obj_cathedral_1",
      "type": "cathedral",
      "name": "Собор",
      "position": [0, 0, -9.5],
      "rotation": [0, 0, 0],
      "scale": [1, 1, 1],
      "props": { "glowWindows": true }
    }
  ]
}
```

**Built-in Object Types (`worldBuilder.js`):**
- `cathedral` — Gothic cathedral with glowing arched windows & flickering point lights.
- `wall` — Stone wall block (configurable width/height/depth or scale).
- `fence` — Wrought-iron fence segment.
- `lantern` — Iron post + glowing octahedron lamp + flickering amber PointLight.
- `tree` — Stylized gothic tree (trunk + dodecahedron canopy).
- `rock` — Jagged boulder (DodecahedronGeometry with stone material).
- `bonfire` — Emissive ember pile + flickering warm PointLight.
- `bridge` — Wooden/stone arch bridge segment.
- `pillar` — Stone ruin column.
- `enemy_spawn` — Visible glowing crimson/cyan marker in Editor mode, hidden in Play mode (prepares map for v0.2 enemies).
- `glb` — Custom 3D model referenced by `props.url` (e.g. `./assets/custom/statue.glb`), normalized and cached via `GLTFLoader`.

**Ground Paint Representation:**
- Stored as an ordered list of vector `strokes` (`material`, `points` in world `[x, z]`, `radius`, `opacity`) inside the map JSON.
- Why vector strokes instead of huge base64 PNGs: keeps `maps/*.json` tiny, git-diffable, undoable, and **directly editable by the AI assistant** (e.g. AI can emit `paint_path` from `[0, 10]` to `[0, -5]` with `stone_road`).
- `brushEngine.js` replays `strokes` onto an offscreen 512×512 `CanvasTexture` mapped to the 60×60 ground plane (`stone_road`, `grass`, `dark_earth`, `ash`, `water`, `eraser`).

### 5.3 Data-Driven Toolset (`maps/editor-config.json`)

To fulfill the user's requirement that the AI assistant can **add/remove/adjust tools in the editor**, UI panels and palette items are driven by `maps/editor-config.json`:
- `visiblePanels`: `{ palette: true, inspector: true, brush: true, aiChat: true, shaderLab: false }`
- `paletteItems`: ordered list of `{ id, type, label, icon, defaultScale, defaultProps, enabled }` — the AI assistant can enable/disable tools, add new custom presets (e.g. a *"Великий смолоскип"* preset with `scale: [1.5, 1.5, 1.5]`), or hide unused clutter live.

### 5.4 Rust Backend API (`roningo-server`)

Server listens on `0.0.0.0:4173` (configurable via `RONINGO_PORT`), serving the repo root as static files plus `/api/*` and `/ws`:

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/health` | Returns `{ status: "ok", aiConfigured: bool, aiProvider: string, aiModel: string }` |
| `GET /api/maps` | Lists all `.json` maps in `maps/` (excluding `editor-config.json`) |
| `GET /api/maps/:id` | Reads a map JSON (sanitized `:id` matching `[a-zA-Z0-9_-]+`) |
| `PUT /api/maps/:id` | Validates & atomically writes `maps/:id.json`, broadcasts `map_updated` on `/ws` |
| `DELETE /api/maps/:id` | Deletes a map (refuses deleting last remaining map) |
| `GET /api/assets` | Lists `.glb`/`.gltf` files under `assets/` |
| `POST /api/assets` | Multipart upload of `.glb`/`.gltf` into `assets/custom/` (sanitized filename, max 50 MB) |
| `GET /api/editor-config` | Reads `maps/editor-config.json` |
| `PUT /api/editor-config` | Atomically updates `maps/editor-config.json`, broadcasts `config_updated` on `/ws` |
| `POST /api/ai/chat` | Sends user message + compact current map summary + active tool config to configured LLM provider; parses structured JSON actions; returns `{ reply, actions, applied }` (or helpful setup message if no API key configured) |
| `GET /ws` | WebSocket broadcasting `{ event: "map_updated" | "config_updated" | "asset_added", id }` whenever REST endpoints or external edits (Antigravity!) modify files in `maps/` or `assets/` |

### 5.5 Built-In AI Assistant Protocol

- **Provider Flexibility (server-side `.env`):**
  - Supports OpenAI-compatible Chat Completions (`OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, or any OpenAI-compatible base URL) **and** Google Gemini API (`GEMINI_API_KEY`).
  - Configured via `.env`: `RONINGO_AI_PROVIDER` (`openrouter` | `gemini` | `openai`), `RONINGO_AI_API_KEY`, `RONINGO_AI_MODEL`, optional `RONINGO_AI_BASE_URL`.
  - **Key Safety:** Frontend never sees or sends any API key. `.env` is gitignored.
- **Structured Actions Returned by AI:**
  The system prompt instructs the LLM to respond in Ukrainian with a JSON object `{ "reply": "...", "actions": [ ... ] }`:
  - `add_object`: `{ type, name?, position: [x,y,z], rotation?: [x,y,z], scale?: [x,y,z], props?: {} }`
  - `update_object`: `{ id, name?, position?, rotation?, scale?, props? }`
  - `delete_object`: `{ id }` or `{ type }` (e.g. remove all rocks)
  - `paint_path`: `{ material, points: [[x,z], ...], radius, opacity? }`
  - `clear_paint`: `{}`
  - `set_atmosphere`: `{ fogDensity?, moonIntensity?, rimIntensity?, palette?, background? }`
  - `set_spawn`: `{ x, y, z, rotY? }`
  - `configure_tools`: `{ visiblePanels?, addPreset?, hidePreset?, showPreset? }`
- **Execution & Safety:**
  - Frontend receives `{ reply, actions }` from `POST /api/ai/chat`, pushes the current state onto the local **Undo stack** (with an inline *"↩ Скасувати дію ШІ"* button in the chat bubble!), applies all validated actions to the scene, and auto-saves via `PUT /api/maps/:id` (and `PUT /api/editor-config` if `configure_tools` was used).
  - If the user asks for something that requires **code changes** (e.g., *"додай фізику дощу або бойового ворога"*), the AI explicitly notes that it's a code-level engine change and shows a ready prompt / saves a request note for Antigravity.

### 5.6 Editor Interaction & Mode Switching

- **Play Mode (`▶️ Грати`):**
  - Identical experience to current `Samurr` (Dual-Res ASCII shader, Ronin WASD/Shift/Space/LMB/RMB, tablet touch HUD, arena bounds from current map JSON).
  - On switching from Editor → Play: hides editor grid, selection highlight, gizmo, and `enemy_spawn` markers; places Ronin at `map.spawn` (or keeps position if testing nearby — user toggleable, default: spawn point on first play, preserve or reset via `R` key).
- **Editor Mode (`🛠️ Редактор`):**
  - Free orbit + pan + zoom camera (`Right-drag` or `Middle-drag` = orbit, `Shift+drag` or `WASD` = pan, `Wheel` = zoom).
  - Tool modes in top bar: **Вибір (`V`)**, **Поставити об’єкт (`B`)**, **Пензель карти (`P`)**, **Гумка (`X`)**.
  - Selecting an object highlights it and shows move/rotate/scale handles (drag on XZ ground plane directly, `Q`/`E` to rotate, `Shift+drag` or inspector slider for Y height, `Del` to delete, `Ctrl+D` to duplicate).
  - ASCII shader remains live in Editor mode (and user can still switch `ASCII` / `3D | ASCII` / `Чисте 3D` at any moment while editing!).

### 5.7 Concrete v0.1 Design Calls (Settled Defaults)

To keep v0.1 crisp, playable, and fast to ship (adjustable anytime by user feedback):

1. **Play-Mode Collisions & Walkable Surfaces:**
   - Solid obstacles (`cathedral`, `wall`, `fence`, `rock`, `pillar`, `tree`, and custom `glb` props with optional `props.solid !== false`) generate lightweight XZ box/circle colliders checked in `ronin.js` (slide along obstacles instead of walking through them).
   - `bridge` objects register a walkable top surface height (`getGroundHeight(x, z)`) so Ronin can run and jump across bridges cleanly.
   - Painted `water` is visual-only in v0.1 (no swimming/drowning yet).
2. **PC Editor + Tablet LAN Playtesting:**
   - Editor controls are mouse + keyboard optimized for PC.
   - Tablet/mobile devices connecting over LAN or GitHub Pages open directly into Play mode with the existing multitouch HUD (`touchControls.js`).
3. **Static GitHub Pages Mode:**
   - When `/api/health` is unreachable (e.g. GitHub Pages), `main.js` runs in clean **Play-only mode** loading `maps/cathedral.json` statically, hiding server-only Editor/AI controls without loading editor modules.
4. **`.GLB` Upload Coexistence:**
   - In **Editor mode**, uploading/dropping a self-contained `.glb` saves it to `assets/custom/` via `POST /api/assets` and places it on the map as a `glb` prop (auto-normalized so max dimension = 3.0 m with base on `y = 0`, freely scalable via Inspector).
   - In **Play mode**, dropping a `.glb` preserves the existing hero-swap auto-rig behavior (`ronin.loadCustomGLB`).
5. **Saving & Live-Reload Sync:**
   - Manual editor changes mark the map dirty (`*`) and save on **💾 Зберегти** (`Ctrl+S`); AI assistant edits auto-save immediately with an undo snapshot.
   - Server tags WebSocket broadcasts with a revision/client guard so our own saves never reset selection or Undo history; external file edits (from Antigravity) hot-reload the map automatically (with a toast notice if there were unsaved local edits).
6. **Crisp Editor Helpers Over ASCII:**
   - In Editor mode only, helpers (ground grid, selection highlight, transform handles, brush cursor ring) render in a lightweight 4th post-ASCII overlay pass (`autoClear = false`) so handles remain razor-sharp even while previewing ASCII. Play mode remains strictly the original 3-pass pipeline.

---

## 6. What's Left to the Builder

- Exact Rust crate minor versions in `Cargo.toml` (compatible with latest stable Rust from `rustup`).
- Whether transform handles use custom lightweight Three.js gizmo axes or vendored `TransformControls` (either is fine as long as it works offline with zero CDN fetches and zero bundler).
- Exact visual styling and compact layout spacing so the editor stays clean on 1280×720+ screens while collapsible on smaller screens.
- Exact `debounce` timing (~150 ms) on the `notify` file watcher to avoid duplicate WebSocket broadcasts on save.
