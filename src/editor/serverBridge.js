/**
 * REST + WebSocket bridge to the Rust `roningo-server`, with FULL browser-local
 * constructor fallback (`localStorage` + `ObjectURL`) when hosted on GitHub Pages!
 */
export function createServerBridge() {
  const clientId = `rg_${Math.random().toString(36).slice(2, 10)}`;
  let online = false;
  let healthInfo = { status: 'static', aiConfigured: false, aiProvider: '', aiModel: '' };
  let ws = null;
  let lastLocalWriteMs = 0;

  const LS_MAPS_INDEX = 'roningo_maps_index_v1';
  const LS_MAP_PREFIX = 'roningo_map_v1_';
  const LS_CONFIG_KEY = 'roningo_editor_config_v1';
  const localAssets = [];

  function lsGetJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function lsSetJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {
      // ignore quota errors
    }
  }

  async function fetchJson(url, opts = {}) {
    const headers = { ...(opts.headers || {}), 'X-RoninGo-Client': clientId };
    const res = await fetch(url, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  async function probeServer() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1400);
      const res = await fetch('/api/health', { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (data && data.engine === 'RoninGo') {
          online = true;
          healthInfo = data;
          return { online: true, ...data };
        }
      }
    } catch {
      // Static GitHub Pages mode (constructor works locally via localStorage!)
    }
    online = false;
    return { online: false, ...healthInfo };
  }

  async function listMaps() {
    if (!online) {
      const saved = lsGetJson(LS_MAPS_INDEX, [{ id: 'cathedral', name: 'Готичний собор' }]);
      if (!saved.some((m) => m.id === 'cathedral')) {
        saved.unshift({ id: 'cathedral', name: 'Готичний собор' });
      }
      return saved;
    }
    const data = await fetchJson('/api/maps');
    return data.maps || [];
  }

  async function loadMap(id = 'cathedral') {
    if (!online) {
      const cached = lsGetJson(LS_MAP_PREFIX + id, null);
      if (cached) return cached;
      const res = await fetch(`./maps/${encodeURIComponent(id)}.json`);
      if (!res.ok) throw new Error(`Не знайдено карту ${id}`);
      return res.json();
    }
    return fetchJson(`/api/maps/${encodeURIComponent(id)}`);
  }

  async function saveMap(id, mapObj) {
    if (!online) {
      lsSetJson(LS_MAP_PREFIX + id, mapObj);
      const index = await listMaps();
      const entry = index.find((m) => m.id === id);
      if (entry) entry.name = mapObj.name || id;
      else index.push({ id, name: mapObj.name || id });
      lsSetJson(LS_MAPS_INDEX, index);
      return { ok: true, local: true };
    }
    lastLocalWriteMs = performance.now();
    return fetchJson(`/api/maps/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mapObj),
    });
  }

  async function deleteMap(id) {
    if (!online) {
      localStorage.removeItem(LS_MAP_PREFIX + id);
      const index = (await listMaps()).filter((m) => m.id !== id);
      lsSetJson(LS_MAPS_INDEX, index);
      return { ok: true, local: true };
    }
    lastLocalWriteMs = performance.now();
    return fetchJson(`/api/maps/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async function loadEditorConfig() {
    if (!online) {
      const cached = lsGetJson(LS_CONFIG_KEY, null);
      if (cached) return cached;
      const res = await fetch('./maps/editor-config.json');
      if (!res.ok) return null;
      return res.json();
    }
    return fetchJson('/api/editor-config');
  }

  async function saveEditorConfig(cfg) {
    if (!online) {
      lsSetJson(LS_CONFIG_KEY, cfg);
      return { ok: true, local: true };
    }
    lastLocalWriteMs = performance.now();
    return fetchJson('/api/editor-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    });
  }

  async function listAssets() {
    if (!online) return [...localAssets];
    const data = await fetchJson('/api/assets');
    return data.assets || [];
  }

  async function uploadGlb(file) {
    if (!online) {
      const url = URL.createObjectURL(file);
      const item = { name: file.name, url, custom: true };
      localAssets.push(item);
      return { ok: true, ...item, local: true };
    }
    const fd = new FormData();
    fd.append('file', file, file.name);
    lastLocalWriteMs = performance.now();
    return fetchJson('/api/assets', { method: 'POST', body: fd });
  }

  async function sendAiChat({ message, mapSummary, editorConfig, history }) {
    if (!online) {
      return {
        reply: 'Зараз відкрито веб-версію на GitHub Pages (без Rust-сервера). Конструктор, пензель і збереження в браузері працюють повністю! Для автономного AI-чату запусти локально `cd roningo-server && cargo run`.',
        actions: [],
        configured: false,
      };
    }
    return fetchJson('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        map_summary: mapSummary,
        editor_config: editorConfig,
        history,
      }),
    });
  }

  function connectLiveReload(onEvent) {
    if (!online) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws`;

    function open() {
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.client_id && data.client_id === clientId) return;
          if (!data.client_id && performance.now() - lastLocalWriteMs < 700) return;
          onEvent?.(data);
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        setTimeout(open, 2000);
      };
    }
    open();
  }

  return {
    clientId,
    isOnline: () => online,
    getHealth: () => healthInfo,
    probeServer,
    listMaps,
    loadMap,
    saveMap,
    deleteMap,
    loadEditorConfig,
    saveEditorConfig,
    listAssets,
    uploadGlb,
    sendAiChat,
    connectLiveReload,
  };
}
