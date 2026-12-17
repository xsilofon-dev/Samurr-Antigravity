import * as THREE from 'three';
import { cloneJson, normalizeObject } from '../world/mapSchema.js';

/**
 * 3D Editor interaction controller + 4th-pass crisp helper overlay scene
 * (rendered after the ASCII shader so grid, selection box, and brush ring stay sharp).
 */
export function createEditorController({ canvas, camera, worldBuilder, onChange, onSelect, onNotify }) {
  const overlayScene = new THREE.Scene();

  // 1. Crisp ground grid (only visible in Editor mode)
  const grid = new THREE.GridHelper(60, 60, 0xf59e0b, 0x2a3448);
  grid.position.y = 0.02;
  grid.material.transparent = true;
  grid.material.opacity = 0.35;
  overlayScene.add(grid);

  // 2. Spawn marker (golden ring + forward arrow)
  const spawnMarker = new THREE.Group();
  const spawnRing = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 0.62, 24),
    new THREE.MeshBasicMaterial({ color: 0x5eead4, side: THREE.DoubleSide })
  );
  spawnRing.rotation.x = -Math.PI / 2;
  spawnRing.position.y = 0.05;
  spawnMarker.add(spawnRing);
  const spawnArrow = new THREE.Mesh(
    new THREE.ConeGeometry(0.22, 0.65, 6),
    new THREE.MeshBasicMaterial({ color: 0x5eead4 })
  );
  spawnArrow.rotation.x = Math.PI / 2;
  spawnArrow.position.set(0, 0.25, 0.72);
  spawnMarker.add(spawnArrow);
  overlayScene.add(spawnMarker);

  // 3. Selection bounding box wireframe + XZ drag crosshair
  const selBox = new THREE.Box3();
  const selHelper = new THREE.Box3Helper(selBox, 0xf59e0b);
  selHelper.visible = false;
  overlayScene.add(selHelper);

  // 4. Brush / placement cursor ring on the ground
  const cursorRing = new THREE.Mesh(
    new THREE.RingGeometry(0.92, 1.0, 32),
    new THREE.MeshBasicMaterial({ color: 0x5eead4, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
  );
  cursorRing.rotation.x = -Math.PI / 2;
  cursorRing.position.y = 0.06;
  cursorRing.visible = false;
  overlayScene.add(cursorRing);

  // State
  let enabled = false;
  let currentMap = null;
  let currentConfig = null;
  let tool = 'select'; // 'select' | 'place' | 'brush' | 'eraser'
  let activePreset = { type: 'lantern', label: 'Ліхтар', defaultScale: [1, 1, 1], defaultProps: { lightColor: '#ff9d2e', intensity: 1.6, solid: true } };
  let brushMaterial = 'stone_road';
  let brushRadius = 2.2;
  let brushOpacity = 0.85;
  let snapToGrid = true;
  let selectedId = null;

  // Editor orbit/pan camera state
  const camTarget = new THREE.Vector3(0, 0.6, -2);
  let camYaw = 0.55;
  let camPitch = 0.68;
  let camDist = 18.0;

  // Undo/Redo stack
  const undoStack = [];
  const redoStack = [];
  const MAX_HISTORY = 40;

  function pushUndo() {
    if (!currentMap) return;
    undoStack.push({
      map: cloneJson(currentMap),
      config: currentConfig ? cloneJson(currentConfig) : null,
    });
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  }

  function undo() {
    if (undoStack.length === 0) {
      onNotify?.('Немає дій для скасування');
      return null;
    }
    redoStack.push({
      map: cloneJson(currentMap),
      config: currentConfig ? cloneJson(currentConfig) : null,
    });
    const snap = undoStack.pop();
    currentMap = snap.map;
    if (snap.config) currentConfig = snap.config;
    refreshSelectionHelper();
    onChange?.({ map: currentMap, config: currentConfig, rebuild: true, dirty: true });
    onNotify?.('↩ Скасовано');
    return snap;
  }

  function redo() {
    if (redoStack.length === 0) {
      onNotify?.('Немає дій для повтору');
      return null;
    }
    undoStack.push({
      map: cloneJson(currentMap),
      config: currentConfig ? cloneJson(currentConfig) : null,
    });
    const snap = redoStack.pop();
    currentMap = snap.map;
    if (snap.config) currentConfig = snap.config;
    refreshSelectionHelper();
    onChange?.({ map: currentMap, config: currentConfig, rebuild: true, dirty: true });
    onNotify?.('↪ Повторено');
    return snap;
  }

  function setData(map, config) {
    currentMap = map;
    if (config) currentConfig = config;
    if (selectedId && !currentMap?.objects?.some((o) => o.id === selectedId)) {
      selectedId = null;
      onSelect?.(null);
    }
    syncMarkers();
  }

  function syncMarkers() {
    if (!currentMap) return;
    const sp = currentMap.spawn || { x: 0, y: 0, z: 1.5, rotY: 0 };
    spawnMarker.position.set(sp.x, sp.y, sp.z);
    spawnMarker.rotation.y = sp.rotY || 0;
    refreshSelectionHelper();
  }

  function refreshSelectionHelper() {
    if (!enabled || !selectedId) {
      selHelper.visible = false;
      return;
    }
    const mesh = worldBuilder.getObjectMesh(selectedId);
    if (!mesh) {
      selHelper.visible = false;
      return;
    }
    selBox.setFromObject(mesh);
    if (selBox.isEmpty()) {
      selHelper.visible = false;
      return;
    }
    selHelper.visible = true;
  }

  function selectObject(id) {
    selectedId = id || null;
    refreshSelectionHelper();
    const obj = selectedId ? currentMap?.objects?.find((o) => o.id === selectedId) || null : null;
    onSelect?.(obj);
  }

  // Raycasting helpers
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPt = new THREE.Vector3();

  function setRayFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndc, camera);
  }

  function raycastGround(e) {
    setRayFromEvent(e);
    return raycaster.ray.intersectPlane(groundPlane, hitPt) ? hitPt.clone() : null;
  }

  function raycastObject(e) {
    setRayFromEvent(e);
    const hits = raycaster.intersectObjects(worldBuilder.getPickables(), true);
    for (const h of hits) {
      let cur = h.object;
      while (cur) {
        if (cur.userData && cur.userData.objectId) return cur.userData.objectId;
        cur = cur.parent;
      }
    }
    return null;
  }

  function snapVal(v) {
    return snapToGrid ? Math.round(v * 2) / 2 : Math.round(v * 100) / 100;
  }

  // Pointer interaction state
  let modeDrag = null; // 'orbit' | 'pan' | 'move_obj' | 'brush'
  let lastX = 0, lastY = 0;
  let dragObjOffset = new THREE.Vector3();
  let dragObjStartY = 0;
  let dragMovedObj = false;
  let activeStroke = null;

  canvas.addEventListener('pointerdown', (e) => {
    if (!enabled || !currentMap) return;
    if (e.pointerType === 'touch' || e.pointerType === 'pen') return;

    lastX = e.clientX;
    lastY = e.clientY;

    // Right or Middle drag: orbit (Shift = pan)
    if (e.button === 2 || e.button === 1) {
      modeDrag = e.shiftKey || e.button === 1 ? 'pan' : 'orbit';
      return;
    }

    if (e.button !== 0) return;

    if (tool === 'place') {
      const pt = raycastGround(e);
      if (!pt) return;
      pushUndo();
      const obj = normalizeObject({
        type: activePreset.type,
        name: activePreset.label || activePreset.type,
        position: [snapVal(pt.x), 0, snapVal(pt.z)],
        rotation: [0, 0, 0],
        scale: [...(activePreset.defaultScale || [1, 1, 1])],
        props: { ...(activePreset.defaultProps || {}) },
      }, currentMap.objects.length);
      currentMap.objects.push(obj);
      onChange?.({ map: currentMap, rebuild: true, dirty: true });
      selectObject(obj.id);
      return;
    }

    if (tool === 'brush' || tool === 'eraser') {
      const pt = raycastGround(e);
      if (!pt) return;
      pushUndo();
      activeStroke = {
        material: tool === 'eraser' ? 'eraser' : brushMaterial,
        points: [[Number(pt.x.toFixed(2)), Number(pt.z.toFixed(2))]],
        radius: brushRadius,
        opacity: tool === 'eraser' ? 1.0 : brushOpacity,
      };
      worldBuilder.brushEngine.paintIncremental(activeStroke);
      modeDrag = 'brush';
      return;
    }

    // Select & move
    const hitId = raycastObject(e);
    selectObject(hitId);
    if (hitId) {
      const obj = currentMap.objects.find((o) => o.id === hitId);
      const pt = raycastGround(e);
      if (obj && pt) {
        dragObjOffset.set(obj.position[0] - pt.x, 0, obj.position[2] - pt.z);
        dragObjStartY = obj.position[1];
        dragMovedObj = false;
        modeDrag = 'move_obj';
      }
    }
  });

  window.addEventListener('pointermove', (e) => {
    if (!enabled || !currentMap) return;

    // Update ground cursor preview
    if (tool === 'brush' || tool === 'eraser' || tool === 'place') {
      const pt = raycastGround(e);
      if (pt) {
        cursorRing.visible = true;
        cursorRing.position.set(tool === 'place' ? snapVal(pt.x) : pt.x, 0.06, tool === 'place' ? snapVal(pt.z) : pt.z);
        const rad = tool === 'place' ? 0.85 : brushRadius;
        cursorRing.scale.setScalar(rad);
        cursorRing.material.color.setHex(tool === 'eraser' ? 0xf43f5e : (tool === 'place' ? 0xf59e0b : 0x5eead4));
      } else {
        cursorRing.visible = false;
      }
    } else {
      cursorRing.visible = false;
    }

    if (!modeDrag) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    if (modeDrag === 'orbit') {
      camYaw -= dx * 0.007;
      camPitch = Math.max(0.16, Math.min(1.42, camPitch + dy * 0.006));
      return;
    }

    if (modeDrag === 'pan') {
      const panSpd = camDist * 0.0018;
      const rightX = Math.cos(camYaw);
      const rightZ = -Math.sin(camYaw);
      const fwdX = -Math.sin(camYaw);
      const fwdZ = -Math.cos(camYaw);
      camTarget.x -= (rightX * dx - fwdX * dy) * panSpd;
      camTarget.z -= (rightZ * dx - fwdZ * dy) * panSpd;
      return;
    }

    if (modeDrag === 'move_obj' && selectedId) {
      const obj = currentMap.objects.find((o) => o.id === selectedId);
      if (!obj) return;
      if (!dragMovedObj && Math.hypot(dx, dy) > 1) {
        pushUndo();
        dragMovedObj = true;
      }
      if (e.shiftKey) {
        obj.position[1] = Math.max(-5, Math.min(25, Number((obj.position[1] - dy * 0.04).toFixed(2))));
      } else {
        const pt = raycastGround(e);
        if (pt) {
          obj.position[0] = snapVal(pt.x + dragObjOffset.x);
          obj.position[2] = snapVal(pt.z + dragObjOffset.z);
        }
      }
      worldBuilder.updateSingleObjectTransform(obj);
      worldBuilder.refreshColliders(currentMap);
      refreshSelectionHelper();
      onSelect?.(obj);
      onChange?.({ map: currentMap, rebuild: false, dirty: true });
      return;
    }

    if (modeDrag === 'brush' && activeStroke) {
      const pt = raycastGround(e);
      if (!pt) return;
      const lastPt = activeStroke.points[activeStroke.points.length - 1];
      if (Math.hypot(pt.x - lastPt[0], pt.z - lastPt[1]) >= Math.max(0.25, brushRadius * 0.22)) {
        const np = [Number(pt.x.toFixed(2)), Number(pt.z.toFixed(2))];
        activeStroke.points.push(np);
        worldBuilder.brushEngine.paintIncremental({
          material: activeStroke.material,
          points: [lastPt, np],
          radius: activeStroke.radius,
          opacity: activeStroke.opacity,
        });
      }
    }
  });

  window.addEventListener('pointerup', () => {
    if (!enabled) return;
    if (modeDrag === 'brush' && activeStroke) {
      currentMap.groundPaint.strokes.push(activeStroke);
      activeStroke = null;
      onChange?.({ map: currentMap, rebuild: false, dirty: true });
    }
    modeDrag = null;
  });

  canvas.addEventListener('wheel', (e) => {
    if (!enabled) return;
    e.preventDefault();
    camDist = Math.max(4.0, Math.min(48.0, camDist + e.deltaY * 0.015));
  }, { passive: false });

  function deleteSelected() {
    if (!selectedId || !currentMap) return;
    pushUndo();
    currentMap.objects = currentMap.objects.filter((o) => o.id !== selectedId);
    selectObject(null);
    onChange?.({ map: currentMap, rebuild: true, dirty: true });
  }

  function duplicateSelected() {
    if (!selectedId || !currentMap) return;
    const orig = currentMap.objects.find((o) => o.id === selectedId);
    if (!orig) return;
    pushUndo();
    const copy = cloneJson(orig);
    copy.id = `obj_${copy.type}_${Date.now().toString(36)}`;
    copy.name = `${copy.name} (копія)`;
    copy.position[0] = snapVal(copy.position[0] + 1.5);
    currentMap.objects.push(copy);
    onChange?.({ map: currentMap, rebuild: true, dirty: true });
    selectObject(copy.id);
  }

  function rotateSelected(deltaRad) {
    if (!selectedId || !currentMap) return;
    const obj = currentMap.objects.find((o) => o.id === selectedId);
    if (!obj) return;
    pushUndo();
    obj.rotation[1] = Number((obj.rotation[1] + deltaRad).toFixed(3));
    worldBuilder.updateSingleObjectTransform(obj);
    worldBuilder.refreshColliders(currentMap);
    refreshSelectionHelper();
    onSelect?.(obj);
    onChange?.({ map: currentMap, rebuild: false, dirty: true });
  }

  function updateCamera(dt, keys) {
    if (!enabled) return;
    const panSpd = (keys['ShiftLeft'] || keys['ShiftRight'] ? 22 : 12) * dt;
    const fwdX = -Math.sin(camYaw), fwdZ = -Math.cos(camYaw);
    const rightX = Math.cos(camYaw), rightZ = -Math.sin(camYaw);

    if (keys['KeyW'] || keys['ArrowUp'])    { camTarget.x += fwdX * panSpd; camTarget.z += fwdZ * panSpd; }
    if (keys['KeyS'] || keys['ArrowDown'])  { camTarget.x -= fwdX * panSpd; camTarget.z -= fwdZ * panSpd; }
    if (keys['KeyA'] || keys['ArrowLeft'])  { camTarget.x -= rightX * panSpd; camTarget.z -= rightZ * panSpd; }
    if (keys['KeyD'] || keys['ArrowRight']) { camTarget.x += rightX * panSpd; camTarget.z += rightZ * panSpd; }

    camera.position.set(
      camTarget.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
      camTarget.y + Math.sin(camPitch) * camDist,
      camTarget.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist
    );
    camera.lookAt(camTarget);
  }

  function setEnabled(flag) {
    enabled = !!flag;
    grid.visible = enabled;
    spawnMarker.visible = enabled;
    if (!enabled) {
      selHelper.visible = false;
      cursorRing.visible = false;
      modeDrag = null;
      activeStroke = null;
    } else {
      syncMarkers();
    }
  }

  return {
    overlayScene,
    setEnabled,
    isEnabled: () => enabled,
    setData,
    syncMarkers,
    refreshSelectionHelper,
    pushUndo,
    undo,
    redo,
    setTool: (t) => { tool = t; if (t !== 'brush' && t !== 'eraser' && t !== 'place') cursorRing.visible = false; },
    getTool: () => tool,
    setActivePreset: (p) => { activePreset = p; },
    getActivePreset: () => activePreset,
    setBrushMaterial: (m) => { brushMaterial = m; },
    setBrushRadius: (r) => { brushRadius = r; },
    setBrushOpacity: (o) => { brushOpacity = o; },
    setSnapToGrid: (s) => { snapToGrid = !!s; },
    selectObject,
    getSelectedId: () => selectedId,
    deleteSelected,
    duplicateSelected,
    rotateSelected,
    updateCamera,
  };
}
