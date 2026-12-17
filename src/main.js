import * as THREE from 'three';
import { createAsciiPostPass } from './shaders/asciiShader.js?v=12';
import { createWorldBuilder } from './world/worldBuilder.js?v=12';
import {
  applyAiActions,
  createBlankMap,
  getGroundHeight,
  normalizeMap,
  resolvePlayerMovement,
} from './world/mapSchema.js?v=12';
import { createRoninController } from './entities/ronin.js?v=12';
import { createTouchControls } from './touchControls.js?v=12';
import { createServerBridge } from './editor/serverBridge.js?v=12';
import { createEditorController } from './editor/editorController.js?v=12';
import { createEditorUi } from './editor/editorUi.js?v=12';
import { createAiAssistantUi } from './editor/aiAssistantUi.js?v=12';

const viewport = document.getElementById('viewport');
const canvas = document.getElementById('webgl-canvas');
const toastEl = document.getElementById('toast');
const hintBar = document.getElementById('hint-bar');
const labPanel = document.getElementById('lab-panel');

let toastTimer = null;
function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
}

// 1. WebGL Renderer + Dual-Res Offscreen Render Targets
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 160);

const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat };
const sceneRT = new THREE.WebGLRenderTarget(800, 600, rtOpts);
const heroNormalRT = new THREE.WebGLRenderTarget(800, 600, {
  minFilter: THREE.NearestFilter,
  magFilter: THREE.NearestFilter,
  format: THREE.RGBAFormat,
});

const depthOnlyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
const heroNormalMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });

// 2. Core Modules
const { postScene, postCam, uniforms: postUniforms } = createAsciiPostPass(sceneRT, heroNormalRT);
const worldBuilder = createWorldBuilder(scene);
const ronin = createRoninController(scene, showToast);
const bridge = createServerBridge();

let currentMap = createBlankMap('cathedral', 'Готичний собор');
let currentConfig = null;
let isEditorMode = false;
let mapDirty = false;

function syncRoninPhysics() {
  const colliders = worldBuilder.getColliders();
  ronin.setWorldPhysics({
    bounds: currentMap.arena?.bounds,
    resolveCollision: (x, z, r, bounds) => resolvePlayerMovement(x, z, r, colliders, bounds),
    getGroundHeight: (x, z) => getGroundHeight(x, z, colliders),
  });
}

function handleResize() {
  const rect = viewport.getBoundingClientRect();
  const w = Math.max(320, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  const pr = renderer.getPixelRatio();
  const rw = Math.floor(w * pr);
  const rh = Math.floor(h * pr);
  sceneRT.setSize(rw, rh);
  heroNormalRT.setSize(rw, rh);
  postUniforms.uResolution.value.set(rw, rh);

  const gx = Math.floor(rw / postUniforms.uHeroCellSize.value);
  const gy = Math.floor(rh / postUniforms.uHeroCellSize.value);
  document.getElementById('stat-grid').textContent = `${gx} × ${gy} (герой)`;
}
window.addEventListener('resize', handleResize);

// 3. Play-Mode Controls (Keyboard + Mouse + Multitouch)
const keys = {};
let camYaw = 0.52, camPitch = 0.34, camDist = 5.4;
let targetCamYaw = camYaw, targetCamPitch = camPitch, targetCamDist = camDist;

const touchCtrl = createTouchControls({
  canvas,
  onSlash: () => { if (!isEditorMode) ronin.triggerSlash(); },
  onJump: () => { if (!isEditorMode) ronin.triggerJump(); },
  onDash: () => { if (!isEditorMode) ronin.triggerDash(camYaw, keys, touchCtrl.moveInput); },
  onOrbitDelta: (dx, dy) => {
    if (isEditorMode) return;
    targetCamYaw -= dx * 0.0085;
    targetCamPitch = Math.max(0.12, Math.min(1.15, targetCamPitch + dy * 0.007));
  },
  onZoomDelta: (delta) => {
    if (isEditorMode) return;
    targetCamDist = Math.max(3.2, Math.min(24.0, targetCamDist + delta));
  },
});

const deviceModal = document.getElementById('device-modal');
const btnInputMode = document.getElementById('btn-input-mode');
const likelyTouch = (navigator.maxTouchPoints > 0) || window.matchMedia('(pointer: coarse)').matches;
document.getElementById(likelyTouch ? 'tag-rec-touch' : 'tag-rec-pc').style.display = 'inline-block';

function updateHintBar() {
  if (isEditorMode) {
    hintBar.style.display = 'block';
    hintBar.innerHTML = '<b>ЛКМ</b> — вибір/рух/малювання • <b>Shift+ЛКМ</b> — висота Y • <b>ПКМ</b> — обертання • <b>WASD</b> — камера • <b>Q/E</b> — поворот • <b>Del</b> — видалити • <b>Ctrl+S</b> — зберегти';
  } else if (touchCtrl.isEnabled()) {
    hintBar.style.display = 'none';
  } else {
    hintBar.style.display = 'block';
    hintBar.innerHTML = '<b>WASD + Shift</b> — біг/спринт • <b>Пробіл</b> — стрибок • <b>ЛКМ / F</b> — комбо • <b>ПКМ / E</b> — перекат • <b>R</b> — на спавн';
  }
}

function applyInputMode(isTouch) {
  touchCtrl.setEnabled(isTouch && !isEditorMode);
  deviceModal.classList.add('hidden');
  btnInputMode.textContent = isTouch ? '📱 Тач' : '🖥️ ПК';
  if (isTouch) labPanel.classList.add('collapsed');
  updateHintBar();
}

document.getElementById('btn-choose-pc').addEventListener('click', () => applyInputMode(false));
document.getElementById('btn-choose-touch').addEventListener('click', () => applyInputMode(true));
btnInputMode.addEventListener('click', () => applyInputMode(!touchCtrl.isEnabled()));

// 4. RoninGo Editor Modules
let editorUi = null;
const editorCtrl = createEditorController({
  canvas,
  camera,
  worldBuilder,
  onChange: ({ map, config, rebuild, dirty }) => {
    currentMap = map;
    if (config) {
      currentConfig = config;
      editorUi?.applyConfig(currentConfig);
    }
    if (rebuild) {
      worldBuilder.rebuildFromMap(currentMap, isEditorMode, postUniforms);
      syncRoninPhysics();
    } else {
      worldBuilder.refreshColliders(currentMap);
      syncRoninPhysics();
    }
    editorCtrl.setData(currentMap, currentConfig);
    editorUi?.renderObjectList(currentMap);
    if (dirty) {
      mapDirty = true;
      editorUi?.setDirty(true);
    }
  },
  onSelect: (obj) => editorUi?.renderInspector(obj),
  onNotify: showToast,
});

async function saveCurrentMap(silent = false) {
  if (!bridge.isOnline()) return;
  try {
    await bridge.saveMap(currentMap.id, currentMap);
    mapDirty = false;
    editorUi?.setDirty(false);
    if (!silent) showToast(`💾 Карту «${currentMap.name}» збережено!`);
  } catch (err) {
    showToast(`❌ Помилка збереження: ${err.message}`);
  }
}

async function openMapById(id, resetSpawn = true) {
  try {
    const raw = await bridge.loadMap(id);
    currentMap = normalizeMap(raw);
    worldBuilder.rebuildFromMap(currentMap, isEditorMode, postUniforms);
    syncRoninPhysics();
    if (resetSpawn) ronin.setSpawn(currentMap.spawn);
    document.getElementById('sel-palette').value = String(currentMap.atmosphere.palette ?? 0);
    document.getElementById('sl-rim').value = String(currentMap.atmosphere.rimIntensity ?? 1.6);
    document.getElementById('val-rim').textContent = Number(currentMap.atmosphere.rimIntensity ?? 1.6).toFixed(2);
    mapDirty = false;
    editorCtrl.setData(currentMap, currentConfig);
    editorUi?.setDirty(false);
    editorUi?.renderObjectList(currentMap);
    editorUi?.renderInspector(null);
  } catch (err) {
    showToast(`❌ Не вдалося завантажити карту ${id}: ${err.message}`);
  }
}

editorUi = createEditorUi({
  editorCtrl,
  onSaveMap: () => saveCurrentMap(false),
  onSelectMap: async (id) => {
    if (mapDirty && !confirm('Є незбережені зміни. Перемкнути карту без збереження?')) {
      const maps = await bridge.listMaps();
      editorUi.renderMapList(maps, currentMap.id);
      return;
    }
    await openMapById(id, true);
    showToast(`🗺️ Відкрито карту: ${currentMap.name}`);
  },
  onCreateMap: async (id, name) => {
    const fresh = createBlankMap(id, name);
    try {
      await bridge.saveMap(id, fresh);
      const maps = await bridge.listMaps();
      editorUi.renderMapList(maps, id);
      await openMapById(id, true);
      showToast(`✨ Створено нову карту: ${name}`);
    } catch (err) {
      showToast(`❌ Помилка створення карти: ${err.message}`);
    }
  },
  onUploadGlbProp: async (file) => {
    try {
      showToast(`⏳ Завантаження ${file.name}...`);
      const res = await bridge.uploadGlb(file);
      const assets = await bridge.listAssets();
      editorUi.renderAssets(assets);
      editorCtrl.setActivePreset({
        type: 'glb',
        label: res.name.replace(/\.glb$/i, ''),
        defaultScale: [1, 1, 1],
        defaultProps: { url: res.url, solid: true },
      });
      editorCtrl.setTool('place');
      editorUi.setToolButtons('place');
      showToast(`📦 ${res.name} додано! Клікни на карту, щоб поставити.`);
    } catch (err) {
      showToast(`❌ ${err.message}`);
    }
  },
  onClearPaint: () => {
    editorCtrl.pushUndo();
    currentMap.groundPaint.strokes = [];
    worldBuilder.brushEngine.redrawAll(currentMap.groundPaint);
    mapDirty = true;
    editorUi.setDirty(true);
    showToast('🧹 Малювання землі очищено');
  },
  onMapMutated: ({ rebuild, atmosphereOnly, transformObj, dirty }) => {
    if (atmosphereOnly) {
      worldBuilder.applyAtmosphere(currentMap.atmosphere, postUniforms);
    } else if (transformObj) {
      worldBuilder.updateSingleObjectTransform(transformObj);
      worldBuilder.refreshColliders(currentMap);
      editorCtrl.refreshSelectionHelper();
      syncRoninPhysics();
    } else if (rebuild) {
      worldBuilder.rebuildFromMap(currentMap, isEditorMode, postUniforms);
      syncRoninPhysics();
    } else {
      worldBuilder.refreshColliders(currentMap);
      syncRoninPhysics();
    }
    if (dirty) {
      mapDirty = true;
      editorUi.setDirty(true);
    }
  },
});

const aiUi = createAiAssistantUi({
  bridge,
  getContext: () => ({ map: currentMap, editorConfig: currentConfig }),
  onApplyActions: async (actions) => {
    editorCtrl.pushUndo();
    const res = applyAiActions(currentMap, currentConfig, actions);
    if (res.appliedCount === 0) return 0;
    currentMap = res.map;
    currentConfig = res.editorConfig;
    editorCtrl.setData(currentMap, currentConfig);

    if (res.mapChanged) {
      worldBuilder.rebuildFromMap(currentMap, isEditorMode, postUniforms);
      syncRoninPhysics();
      editorUi.renderObjectList(currentMap);
      editorUi.renderInspector(null);
      await saveCurrentMap(true);
    }
    if (res.configChanged) {
      editorUi.applyConfig(currentConfig);
      await bridge.saveEditorConfig(currentConfig).catch(() => {});
    }
    showToast(`🤖 AI виконав дій: ${res.appliedCount}`);
    return res.appliedCount;
  },
  onUndo: async () => {
    const snap = editorCtrl.undo();
    if (snap) {
      await saveCurrentMap(true);
      if (snap.config) await bridge.saveEditorConfig(snap.config).catch(() => {});
    }
  },
});

function setAppMode(editorFlag) {
  isEditorMode = !!editorFlag && bridge.isOnline();
  document.getElementById('btn-mode-editor').classList.toggle('active', isEditorMode);
  document.getElementById('btn-mode-play').classList.toggle('active', !isEditorMode);
  editorCtrl.setEnabled(isEditorMode);
  editorUi.setVisible(isEditorMode);
  worldBuilder.setEditorMode(isEditorMode);

  if (isEditorMode) {
    touchCtrl.setEnabled(false);
    labPanel.classList.add('collapsed');
  } else {
    ronin.setSpawn(currentMap.spawn);
    if (likelyTouch) touchCtrl.setEnabled(true);
  }
  updateHintBar();
}

document.getElementById('btn-mode-editor').addEventListener('click', () => setAppMode(true));
document.getElementById('btn-mode-play').addEventListener('click', () => setAppMode(false));

// Keyboard shortcuts (shared Play + Editor, ignored when typing in inputs)
function isTyping(e) {
  const tag = e.target?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

window.addEventListener('keydown', (e) => {
  if (isTyping(e)) return;
  keys[e.code] = true;

  if (isEditorMode) {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); saveCurrentMap(false); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); editorCtrl.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); editorCtrl.redo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') { e.preventDefault(); editorCtrl.duplicateSelected(); return; }
    if (e.code === 'KeyV') { editorCtrl.setTool('select'); editorUi.setToolButtons('select'); return; }
    if (e.code === 'KeyB') { editorCtrl.setTool('place'); editorUi.setToolButtons('place'); return; }
    if (e.code === 'KeyP') { editorCtrl.setTool('brush'); editorUi.setToolButtons('brush'); return; }
    if (e.code === 'KeyX') { editorCtrl.setTool('eraser'); editorUi.setToolButtons('eraser'); return; }
    if (e.code === 'KeyQ') { editorCtrl.rotateSelected(-Math.PI / 12); return; }
    if (e.code === 'KeyE') { editorCtrl.rotateSelected(Math.PI / 12); return; }
    if (e.code === 'Delete' || e.code === 'Backspace') { editorCtrl.deleteSelected(); return; }
    return;
  }

  if (e.code === 'Space') { e.preventDefault(); ronin.triggerJump(); }
  if (e.code === 'KeyF' || e.code === 'KeyJ') { ronin.triggerSlash(); }
  if (e.code === 'KeyE' || e.code === 'ControlLeft') { ronin.triggerDash(camYaw, keys, touchCtrl.moveInput); }
  if (e.code === 'KeyR') { ronin.setSpawn(currentMap.spawn); showToast('↩ Повернуто на спавн'); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

// Play-mode mouse controls
let dragging = false, lastX = 0, lastY = 0, dragMoved = false;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  if (isEditorMode || e.pointerType === 'touch' || e.pointerType === 'pen') return;
  if (e.button === 2) { ronin.triggerDash(camYaw, keys, touchCtrl.moveInput); return; }
  dragging = true; dragMoved = false; lastX = e.clientX; lastY = e.clientY;
});
window.addEventListener('pointermove', (e) => {
  if (isEditorMode || !dragging || e.pointerType === 'touch' || e.pointerType === 'pen') return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  if (Math.hypot(dx, dy) > 4) dragMoved = true;
  lastX = e.clientX; lastY = e.clientY;
  targetCamYaw -= dx * 0.007;
  targetCamPitch = Math.max(0.12, Math.min(1.15, targetCamPitch + dy * 0.006));
});
window.addEventListener('pointerup', (e) => {
  if (isEditorMode || e.pointerType === 'touch' || e.pointerType === 'pen') return;
  if (dragging && !dragMoved) ronin.triggerSlash();
  dragging = false;
});
canvas.addEventListener('wheel', (e) => {
  if (isEditorMode) return;
  e.preventDefault();
  targetCamDist = Math.max(3.2, Math.min(24.0, targetCamDist + e.deltaY * 0.008));
}, { passive: false });

// Shader Lab Controls
function setViewMode(m) {
  postUniforms.uViewMode.value = m;
  document.getElementById('mode-ascii').classList.toggle('active', m === 0);
  document.getElementById('mode-split').classList.toggle('active', m === 1);
  document.getElementById('mode-raw').classList.toggle('active', m === 2);
  document.getElementById('split-badges').classList.toggle('show', m === 1);
}
document.getElementById('mode-ascii').addEventListener('click', () => setViewMode(0));
document.getElementById('mode-split').addEventListener('click', () => setViewMode(1));
document.getElementById('mode-raw').addEventListener('click', () => setViewMode(2));

document.getElementById('cam-close').addEventListener('click', (e) => {
  targetCamDist = 5.4; targetCamPitch = 0.34; targetCamYaw = 0.52;
  e.target.classList.add('active');
  document.getElementById('cam-iso').classList.remove('active');
});
document.getElementById('cam-iso').addEventListener('click', (e) => {
  targetCamDist = 17.5; targetCamPitch = 0.72; targetCamYaw = 0.65;
  e.target.classList.add('active');
  document.getElementById('cam-close').classList.remove('active');
});

document.getElementById('btn-toggle-lab').addEventListener('click', () => {
  labPanel.classList.toggle('collapsed');
});

document.getElementById('sl-hero-cell').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  postUniforms.uHeroCellSize.value = v;
  document.getElementById('val-hero-cell').textContent = `${v} px`;
  handleResize();
});
document.getElementById('sl-cell').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  postUniforms.uWorldCellSize.value = v;
  document.getElementById('val-cell').textContent = `${v} px`;
});
document.getElementById('sl-contrast').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  postUniforms.uContrast.value = v;
  document.getElementById('val-contrast').textContent = v.toFixed(2);
});
document.getElementById('sl-edge').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  postUniforms.uEdgeWeight.value = v;
  document.getElementById('val-edge').textContent = `${Math.round(v * 100)}%`;
});
document.getElementById('sl-rim').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  worldBuilder.rimLight.intensity = v;
  currentMap.atmosphere.rimIntensity = v;
  document.getElementById('val-rim').textContent = v.toFixed(2);
});
document.getElementById('sel-palette').addEventListener('change', (e) => {
  const v = Number(e.target.value);
  postUniforms.uPalette.value = v;
  currentMap.atmosphere.palette = v;
});

// GLB Drag & Drop (mode-aware: Editor = upload world prop, Play = swap playable hero)
const glbInput = document.getElementById('glb-input');
const btnReset = document.getElementById('btn-reset-ronin');
const onHeroGlbPick = (file) => ronin.loadCustomGLB(file, () => { btnReset.style.display = 'inline-flex'; });

document.getElementById('btn-load-glb').addEventListener('click', () => {
  if (isEditorMode) document.getElementById('ed-glb-prop-input').click();
  else glbInput.click();
});
document.getElementById('btn-pick-glb2').addEventListener('click', () => glbInput.click());
glbInput.addEventListener('change', (e) => { if (e.target.files[0]) onHeroGlbPick(e.target.files[0]); });
btnReset.addEventListener('click', () => {
  ronin.resetToRonin();
  btnReset.style.display = 'none';
});

const dropOverlay = document.getElementById('drop-overlay');
const dropOverlayText = document.getElementById('drop-overlay-text');
viewport.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropOverlayText.textContent = isEditorMode
    ? 'Відпустіть .GLB, щоб завантажити об’єкт у палітру карти RoninGo!'
    : 'Відпустіть .GLB / .GLTF, щоб замінити модель героя!';
  dropOverlay.classList.add('show');
});
viewport.addEventListener('dragleave', (e) => { if (e.target === dropOverlay) dropOverlay.classList.remove('show'); });
viewport.addEventListener('drop', (e) => {
  e.preventDefault();
  dropOverlay.classList.remove('show');
  const file = e.dataTransfer.files?.[0];
  if (!file) return;
  if (isEditorMode && bridge.isOnline()) {
    bridge.uploadGlb(file).then(async (res) => {
      const assets = await bridge.listAssets();
      editorUi.renderAssets(assets);
      editorCtrl.setActivePreset({
        type: 'glb',
        label: res.name.replace(/\.glb$/i, ''),
        defaultScale: [1, 1, 1],
        defaultProps: { url: res.url, solid: true },
      });
      editorCtrl.setTool('place');
      editorUi.setToolButtons('place');
      showToast(`📦 ${res.name} додано! Клікни на карту, щоб поставити.`);
    }).catch((err) => showToast(`❌ ${err.message}`));
  } else {
    onHeroGlbPick(file);
  }
});

// 5. Bootstrap: Probe Rust Server & Load Map
async function bootstrap() {
  handleResize();
  const health = await bridge.probeServer();
  aiUi.setStatus(health);

  if (health.online) {
    document.getElementById('ed-mode-switch').classList.add('online');
    document.getElementById('engine-tag').textContent = 'RUST STUDIO';

    const [maps, cfg, assets] = await Promise.all([
      bridge.listMaps(),
      bridge.loadEditorConfig().catch(() => null),
      bridge.listAssets().catch(() => []),
    ]);
    currentConfig = cfg;
    if (currentConfig) editorUi.applyConfig(currentConfig);
    editorUi.renderAssets(assets);

    const initialId = maps.some((m) => m.id === 'cathedral') ? 'cathedral' : (maps[0]?.id || 'cathedral');
    editorUi.renderMapList(maps, initialId);
    await openMapById(initialId, true);

    // Desktop starts in Editor mode; Tablet over LAN starts directly in Play mode
    setAppMode(!likelyTouch);
    if (likelyTouch) {
      applyInputMode(true);
    }

    bridge.connectLiveReload(async (evt) => {
      if (evt.event === 'map_updated' && evt.id === currentMap.id) {
        if (mapDirty) {
          showToast('🔄 Зовнішнє оновлення карти (Antigravity) — застосовано!');
        } else {
          showToast('🔄 Карта оновлена наживо!');
        }
        await openMapById(currentMap.id, false);
      } else if (evt.event === 'config_updated') {
        currentConfig = await bridge.loadEditorConfig().catch(() => currentConfig);
        if (currentConfig) editorUi.applyConfig(currentConfig);
        showToast('🛠️ Панель інструментів оновлена наживо!');
      } else if (evt.event === 'asset_added') {
        const list = await bridge.listAssets().catch(() => []);
        editorUi.renderAssets(list);
      }
    });
  } else {
    // Static GitHub Pages fallback (Play-only)
    document.getElementById('engine-tag').textContent = '3D GLSL ENGINE';
    await openMapById('cathedral', true);
    setAppMode(false);
    deviceModal.classList.remove('hidden');
  }
}

bootstrap();

// 6. Main Render Loop (3-pass Dual-Res ASCII + optional 4th crisp Editor overlay pass)
let prevTs = 0, fpsFrames = 0, fpsAccum = 0;
const smoothLookTarget = new THREE.Vector3(0, 1.35, 0);

function renderHeroNormalMask() {
  const prevBg = scene.background;
  const prevFog = scene.fog;
  const prevAutoClear = renderer.autoClear;

  scene.background = null;
  scene.fog = null;
  renderer.setRenderTarget(heroNormalRT);
  renderer.setClearColor(0x000000, 0);
  renderer.clear(true, true, false);
  renderer.autoClear = false;

  const heroVis = ronin.root.visible;
  const capeVis = ronin.capeMesh.visible;
  ronin.root.visible = false;
  ronin.capeMesh.visible = false;
  scene.overrideMaterial = depthOnlyMat;
  renderer.render(scene, camera);

  const worldVis = worldBuilder.worldGroup.visible;
  worldBuilder.worldGroup.visible = false;
  ronin.root.visible = heroVis;
  ronin.capeMesh.visible = capeVis;
  ronin.setFxVisible(false);
  scene.overrideMaterial = heroNormalMat;
  renderer.render(scene, camera);
  ronin.setFxVisible(true);

  scene.overrideMaterial = null;
  worldBuilder.worldGroup.visible = worldVis;
  scene.background = prevBg;
  scene.fog = prevFog;
  renderer.autoClear = prevAutoClear;
}

function animate(ts) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, prevTs ? (ts - prevTs) / 1000 : 0.016);
  prevTs = ts;
  const t = ts * 0.001;

  fpsFrames++; fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    document.getElementById('stat-fps').textContent = String(Math.round(fpsFrames / fpsAccum));
    fpsFrames = 0; fpsAccum = 0;
  }

  if (isEditorMode) {
    // Freeze Ronin in idle breathing pose at spawn while editing
    const emptyKeys = {};
    ronin.update(t, dt, emptyKeys, camYaw, null);
    worldBuilder.updateWorld(t, dt, ronin.root.position, false);
    editorCtrl.updateCamera(dt, keys);
  } else {
    const state = ronin.update(t, dt, keys, camYaw, touchCtrl.moveInput);
    worldBuilder.updateWorld(t, dt, ronin.root.position, state.isSlashing);

    camYaw += (targetCamYaw - camYaw) * Math.min(1, dt * 8);
    camPitch += (targetCamPitch - camPitch) * Math.min(1, dt * 8);
    camDist += (targetCamDist - camDist) * Math.min(1, dt * 8);

    const desiredLookX = ronin.root.position.x;
    const desiredLookY = 1.32 + ronin.root.position.y * 0.65;
    const desiredLookZ = ronin.root.position.z - (camDist > 11 ? 2.2 : 0);
    const camLerp = Math.min(1, dt * 9.5);
    smoothLookTarget.x += (desiredLookX - smoothLookTarget.x) * camLerp;
    smoothLookTarget.y += (desiredLookY - smoothLookTarget.y) * camLerp;
    smoothLookTarget.z += (desiredLookZ - smoothLookTarget.z) * camLerp;

    const sx = state.shake > 0 ? (Math.random() - 0.5) * state.shake * 0.35 : 0;
    const sy = state.shake > 0 ? (Math.random() - 0.5) * state.shake * 0.35 : 0;
    const dynDist = camDist + state.speedRatio * 0.55;

    camera.position.set(
      smoothLookTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * dynDist + sx,
      smoothLookTarget.y + Math.sin(camPitch) * dynDist + sy,
      smoothLookTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * dynDist
    );
    camera.lookAt(smoothLookTarget);
  }

  // Pass 1: Full 3D Scene
  renderer.setRenderTarget(sceneRT);
  renderer.setClearColor(scene.background || 0x06080e, 1);
  renderer.clear();
  renderer.render(scene, camera);

  // Pass 2: Hero 3D Normals + Z-Occlusion Mask
  renderHeroNormalMask();

  // Pass 3: Dual-Res GLSL ASCII Post-Pass
  renderer.setRenderTarget(null);
  renderer.render(postScene, postCam);

  // Pass 4 (Editor Mode ONLY): Crisp grid, selection box, spawn & brush cursor over ASCII
  if (isEditorMode) {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(editorCtrl.overlayScene, camera);
    renderer.autoClear = prevAutoClear;
  }
}

requestAnimationFrame(animate);
