/**
 * REST + WebSocket bridge to the Rust `roningo-server` with graceful static fallback
 * (when hosted on GitHub Pages without the Rust backend).
 */
export function createServerBridge() {
  const clientId = `rg_${Math.random().toString(36).slice(2, 10)}`;
  let online = false;
  let healthInfo = { status: 'offline', aiConfigured: false, aiProvider: '', aiModel: '' };
  let ws = null;
  let lastLocalWriteMs = 0;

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
      const timer = setTimeout(() => ctrl.abort(), 1600);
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
      // Static mode (GitHub Pages or file server without Rust backend)
    }
    online = false;
    return { online: false, ...healthInfo };
  }

  async function listMaps() {
    if (!online) return [{ id: 'cathedral', name: 'Готичний собор' }];
    const data = await fetchJson('/api/maps');
    return data.maps || [];
  }

  async function loadMap(id = 'cathedral') {
    if (!online) {
      const res = await fetch(`./maps/${encodeURIComponent(id)}.json`);
      if (!res.ok) throw new Error(`Cannot load static map ${id}`);
      return res.json();
    }
    return fetchJson(`/api/maps/${encodeURIComponent(id)}`);
  }

  async function saveMap(id, mapObj) {
    if (!online) return { ok: false, offline: true };
    lastLocalWriteMs = performance.now();
    return fetchJson(`/api/maps/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mapObj),
    });
  }

  async function deleteMap(id) {
    if (!online) return { ok: false };
    lastLocalWriteMs = performance.now();
    return fetchJson(`/api/maps/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async function loadEditorConfig() {
    if (!online) {
      const res = await fetch('./maps/editor-config.json');
      if (!res.ok) return null;
      return res.json();
    }
    return fetchJson('/api/editor-config');
  }

  async function saveEditorConfig(cfg) {
    if (!online) return { ok: false, offline: true };
    lastLocalWriteMs = performance.now();
    return fetchJson('/api/editor-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    });
  }

  async function listAssets() {
    if (!online) return [];
    const data = await fetchJson('/api/assets');
    return data.assets || [];
  }

  async function uploadGlb(file) {
    if (!online) throw new Error('Сервер RoninGo не запущений');
    const fd = new FormData();
    fd.append('file', file, file.name);
    lastLocalWriteMs = performance.now();
    return fetchJson('/api/assets', { method: 'POST', body: fd });
  }

  async function sendAiChat({ message, mapSummary, editorConfig, history }) {
    if (!online) {
      return {
        reply: 'Сервер RoninGo не запущений (статичний режим). Запусти roningo-server для AI-помічника.',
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
          // Suppress our own write echoes (explicit clientId match or fs watcher within 700ms)
          if (data.client_id && data.client_id === clientId) return;
          if (!data.client_id && performance.now() - lastLocalWriteMs < 700) return;
          onEvent?.(data);
        } catch {
          // ignore malformed ws message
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
