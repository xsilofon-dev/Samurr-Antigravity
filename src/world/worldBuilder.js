import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/GLTFLoader.js';
import { createBrushEngine } from '../editor/brushEngine.js';
import { computeColliders } from './mapSchema.js';

/**
 * Builds and dynamically updates the 3D world scene from a RoninGo map JSON.
 */
export function createWorldBuilder(scene) {
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);

  const objectsGroup = new THREE.Group();
  worldGroup.add(objectsGroup);

  // Base scene lighting (matches original cathedralScene look)
  scene.background = new THREE.Color(0x06080e);
  scene.fog = new THREE.FogExp2(0x06080e, 0.032);

  const hemi = new THREE.HemisphereLight(0x7c93bd, 0x262d3d, 0.95);
  scene.add(hemi);

  const moonLight = new THREE.DirectionalLight(0xdceaff, 1.85);
  moonLight.position.set(10, 18, 8);
  moonLight.castShadow = true;
  moonLight.shadow.mapSize.set(1024, 1024);
  scene.add(moonLight);

  const rimLight = new THREE.DirectionalLight(0xc2dcff, 1.6);
  rimLight.position.set(-10, 9, -12);
  scene.add(rimLight);

  const heroTorch = new THREE.PointLight(0xff8c24, 2.2, 9);
  heroTorch.position.set(0.8, 1.6, 0.8);
  scene.add(heroTorch);

  const brushEngine = createBrushEngine(60, 60);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ map: brushEngine.texture, roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  ground.userData.isGround = true;
  worldGroup.add(ground);

  // Shared materials
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x202530, roughness: 0.85 });
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x5c6678, metalness: 0.4, roughness: 0.7 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x4b3828, roughness: 0.88 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b312a, roughness: 0.92 });
  const crownMat = new THREE.MeshStandardMaterial({ color: 0x9aa8b8, roughness: 0.9 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x566070, roughness: 0.92 });
  const windowGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffa838, emissive: 0xff7b1c, emissiveIntensity: 2.2, roughness: 0.3,
  });
  const fireGlowMat = new THREE.MeshStandardMaterial({
    color: 0xff7b1c, emissive: 0xff5500, emissiveIntensity: 2.8, roughness: 0.25,
  });
  const enemyMarkerMat = new THREE.MeshStandardMaterial({
    color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 1.5, roughness: 0.4,
  });

  const gltfLoader = new GLTFLoader();
  const glbCache = new Map();

  let dynamicLights = [];
  let objectRoots = new Map(); // id -> THREE.Group
  let enemyMarkers = [];
  let currentColliders = { boxes: [], bridges: [] };
  let isEditorMode = false;

  function buildPropMesh(obj) {
    const group = new THREE.Group();
    group.userData.objectId = obj.id;
    group.userData.objectType = obj.type;

    switch (obj.type) {
      case 'cathedral': {
        const nave = new THREE.Mesh(new THREE.BoxGeometry(14, 5.2, 6.2), stoneMat);
        nave.position.y = 2.6;
        nave.castShadow = true;
        nave.receiveShadow = true;
        group.add(nave);

        const roofGeo = new THREE.CylinderGeometry(0, 4.7, 14.4, 4, 1);
        roofGeo.rotateY(Math.PI / 4);
        roofGeo.rotateZ(Math.PI / 2);
        const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.position.set(0, 6.7, 0);
        roof.scale.set(1, 0.72, 1.06);
        group.add(roof);

        const glow = obj.props?.glowWindows !== false;
        const winMat = glow ? windowGlowMat : stoneMat;
        for (let i = -2; i <= 2; i++) {
          if (i === 0) {
            const door = new THREE.Mesh(new THREE.BoxGeometry(1.7, 3.0, 0.3), new THREE.MeshStandardMaterial({ color: 0x241910 }));
            door.position.set(0, 1.5, 3.12);
            group.add(door);
            const frame = new THREE.Mesh(new THREE.BoxGeometry(2.0, 3.3, 0.16), winMat);
            frame.position.set(0, 1.65, 3.06);
            group.add(frame);
            continue;
          }
          const win = new THREE.Mesh(new THREE.BoxGeometry(1.35, 2.5, 0.2), winMat);
          win.position.set(i * 2.55, 2.5, 3.1);
          group.add(win);
          const arch = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.2, 12), winMat);
          arch.rotation.x = Math.PI / 2;
          arch.position.set(i * 2.55, 3.75, 3.1);
          group.add(arch);
          if (glow) {
            const pt = new THREE.PointLight(0xff8c24, 1.6, 10);
            pt.position.set(i * 2.55, 2.5, 4.3);
            group.add(pt);
            dynamicLights.push({ light: pt, base: 1.6 });
          }
        }
        break;
      }
      case 'wall': {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.8, 0.7), stoneMat);
        wall.position.y = 1.4;
        wall.castShadow = true;
        wall.receiveShadow = true;
        group.add(wall);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(4.15, 0.22, 0.85), roofMat);
        cap.position.y = 2.85;
        group.add(cap);
        break;
      }
      case 'fence': {
        const len = Math.max(2, Number(obj.props?.length || 6));
        const half = len * 0.5;
        for (let x = -half + 0.4; x <= half - 0.3; x += 0.95) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), fenceMat);
          bar.position.set(x, 0.75, 0);
          group.add(bar);
        }
        const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.1, 0.14), fenceMat);
        rail.position.set(0, 1.35, 0);
        group.add(rail);
        const railLow = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.12), fenceMat);
        railLow.position.set(0, 0.35, 0);
        group.add(railLow);
        break;
      }
      case 'lantern': {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 2.7, 6), fenceMat);
        post.position.y = 1.35;
        group.add(post);
        const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), windowGlowMat);
        lamp.position.y = 2.85;
        group.add(lamp);
        const color = obj.props?.lightColor || '#ff9d2e';
        const baseI = Number(obj.props?.intensity || 1.6);
        const pl = new THREE.PointLight(new THREE.Color(color), baseI, 9);
        pl.position.set(0, 2.9, 0.3);
        group.add(pl);
        dynamicLights.push({ light: pl, base: baseI });
        break;
      }
      case 'bonfire': {
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2;
          const st = new THREE.Mesh(new THREE.DodecahedronGeometry(0.26, 0), rockMat);
          st.position.set(Math.cos(ang) * 0.58, 0.18, Math.sin(ang) * 0.58);
          group.add(st);
        }
        const flame = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.05, 6), fireGlowMat);
        flame.position.y = 0.55;
        group.add(flame);
        const baseI = Number(obj.props?.intensity || 2.4);
        const pl = new THREE.PointLight(new THREE.Color(obj.props?.lightColor || '#ff6a1a'), baseI, 11);
        pl.position.set(0, 1.25, 0);
        group.add(pl);
        dynamicLights.push({ light: pl, base: baseI });
        break;
      }
      case 'tree': {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.5, 3.6, 7), trunkMat);
        trunk.position.y = 1.8;
        trunk.castShadow = true;
        group.add(trunk);
        [
          [0, 4.1, 0, 1.6],
          [-1.1, 3.5, 0.5, 1.1],
          [1.0, 3.6, -0.4, 1.2],
          [0.2, 4.9, 0.4, 1.0],
        ].forEach(([x, y, z, r]) => {
          const b = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), crownMat);
          b.position.set(x, y, z);
          b.castShadow = true;
          group.add(b);
        });
        break;
      }
      case 'rock': {
        const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 1), rockMat);
        r.position.y = 0.72;
        r.scale.set(1.15, 0.85, 1.0);
        r.castShadow = true;
        r.receiveShadow = true;
        group.add(r);
        break;
      }
      case 'pillar': {
        const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.4, 1.2), stoneMat);
        base.position.y = 0.2;
        group.add(base);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 3.5, 8), stoneMat);
        shaft.position.y = 2.1;
        shaft.castShadow = true;
        group.add(shaft);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.35, 1.15), roofMat);
        cap.position.y = 4.0;
        group.add(cap);
        break;
      }
      case 'bridge': {
        // Center elevated deck + two sloped ramps matching getGroundHeight()
        const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.25, 3.5), woodMat);
        deck.position.set(0, 1.05, 0);
        deck.receiveShadow = true;
        group.add(deck);

        const rampLen = 2.35;
        const rampAng = Math.atan2(1.05, 2.05);
        for (const dir of [-1, 1]) {
          const ramp = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, rampLen), woodMat);
          ramp.position.set(0, 0.52, dir * 2.7);
          ramp.rotation.x = dir * rampAng;
          ramp.receiveShadow = true;
          group.add(ramp);
        }
        // Side posts
        for (const sx of [-1.55, 1.55]) {
          for (const sz of [-1.5, 0, 1.5]) {
            const p = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.1, 0.18), fenceMat);
            p.position.set(sx, 1.55, sz);
            group.add(p);
          }
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 3.4), fenceMat);
          rail.position.set(sx, 2.0, 0);
          group.add(rail);
        }
        break;
      }
      case 'enemy_spawn': {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.72, 16), enemyMarkerMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.08;
        group.add(ring);
        const pillar = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.5, 6), enemyMarkerMat);
        pillar.position.y = 0.85;
        group.add(pillar);
        group.visible = isEditorMode;
        enemyMarkers.push(group);
        break;
      }
      case 'glb': {
        const url = obj.props?.url;
        const placeholder = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.6, 1.2), stoneMat);
        placeholder.position.y = 0.8;
        group.add(placeholder);
        if (url) {
          loadGlbIntoGroup(url, group, placeholder);
        }
        break;
      }
      default: {
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5), stoneMat);
        box.position.y = 0.75;
        group.add(box);
      }
    }

    group.position.set(obj.position[0], obj.position[1], obj.position[2]);
    group.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
    group.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    group.traverse((child) => {
      child.userData.objectId = obj.id;
    });
    return group;
  }

  function loadGlbIntoGroup(url, targetGroup, placeholder) {
    const mount = (template) => {
      targetGroup.remove(placeholder);
      const clone = template.clone(true);
      clone.traverse((c) => {
        c.userData.objectId = targetGroup.userData.objectId;
        if (c.isMesh) {
          c.castShadow = true;
          c.receiveShadow = true;
        }
      });
      targetGroup.add(clone);
    };

    if (glbCache.has(url)) {
      mount(glbCache.get(url));
      return;
    }

    gltfLoader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        model.scale.setScalar(3.0 / maxDim);
        box.setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        model.position.set(-center.x, -box.min.y, -center.z);
        glbCache.set(url, model);
        mount(model);
      },
      undefined,
      (err) => console.warn('Failed to load GLB prop:', url, err)
    );
  }

  function applyAtmosphere(atm, postUniforms) {
    if (!atm) return;
    const bgCol = new THREE.Color(atm.background || '#06080e');
    scene.background = bgCol;
    scene.fog = new THREE.FogExp2(new THREE.Color(atm.fogColor || atm.background || '#06080e'), atm.fogDensity ?? 0.032);
    moonLight.intensity = atm.moonIntensity ?? 1.85;
    rimLight.intensity = atm.rimIntensity ?? 1.6;
    if (postUniforms && atm.palette !== undefined) {
      postUniforms.uPalette.value = Number(atm.palette);
    }
  }

  function rebuildFromMap(map, editorModeFlag, postUniforms) {
    isEditorMode = !!editorModeFlag;
    while (objectsGroup.children.length > 0) {
      objectsGroup.remove(objectsGroup.children[0]);
    }
    dynamicLights = [];
    objectRoots.clear();
    enemyMarkers = [];

    applyAtmosphere(map.atmosphere, postUniforms);
    brushEngine.redrawAll(map.groundPaint);

    for (const obj of map.objects || []) {
      const meshGroup = buildPropMesh(obj);
      objectsGroup.add(meshGroup);
      objectRoots.set(obj.id, meshGroup);
    }
    currentColliders = computeColliders(map);
  }

  function updateSingleObjectTransform(obj) {
    const g = objectRoots.get(obj.id);
    if (!g) return;
    g.position.set(obj.position[0], obj.position[1], obj.position[2]);
    g.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
    g.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
  }

  function refreshColliders(map) {
    currentColliders = computeColliders(map);
  }

  function setEditorMode(flag) {
    isEditorMode = !!flag;
    enemyMarkers.forEach((m) => { m.visible = isEditorMode; });
  }

  function updateWorld(t, dt, playerPos, isSlashing) {
    heroTorch.position.set(playerPos.x + 0.8, playerPos.y + 1.8, playerPos.z + 0.8);
    heroTorch.intensity = 2.0 + Math.sin(t * 11) * 0.35 + (isSlashing ? 1.8 : 0);
    for (let i = 0; i < dynamicLights.length; i++) {
      const entry = dynamicLights[i];
      entry.light.intensity = entry.base + Math.sin(t * 7 + i * 1.9) * (entry.base * 0.18);
    }
  }

  return {
    worldGroup,
    objectsGroup,
    ground,
    rimLight,
    moonLight,
    brushEngine,
    rebuildFromMap,
    updateSingleObjectTransform,
    refreshColliders,
    applyAtmosphere,
    setEditorMode,
    getObjectMesh: (id) => objectRoots.get(id),
    getPickables: () => [...objectRoots.values()],
    getColliders: () => currentColliders,
    updateWorld,
  };
}
