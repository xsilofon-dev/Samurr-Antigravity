/**
 * Built-in AI Assistant chat widget inside the RoninGo editor window.
 * Can modify the live map and toggle/add/hide editor tools with 1-click Undo.
 */
export function createAiAssistantUi({ bridge, getContext, onApplyActions, onUndo }) {
  const panel = document.getElementById('ed-ai-panel');
  const toggleBtn = document.getElementById('btn-ai-collapse');
  const statusEl = document.getElementById('ai-status-pill');
  const logEl = document.getElementById('ai-chat-log');
  const form = document.getElementById('ai-chat-form');
  const input = document.getElementById('ai-chat-input');
  const sendBtn = document.getElementById('ai-chat-send');
  const chipsWrap = document.getElementById('ai-quick-chips');

  const history = [];
  let busy = false;

  toggleBtn?.addEventListener('click', () => {
    panel?.classList.toggle('minimized');
    toggleBtn.textContent = panel?.classList.contains('minimized') ? '▲' : '▼';
  });

  function setStatus(health) {
    if (!statusEl) return;
    if (health?.aiConfigured) {
      statusEl.textContent = `● ${health.aiProvider}/${health.aiModel}`;
      statusEl.className = 'ai-pill ok';
    } else if (health?.online) {
      statusEl.textContent = '● Live-міст (без API-ключа)';
      statusEl.className = 'ai-pill warn';
    } else {
      statusEl.textContent = '○ Офлайн';
      statusEl.className = 'ai-pill';
    }
  }

  function appendBubble(role, text, appliedCount = 0) {
    if (!logEl) return;
    const div = document.createElement('div');
    div.className = `ai-msg ${role}`;
    const p = document.createElement('div');
    p.textContent = text;
    div.appendChild(p);

    if (role === 'assistant' && appliedCount > 0) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'ai-undo-btn';
      undoBtn.textContent = `↩ Скасувати дію ШІ (${appliedCount})`;
      undoBtn.addEventListener('click', () => {
        onUndo?.();
        undoBtn.disabled = true;
        undoBtn.textContent = '✓ Скасовано';
      });
      div.appendChild(undoBtn);
    }

    logEl.appendChild(div);
    logEl.scrollTop = logEl.scrollHeight;
  }

  async function submitPrompt(text) {
    const clean = text.trim();
    if (!clean || busy) return;
    busy = true;
    if (sendBtn) sendBtn.disabled = true;
    appendBubble('user', clean);
    history.push({ role: 'user', content: clean });

    const { map, editorConfig } = getContext();
    // Send compact map summary (ids, types, coords, atmosphere, strokes count)
    const mapSummary = {
      id: map.id,
      name: map.name,
      atmosphere: map.atmosphere,
      spawn: map.spawn,
      strokesCount: map.groundPaint?.strokes?.length || 0,
      objects: (map.objects || []).map((o) => ({
        id: o.id,
        type: o.type,
        name: o.name,
        position: o.position,
        rotation: o.rotation,
        scale: o.scale,
      })),
    };

    try {
      const res = await bridge.sendAiChat({
        message: clean,
        mapSummary,
        editorConfig,
        history: history.slice(-6),
      });
      let appliedCount = 0;
      if (Array.isArray(res.actions) && res.actions.length > 0) {
        appliedCount = await onApplyActions(res.actions);
      }
      const reply = res.reply || (appliedCount > 0 ? `Готово! Виконано дій: ${appliedCount}.` : 'Готово.');
      appendBubble('assistant', reply, appliedCount);
      history.push({ role: 'assistant', content: reply });
    } catch (err) {
      appendBubble('assistant', `Помилка AI: ${err.message}`);
    } finally {
      busy = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    submitPrompt(val);
  });

  chipsWrap?.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => submitPrompt(btn.dataset.prompt || btn.textContent));
  });

  appendBubble(
    'assistant',
    'Привіт! Я AI-помічник RoninGo. Скажи, що додати/прибрати на карті або в панелі інструментів — зроблю наживо.'
  );

  return { setStatus, appendBubble, submitPrompt };
}
