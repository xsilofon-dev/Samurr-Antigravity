/**
 * Pure data schema, AI action applier, and lightweight collision/surface math
 * for RoninGo maps (zero Three.js dependency so it is directly unit-testable in Node).
 */

export const OBJECT_DIMENSIONS = {
  cathedral:   { w: 14.0, h: 8.5, d: 6.4, solid: true },
  wall:        { w: 4.0,  h: 2.8, d: 0.7, solid: true },
  fence:       { w: 6.0,  h: 1.5, d: 0.35, solid: true },
  lantern:     { w: 0.5,  h: 2.9, d: 0.5, solid: true },
  bonfire:     { w: 1.3,  h: 1.0, d: 1.3, solid: true },
  tree:        { w: 1.1,  h: 5.5, d: 1.1, solid: true },
  rock:        { w: 1.8,  h: 1.4, d: 1.8, solid: true },
  pillar:      { w: 1.1,  h: 4.2, d: 1.1, solid: true },
  bridge:      { w: 3.4,  h: 1.15, d: 7.4, solid: false, walkable: true },
  enemy_spawn: { w: 1.0,  h: 2.0, d: 1.0, solid: false },
  glb:         { w: 1.8,  h: 2.6, d: 1.8, solid: true },
};

export const BRUSH_MATERIALS = {
  stone_road: { label: 'Кам’яна дорога', color: '#6b7585', speck: '#8d98a8' },
  grass:      { label: 'Нічна трава',    color: '#2d4739', speck: '#466b56' },
  dark_earth: { label: 'Темна земля',    color: '#322821', speck: '#4a3a2f' },
  ash:        { label: 'Попіл / Пісок',  color: '#7c766d', speck: '#a69e92' },
  water:      { label: 'Вода',           color: '#1b3f5e', speck: '#4e8bb8' },
  eraser:     { label: 'Гумка',          color: '#2d3544', speck: '#3b4454' },
};

export function createBlankMap(id = 'new_map', name = 'Нова карта') {
  return {
    version: 1,
    id,
    name,
    atmosphere: {
      background: '#06080e',
      fogColor: '#06080e',
      fogDensity: 0.032,
      moonIntensity: 1.85,
      rimIntensity: 1.6,
      palette: 0,
    },
    arena: {
      width: 60,
      depth: 60,
      bounds: { minX: -24, maxX: 24, minZ: -24, maxZ: 24 },
    },
    spawn: { x: 0, y: 0, z: 2, rotY: 0 },
    groundPaint: {
      resolution: 512,
      baseColor: '#2d3544',
      strokes: [],
    },
    objects: [],
  };
}

export function normalizeMap(raw) {
  const base = createBlankMap(raw?.id || 'cathedral', raw?.name || 'Карта');
  const m = raw && typeof raw === 'object' ? raw : {};
  const atm = m.atmosphere || {};
  const ar = m.arena || {};
  const b = ar.bounds || {};
  const sp = m.spawn || {};
  const gp = m.groundPaint || {};

  return {
    version: 1,
    id: String(m.id || base.id),
    name: String(m.name || base.name),
    atmosphere: {
      background: typeof atm.background === 'string' ? atm.background : base.atmosphere.background,
      fogColor: typeof atm.fogColor === 'string' ? atm.fogColor : (typeof atm.background === 'string' ? atm.background : base.atmosphere.fogColor),
      fogDensity: num(atm.fogDensity, base.atmosphere.fogDensity, 0, 0.15),
      moonIntensity: num(atm.moonIntensity, base.atmosphere.moonIntensity, 0, 5),
      rimIntensity: num(atm.rimIntensity, base.atmosphere.rimIntensity, 0, 4),
      palette: Math.round(num(atm.palette, base.atmosphere.palette, 0, 3)),
    },
    arena: {
      width: num(ar.width, 60, 20, 200),
      depth: num(ar.depth, 60, 20, 200),
      bounds: {
        minX: num(b.minX, -24, -100, 100),
        maxX: num(b.maxX, 24, -100, 100),
        minZ: num(b.minZ, -24, -100, 100),
        maxZ: num(b.maxZ, 24, -100, 100),
      },
    },
    spawn: {
      x: num(sp.x, 0, -100, 100),
      y: num(sp.y, 0, 0, 20),
      z: num(sp.z, 1.5, -100, 100),
      rotY: num(sp.rotY, 0, -Math.PI * 2, Math.PI * 2),
    },
    groundPaint: {
      resolution: 512,
      baseColor: typeof gp.baseColor === 'string' ? gp.baseColor : '#2d3544',
      strokes: Array.isArray(gp.strokes)
        ? gp.strokes
            .filter((s) => s && Array.isArray(s.points) && s.points.length >= 1)
            .map((s) => ({
              material: BRUSH_MATERIALS[s.material] ? s.material : 'stone_road',
              points: s.points.map((p) => [num(p?.[0], 0, -100, 100), num(p?.[1], 0, -100, 100)]),
              radius: num(s.radius, 1.8, 0.3, 12),
              opacity: num(s.opacity, 0.85, 0.05, 1),
            }))
        : [],
    },
    objects: Array.isArray(m.objects)
      ? m.objects.filter((o) => o && typeof o.type === 'string').map((o, idx) => normalizeObject(o, idx))
      : [],
  };
}

export function normalizeObject(o, idx = 0) {
  const type = OBJECT_DIMENSIONS[o.type] ? o.type : 'rock';
  const pos = Array.isArray(o.position) ? o.position : [0, 0, 0];
  const rot = Array.isArray(o.rotation) ? o.rotation : [0, 0, 0];
  const scl = Array.isArray(o.scale) ? o.scale : [1, 1, 1];
  return {
    id: String(o.id || `obj_${type}_${Date.now().toString(36)}_${idx}`),
    type,
    name: String(o.name || type),
    position: [num(pos[0], 0, -100, 100), num(pos[1], 0, -10, 40), num(pos[2], 0, -100, 100)],
    rotation: [num(rot[0], 0, -Math.PI * 2, Math.PI * 2), num(rot[1], 0, -Math.PI * 2, Math.PI * 2), num(rot[2], 0, -Math.PI * 2, Math.PI * 2)],
    scale: [num(scl[0], 1, 0.1, 20), num(scl[1], 1, 0.1, 20), num(scl[2], 1, 0.1, 20)],
    props: o.props && typeof o.props === 'object' ? { ...o.props } : {},
  };
}

function num(v, fallback, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function cloneJson(v) {
  return JSON.parse(JSON.stringify(v));
}

/**
 * Applies structured AI actions onto cloned map + editorConfig.
 */
export function applyAiActions(mapIn, configIn, actions) {
  const map = normalizeMap(cloneJson(mapIn));
  const editorConfig = cloneJson(
    configIn || { version: 1, visiblePanels: { palette: true, inspector: true, brush: true, aiChat: true, shaderLab: false }, paletteItems: [] }
  );
  let mapChanged = false;
  let configChanged = false;
  let appliedCount = 0;

  if (!Array.isArray(actions)) {
    return { map, editorConfig, mapChanged, configChanged, appliedCount };
  }

  for (let i = 0; i < actions.length; i++) {
    const act = actions[i];
    if (!act || typeof act.type !== 'string') continue;

    switch (act.type) {
      case 'add_object': {
        const rawObj = act.object || act;
        if (!rawObj.type || !OBJECT_DIMENSIONS[rawObj.type]) break;
        const obj = normalizeObject(rawObj, map.objects.length + i);
        map.objects.push(obj);
        mapChanged = true;
        appliedCount++;
        break;
      }
      case 'update_object': {
        const target = map.objects.find((o) => o.id === act.id);
        if (!target) break;
        if (act.name !== undefined) target.name = String(act.name);
        if (Array.isArray(act.position)) target.position = [num(act.position[0], target.position[0], -100, 100), num(act.position[1], target.position[1], -10, 40), num(act.position[2], target.position[2], -100, 100)];
        if (Array.isArray(act.rotation)) target.rotation = [num(act.rotation[0], target.rotation[0], -Math.PI * 2, Math.PI * 2), num(act.rotation[1], target.rotation[1], -Math.PI * 2, Math.PI * 2), num(act.rotation[2], target.rotation[2], -Math.PI * 2, Math.PI * 2)];
        if (Array.isArray(act.scale)) target.scale = [num(act.scale[0], target.scale[0], 0.1, 20), num(act.scale[1], target.scale[1], 0.1, 20), num(act.scale[2], target.scale[2], 0.1, 20)];
        if (act.props && typeof act.props === 'object') target.props = { ...target.props, ...act.props };
        mapChanged = true;
        appliedCount++;
        break;
      }
      case 'delete_object': {
        const before = map.objects.length;
        if (act.id) {
          map.objects = map.objects.filter((o) => o.id !== act.id);
        } else if (act.objectType) {
          map.objects = map.objects.filter((o) => o.type !== act.objectType);
        }
        if (map.objects.length !== before) {
          mapChanged = true;
          appliedCount++;
        }
        break;
      }
      case 'clear_objects': {
        map.objects = [];
        mapChanged = true;
        appliedCount++;
        break;
      }
      case 'paint_path': {
        if (Array.isArray(act.points) && act.points.length >= 1) {
          map.groundPaint.strokes.push({
            material: BRUSH_MATERIALS[act.material] ? act.material : 'stone_road',
            points: act.points.map((p) => [num(p?.[0], 0, -100, 100), num(p?.[1], 0, -100, 100)]),
            radius: num(act.radius, 2.0, 0.3, 12),
            opacity: num(act.opacity, 0.85, 0.05, 1),
          });
          mapChanged = true;
          appliedCount++;
        }
        break;
      }
      case 'clear_paint': {
        map.groundPaint.strokes = [];
        mapChanged = true;
        appliedCount++;
        break;
      }
      case 'set_atmosphere': {
        const a = map.atmosphere;
        if (act.fogDensity !== undefined) a.fogDensity = num(act.fogDensity, a.fogDensity, 0, 0.15);
        if (act.moonIntensity !== undefined) a.moonIntensity = num(act.moonIntensity, a.moonIntensity, 0, 5);
        if (act.rimIntensity !== undefined) a.rimIntensity = num(act.rimIntensity, a.rimIntensity, 0, 4);
        if (act.palette !== undefined) a.palette = Math.round(num(act.palette, a.palette, 0, 3));
        if (typeof act.background === 'string') {
          a.background = act.background;
          a.fogColor = act.background;
        }
        mapChanged = true;
        appliedCount++;
        break;
      }
      case 'set_spawn': {
        map.spawn.x = num(act.x, map.spawn.x, -100, 100);
        map.spawn.y = num(act.y, map.spawn.y, 0, 20);
        map.spawn.z = num(act.z, map.spawn.z, -100, 100);
        if (act.rotY !== undefined) map.spawn.rotY = num(act.rotY, map.spawn.rotY, -Math.PI * 2, Math.PI * 2);
        mapChanged = true;
        appliedCount++;
        break;
      }
      case 'configure_tools': {
        editorConfig.visiblePanels = editorConfig.visiblePanels || {};
        editorConfig.paletteItems = editorConfig.paletteItems || [];
        if (act.visiblePanels && typeof act.visiblePanels === 'object') {
          for (const [k, v] of Object.entries(act.visiblePanels)) {
            editorConfig.visiblePanels[k] = !!v;
          }
        }
        if (typeof act.hidePreset === 'string') {
          const item = editorConfig.paletteItems.find((p) => p.id === act.hidePreset || p.type === act.hidePreset);
          if (item) item.enabled = false;
        }
        if (typeof act.showPreset === 'string') {
          const item = editorConfig.paletteItems.find((p) => p.id === act.showPreset || p.type === act.showPreset);
          if (item) item.enabled = true;
        }
        if (act.addPreset && typeof act.addPreset === 'object' && OBJECT_DIMENSIONS[act.addPreset.type]) {
          const p = act.addPreset;
          const id = String(p.id || `preset_${p.type}_${Date.now().toString(36)}`);
          const existing = editorConfig.paletteItems.find((x) => x.id === id);
          const entry = {
            id,
            type: p.type,
            label: String(p.label || p.type),
            icon: String(p.icon || '✨'),
            defaultScale: Array.isArray(p.defaultScale) ? p.defaultScale : [1, 1, 1],
            defaultProps: p.defaultProps && typeof p.defaultProps === 'object' ? p.defaultProps : {},
            enabled: p.enabled !== false,
          };
          if (existing) Object.assign(existing, entry);
          else editorConfig.paletteItems.push(entry);
        }
        configChanged = true;
        appliedCount++;
        break;
      }
      default:
        break;
    }
  }

  return { map, editorConfig, mapChanged, configChanged, appliedCount };
}

/**
 * Generates oriented XZ obstacle boxes and walkable bridge surfaces from map objects.
 */
export function computeColliders(map) {
  const boxes = [];
  const bridges = [];

  for (const obj of map.objects || []) {
    const dim = OBJECT_DIMENSIONS[obj.type] || OBJECT_DIMENSIONS.rock;
    const sx = Math.abs(obj.scale?.[0] ?? 1);
    const sy = Math.abs(obj.scale?.[1] ?? 1);
    const sz = Math.abs(obj.scale?.[2] ?? 1);
    const rotY = obj.rotation?.[1] ?? 0;
    const cx = obj.position?.[0] ?? 0;
    const cy = obj.position?.[1] ?? 0;
    const cz = obj.position?.[2] ?? 0;

    if (obj.type === 'bridge' || obj.props?.walkable) {
      bridges.push({
        id: obj.id,
        cx,
        cy,
        cz,
        halfW: (dim.w * sx) * 0.5,
        halfD: (dim.d * sz) * 0.5,
        deckHeight: cy + dim.h * sy,
        rotY,
      });
      continue;
    }

    const isSolid = obj.props?.solid !== undefined ? !!obj.props.solid : !!dim.solid;
    if (!isSolid) continue;

    const baseW = obj.type === 'fence' ? Number(obj.props?.length || dim.w) : dim.w;
    boxes.push({
      id: obj.id,
      cx,
      cz,
      halfW: (baseW * sx) * 0.5,
      halfD: (dim.d * sz) * 0.5,
      rotY,
    });
  }

  return { boxes, bridges };
}

/**
 * Computes walkable ground height at (x, z) including smooth bridge ramps.
 */
export function getGroundHeight(x, z, colliders) {
  let maxY = 0;
  for (const br of colliders?.bridges || []) {
    const dx = x - br.cx;
    const dz = z - br.cz;
    const cos = Math.cos(-br.rotY);
    const sin = Math.sin(-br.rotY);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;

    if (Math.abs(lx) <= br.halfW + 0.15 && Math.abs(lz) <= br.halfD) {
      // Smooth arch/ramp: flat middle 45%, linear ramp on both ends
      const normZ = Math.abs(lz) / Math.max(0.01, br.halfD);
      const rampK = normZ <= 0.45 ? 1.0 : Math.max(0, 1.0 - (normZ - 0.45) / 0.55);
      const h = br.cy + (br.deckHeight - br.cy) * rampK;
      if (h > maxY) maxY = h;
    }
  }
  return maxY;
}

/**
 * Resolves player circle (x, z, radius) against arena bounds and oriented solid boxes.
 * Runs 2 passes for clean corner sliding.
 */
export function resolvePlayerMovement(x, z, radius, colliders, bounds) {
  let px = x;
  let pz = z;
  const r = Math.max(0.1, radius);

  for (let pass = 0; pass < 2; pass++) {
    for (const box of colliders?.boxes || []) {
      const dx = px - box.cx;
      const dz = pz - box.cz;
      const cos = Math.cos(-box.rotY);
      const sin = Math.sin(-box.rotY);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;

      const clampedX = Math.max(-box.halfW, Math.min(box.halfW, lx));
      const clampedZ = Math.max(-box.halfD, Math.min(box.halfD, lz));
      const diffX = lx - clampedX;
      const diffZ = lz - clampedZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq >= r * r) continue;

      let pushLx = 0;
      let pushLz = 0;
      if (distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const pen = r - dist;
        pushLx = (diffX / dist) * pen;
        pushLz = (diffZ / dist) * pen;
      } else {
        // Center is inside box: push out along nearest axis
        const penX = box.halfW - Math.abs(lx) + r;
        const penZ = box.halfD - Math.abs(lz) + r;
        if (penX < penZ) pushLx = lx >= 0 ? penX : -penX;
        else pushLz = lz >= 0 ? penZ : -penZ;
      }

      const cosW = Math.cos(box.rotY);
      const sinW = Math.sin(box.rotY);
      px += pushLx * cosW - pushLz * sinW;
      pz += pushLx * sinW + pushLz * cosW;
    }

    if (bounds) {
      px = Math.max(bounds.minX, Math.min(bounds.maxX, px));
      pz = Math.max(bounds.minZ, Math.min(bounds.maxZ, pz));
    }
  }

  return { x: px, z: pz };
}
