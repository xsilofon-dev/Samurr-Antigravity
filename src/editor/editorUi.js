import { BRUSH_MATERIALS } from '../world/mapSchema.js';

/**
 * Renders and wires all Ukrainian RoninGo Studio panels dynamically from editor-config.json.
 */
export function createEditorUi({
  editorCtrl,
  onSaveMap,
  onSelectMap,
  onCreateMap,
  onUploadGlbProp,
  onClearPaint,
  onMapMutated,
}) {
  const leftDock = document.getElementById('ed-left-dock');
  const rightDock = document.getElementById('ed-right-dock');
  const paletteGrid = document.getElementById('ed-palette-grid');
  const customAssetsList = document.getElementById('ed-custom-assets');
  const objListEl = document.getElementById('ed-object-list');
  const inspectorBody = document.getElementById('ed-inspector-body');
  const brushSwatches = document.getElementById('ed-brush-swatches');
  const mapSelect = document.getElementById('ed-map-select');
  const btnSave = document.getElementById('btn-ed-save');

  const secPalette = document.getElementById('sec-ed-palette');
  const secInspector = document.getElementById('sec-ed-inspector');
  const secBrush = document.getElementById('sec-ed-brush');
  const aiPanel = document.getElementById('ed-ai-panel');

  let currentMap = null;
  let currentConfig = null;
  let selectedObj = null;

  function setToolButtons(activeTool) {
    for (const t of ['select', 'place', 'brush', 'eraser']) {
      document.getElementById(`tool-${t}`)?.classList.toggle('active', t === activeTool);
    }
  }

  for (const t of ['select', 'place', 'brush', 'eraser']) {
    document.getElementById(`tool-${t}`)?.addEventListener('click', () => {
      editorCtrl.setTool(t);
      setToolButtons(t);
    });
  }

  document.getElementById('btn-ed-undo')?.addEventListener('click', () => editorCtrl.undo());
  document.getElementById('btn-ed-redo')?.addEventListener('click', () => editorCtrl.redo());
  btnSave?.addEventListener('click', () => onSaveMap?.());

  mapSelect?.addEventListener('change', (e) => {
    if (e.target.value) onSelectMap?.(e.target.value);
  });

  document.getElementById('btn-ed-new-map')?.addEventListener('click', () => {
    const raw = prompt('Назва нової карти (латиниця/цифри, наприклад forest_boss):');
    if (!raw) return;
    const id = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    if (!id) return;
    onCreateMap?.(id, raw.trim());
  });

  // Upload GLB prop button
  const glbPropInput = document.getElementById('ed-glb-prop-input');
  document.getElementById('btn-ed-upload-glb')?.addEventListener('click', () => glbPropInput?.click());
  glbPropInput?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) {
      onUploadGlbProp?.(e.target.files[0]);
      e.target.value = '';
    }
  });

  // Snap toggle
  document.getElementById('chk-ed-snap')?.addEventListener('change', (e) => {
    editorCtrl.setSnapToGrid(e.target.checked);
  });

  // Brush controls
  function buildBrushSwatches() {
    if (!brushSwatches) return;
    brushSwatches.innerHTML = '';
    Object.entries(BRUSH_MATERIALS).forEach(([key, info], idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ed-swatch${idx === 0 ? ' active' : ''}`;
      btn.innerHTML = `<span class="sw-dot" style="background:${info.color}"></span><span>${info.label}</span>`;
      btn.addEventListener('click', () => {
        brushSwatches.querySelectorAll('.ed-swatch').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        editorCtrl.setBrushMaterial(key);
        editorCtrl.setTool(key === 'eraser' ? 'eraser' : 'brush');
        setToolButtons(key === 'eraser' ? 'eraser' : 'brush');
      });
      brushSwatches.appendChild(btn);
    });
  }
  buildBrushSwatches();

  document.getElementById('sl-ed-brush-rad')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('val-ed-brush-rad').textContent = `${v.toFixed(1)} м`;
    editorCtrl.setBrushRadius(v);
  });
  document.getElementById('sl-ed-brush-op')?.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    document.getElementById('val-ed-brush-op').textContent = `${Math.round(v * 100)}%`;
    editorCtrl.setBrushOpacity(v);
  });
  document.getElementById('btn-ed-clear-paint')?.addEventListener('click', () => onClearPaint?.());

  // Atmosphere controls inside left dock
  document.getElementById('sl-ed-fog')?.addEventListener('input', (e) => {
    if (!currentMap) return;
    const v = Number(e.target.value);
    currentMap.atmosphere.fogDensity = v;
    document.getElementById('val-ed-fog').textContent = v.toFixed(3);
    onMapMutated?.({ rebuild: false, atmosphereOnly: true, dirty: true });
  });
  document.getElementById('sl-ed-moon')?.addEventListener('input', (e) => {
    if (!currentMap) return;
    const v = Number(e.target.value);
    currentMap.atmosphere.moonIntensity = v;
    document.getElementById('val-ed-moon').textContent = v.toFixed(2);
    onMapMutated?.({ rebuild: false, atmosphereOnly: true, dirty: true });
  });

  function renderMapList(maps, activeId) {
    if (!mapSelect) return;
    mapSelect.innerHTML = '';
    for (const m of maps) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      if (m.id === activeId) opt.selected = true;
      mapSelect.appendChild(opt);
    }
  }

  function applyConfig(cfg) {
    currentConfig = cfg;
    if (!cfg) return;
    const vp = cfg.visiblePanels || {};
    if (secPalette) secPalette.style.display = vp.palette === false ? 'none' : '';
    if (secInspector) secInspector.style.display = vp.inspector === false ? 'none' : '';
    if (secBrush) secBrush.style.display = vp.brush === false ? 'none' : '';
    if (aiPanel) aiPanel.classList.toggle('hidden-by-cfg', vp.aiChat === false);

    if (!paletteGrid) return;
    paletteGrid.innerHTML = '';
    const items = (cfg.paletteItems || []).filter((p) => p.enabled !== false);
    items.forEach((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ed-preset-btn';
      btn.innerHTML = `<span class="ep-ico">${item.icon || '📦'}</span><span>${item.label}</span>`;
      btn.addEventListener('click', () => {
        paletteGrid.querySelectorAll('.ed-preset-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        editorCtrl.setActivePreset(item);
        editorCtrl.setTool('place');
        setToolButtons('place');
      });
      paletteGrid.appendChild(btn);
    });
  }

  function renderAssets(assets) {
    if (!customAssetsList) return;
    const custom = (assets || []).filter((a) => a.custom);
    customAssetsList.innerHTML = '';
    if (custom.length === 0) {
      customAssetsList.innerHTML = '<div class="ed-muted">Поки немає власних .GLB пропсів</div>';
      return;
    }
    custom.forEach((asset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ed-preset-btn';
      btn.innerHTML = `<span class="ep-ico">📦</span><span title="${asset.name}">${asset.name.replace(/\.glb$/i, '')}</span>`;
      btn.addEventListener('click', () => {
        editorCtrl.setActivePreset({
          type: 'glb',
          label: asset.name.replace(/\.glb$/i, ''),
          defaultScale: [1, 1, 1],
          defaultProps: { url: asset.url, solid: true },
        });
        editorCtrl.setTool('place');
        setToolButtons('place');
      });
      customAssetsList.appendChild(btn);
    });
  }

  function renderObjectList(map) {
    currentMap = map;
    if (map?.atmosphere) {
      const fogEl = document.getElementById('sl-ed-fog');
      const moonEl = document.getElementById('sl-ed-moon');
      if (fogEl) {
        fogEl.value = map.atmosphere.fogDensity;
        document.getElementById('val-ed-fog').textContent = Number(map.atmosphere.fogDensity).toFixed(3);
      }
      if (moonEl) {
        moonEl.value = map.atmosphere.moonIntensity;
        document.getElementById('val-ed-moon').textContent = Number(map.atmosphere.moonIntensity).toFixed(2);
      }
    }
    if (!objListEl || !map) return;
    objListEl.innerHTML = '';
    (map.objects || []).forEach((obj) => {
      const row = document.createElement('div');
      row.className = `ed-obj-row${selectedObj?.id === obj.id ? ' active' : ''}`;
      row.innerHTML = `<span>${obj.name}</span><small>${obj.type}</small>`;
      row.addEventListener('click', () => {
        editorCtrl.setTool('select');
        setToolButtons('select');
        editorCtrl.selectObject(obj.id);
      });
      objListEl.appendChild(row);
    });
  }

  function renderInspector(obj) {
    selectedObj = obj || null;
    if (currentMap) renderObjectList(currentMap);
    if (!inspectorBody) return;
    if (!obj) {
      inspectorBody.innerHTML = '<div class="ed-muted">Клікни на об’єкт на карті або у списку, щоб змінити його параметри.</div>';
      return;
    }
    const degY = Math.round(((obj.rotation?.[1] || 0) * 180) / Math.PI);
    const solid = obj.props?.solid !== false && obj.type !== 'bridge' && obj.type !== 'enemy_spawn';
    inspectorBody.innerHTML = `
      <div class="ed-field">
        <label>Назва</label>
        <input id="inp-obj-name" type="text" value="${escapeAttr(obj.name)}">
      </div>
      <div class="ed-xyz-row">
        <label>X <input id="inp-px" type="number" step="0.5" value="${obj.position[0]}"></label>
        <label>Y <input id="inp-py" type="number" step="0.25" value="${obj.position[1]}"></label>
        <label>Z <input id="inp-pz" type="number" step="0.5" value="${obj.position[2]}"></label>
      </div>
      <div class="ed-field">
        <label>Поворот Y: <b id="lbl-ry">${degY}°</b></label>
        <input id="inp-ry" type="range" min="-180" max="180" step="5" value="${degY}">
      </div>
      <div class="ed-xyz-row">
        <label>Мас X <input id="inp-sx" type="number" step="0.1" min="0.1" value="${obj.scale[0]}"></label>
        <label>Y <input id="inp-sy" type="number" step="0.1" min="0.1" value="${obj.scale[1]}"></label>
        <label>Z <input id="inp-sz" type="number" step="0.1" min="0.1" value="${obj.scale[2]}"></label>
      </div>
      <label class="ed-chk"><input id="inp-solid" type="checkbox" ${solid ? 'checked' : ''}> Тверда колізія</label>
      <div class="btn-row" style="margin-top:8px;">
        <button class="btn" id="btn-obj-dup" type="button" style="justify-content:center;">📋 Дубль</button>
        <button class="btn danger" id="btn-obj-del" type="button" style="justify-content:center;">🗑️ Видалити</button>
      </div>
    `;

    const bindNum = (id, fn) => {
      document.getElementById(id)?.addEventListener('change', (e) => {
        editorCtrl.pushUndo();
        fn(Number(e.target.value));
        onMapMutated?.({ rebuild: false, transformObj: obj, dirty: true });
      });
    };

    document.getElementById('inp-obj-name')?.addEventListener('change', (e) => {
      editorCtrl.pushUndo();
      obj.name = e.target.value.trim() || obj.type;
      renderObjectList(currentMap);
      onMapMutated?.({ rebuild: false, dirty: true });
    });
    bindNum('inp-px', (v) => { obj.position[0] = v; });
    bindNum('inp-py', (v) => { obj.position[1] = v; });
    bindNum('inp-pz', (v) => { obj.position[2] = v; });
    bindNum('inp-sx', (v) => { obj.scale[0] = Math.max(0.1, v); });
    bindNum('inp-sy', (v) => { obj.scale[1] = Math.max(0.1, v); });
    bindNum('inp-sz', (v) => { obj.scale[2] = Math.max(0.1, v); });

    document.getElementById('inp-ry')?.addEventListener('input', (e) => {
      const deg = Number(e.target.value);
      document.getElementById('lbl-ry').textContent = `${deg}°`;
      obj.rotation[1] = Number(((deg * Math.PI) / 180).toFixed(3));
      onMapMutated?.({ rebuild: false, transformObj: obj, dirty: true });
    });

    document.getElementById('inp-solid')?.addEventListener('change', (e) => {
      editorCtrl.pushUndo();
      obj.props = obj.props || {};
      obj.props.solid = e.target.checked;
      onMapMutated?.({ rebuild: false, dirty: true });
    });

    document.getElementById('btn-obj-dup')?.addEventListener('click', () => editorCtrl.duplicateSelected());
    document.getElementById('btn-obj-del')?.addEventListener('click', () => editorCtrl.deleteSelected());
  }

  function setDirty(flag) {
    if (!btnSave) return;
    btnSave.textContent = flag ? '💾 Зберегти *' : '💾 Зберегти';
    btnSave.classList.toggle('primary', !!flag);
  }

  function setVisible(show) {
    leftDock?.classList.toggle('show', show);
    rightDock?.classList.toggle('show', show);
    aiPanel?.classList.toggle('show', show);
    document.getElementById('ed-topbar-tools')?.classList.toggle('show', show);
  }

  return {
    setVisible,
    setToolButtons,
    setDirty,
    renderMapList,
    applyConfig,
    renderAssets,
    renderObjectList,
    renderInspector,
  };
}

function escapeAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
