import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createBlankMap,
  normalizeMap,
  applyAiActions,
  computeColliders,
  getGroundHeight,
  resolvePlayerMovement,
} from '../src/world/mapSchema.js';

test('normalizeMap fills defaults and clamps unsafe values', () => {
  const m = normalizeMap({ id: 'arena1', atmosphere: { fogDensity: 99 }, objects: [{ type: 'unknown', position: [1, 2, 3] }] });
  assert.equal(m.id, 'arena1');
  assert.equal(m.atmosphere.fogDensity, 0.15);
  assert.equal(m.objects.length, 1);
  assert.equal(m.objects[0].type, 'rock');
});

test('applyAiActions mutates map and editorConfig cleanly', () => {
  const map = createBlankMap('t', 'Test');
  const cfg = {
    version: 1,
    visiblePanels: { palette: true, brush: true },
    paletteItems: [{ id: 'preset_rock', type: 'rock', label: 'Камінь', icon: '🪨', enabled: true }],
  };
  const res = applyAiActions(map, cfg, [
    { type: 'add_object', object: { id: 'l1', type: 'lantern', name: 'Ліхтар 1', position: [3, 0, 2] } },
    { type: 'paint_path', material: 'stone_road', points: [[0, 0], [3, 2]], radius: 2.0 },
    { type: 'set_atmosphere', fogDensity: 0.05, palette: 2 },
    { type: 'configure_tools', hidePreset: 'preset_rock', addPreset: { id: 'big_fire', type: 'bonfire', label: 'Мега вогнище', icon: '🔥', defaultScale: [2, 2, 2] } },
  ]);

  assert.equal(res.mapChanged, true);
  assert.equal(res.configChanged, true);
  assert.equal(res.appliedCount, 4);
  assert.equal(res.map.objects.length, 1);
  assert.equal(res.map.groundPaint.strokes.length, 1);
  assert.equal(res.map.atmosphere.palette, 2);
  assert.equal(res.editorConfig.paletteItems.find((p) => p.id === 'preset_rock').enabled, false);
  assert.equal(res.editorConfig.paletteItems.find((p) => p.id === 'big_fire').label, 'Мега вогнище');
});

test('resolvePlayerMovement slides cleanly along solid wall and corner', () => {
  const map = createBlankMap('col', 'Collision');
  map.objects.push({
    id: 'w1',
    type: 'wall',
    name: 'Стіна',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    props: { solid: true },
  });
  const col = computeColliders(map);
  const res = resolvePlayerMovement(0, 0.2, 0.5, col, map.arena.bounds);
  // Wall halfD = 0.35, radius = 0.5 => pushed out to >= 0.85
  assert.ok(res.z >= 0.84, `expected z >= 0.84, got ${res.z}`);
});

test('getGroundHeight returns elevated deck on bridge and 0 off bridge', () => {
  const map = createBlankMap('br', 'Bridge');
  map.objects.push({
    id: 'b1',
    type: 'bridge',
    name: 'Міст',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    props: { walkable: true },
  });
  const col = computeColliders(map);
  assert.ok(getGroundHeight(0, 0, col) > 1.0, 'center of bridge should be elevated');
  assert.equal(getGroundHeight(10, 10, col), 0, 'far off bridge should be 0');
  const rampH = getGroundHeight(0, 3.0, col);
  assert.ok(rampH > 0 && rampH < 1.15, `bridge end should ramp smoothly, got ${rampH}`);
});
