import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/GLTFLoader.js';
import { buildAutoRiggedSkinnedMesh } from './autoRig.js?v=11';
import { createRoninCape } from './capePhysics.js?v=11';

function easeOutCubic(x) {
  return 1 - Math.pow(1 - x, 3);
}
function easeInOutBack(x) {
  const c1 = 1.4;
  return x < 0.5
    ? (Math.pow(2 * x, 2) * ((c1 + 1) * 2 * x - c1)) / 2
    : (Math.pow(2 * x - 2, 2) * ((c1 + 1) * (x * 2 - 2) + c1) + 2) / 2;
}
function damp(cur, target, speed, dt) {
  return cur + (target - cur) * (1 - Math.exp(-speed * dt));
}
function dampBone(bone, tx, ty, tz, speed, dt) {
  const k = 1 - Math.exp(-speed * dt);
  bone.rotation.x += (tx - bone.rotation.x) * k;
  bone.rotation.y += (ty - bone.rotation.y) * k;
  bone.rotation.z += (tz - bone.rotation.z) * k;
}

export function createRoninController(scene, onNotify) {
  const root = new THREE.Group();
  scene.add(root);

  let activeRig = null; // { skinned, bones, katanaGroup, bladeMat, slashTrail, trailMat }
  let customGlb = null;
  let activeMixer = null;
  const cape = createRoninCape(scene);
  cape.mesh.visible = false;

  // === Зовнішній світ: межі арени, колізії об'єктів та висота підлоги/мостів ===
  let arenaBounds = { minX: -14, maxX: 14, minZ: -5.5, maxZ: 12 };
  let collisionFn = null;    // (x, z, radius, bounds) => { x, z }
  let groundHeightFn = null; // (x, z) => number

  function setWorldPhysics({ bounds, resolveCollision, getGroundHeight }) {
    if (bounds) arenaBounds = bounds;
    collisionFn = resolveCollision || null;
    groundHeightFn = getGroundHeight || null;
  }

  function setSpawn(sp) {
    if (!sp) return;
    root.position.set(sp.x ?? 0, sp.y ?? 0, sp.z ?? 1.5);
    root.rotation.y = sp.rotY ?? 0;
    posY = sp.y ?? 0;
    vx = 0; vy = 0; vz = 0;
    grounded = true;
    rollTimer = 0;
    slashTimer = 0;
    if (activeRig) cape.resetToBone(activeRig.bones.chest, root);
  }

  // === Фізика переміщення (інерція, стрибок, гравітація, перекат, випади) ===
  let vx = 0, vz = 0, vy = 0;
  let posY = 0;
  let grounded = true;
  let bankAngle = 0;       // нахил корпусу в поворотах
  let landImpact = 0;      // присідання при приземленні (0..1)
  let cameraShake = 0;     // мікротряска камери при ударах/приземленні

  // === Бойові та анімаційні стани ===
  let speedBlend = 0;      // 0 = спокій, 1 = біг, 1.5 = спринт
  let walkPhase = 0;
  let prevStepSign = 1;

  let comboStep = 0;       // 0, 1, 2
  let comboWindow = 0;
  let slashTimer = 0;
  let slashDuration = 0.36;
  let airSlashing = false;

  let rollTimer = 0;
  const rollDuration = 0.48;
  let rollCooldown = 0;
  const rollDir = new THREE.Vector3(0, 0, 1);

  // === Легкий пул 3D-пилу/іскор під ногами при кроках, приземленні та перекаті ===
  const DUST_MAX = 42;
  const dustParticles = [];
  const dustGroup = new THREE.Group();
  scene.add(dustGroup);
  const dustGeo = new THREE.DodecahedronGeometry(0.11, 0);
  for (let i = 0; i < DUST_MAX; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xb8c4d8, transparent: true, opacity: 0, depthWrite: false });
    const m = new THREE.Mesh(dustGeo, mat);
    m.visible = false;
    dustGroup.add(m);
    dustParticles.push({ mesh: m, mat, life: 0, maxLife: 0.4, vx: 0, vy: 0, vz: 0, scale0: 1 });
  }
  let dustCursor = 0;

  function spawnDust(x, y, z, count = 4, spread = 1.1, isAmber = false) {
    for (let i = 0; i < count; i++) {
      const p = dustParticles[dustCursor++ % DUST_MAX];
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.4 + Math.random() * 0.9) * spread;
      p.mesh.position.set(x + (Math.random() - 0.5) * 0.25, y + 0.08, z + (Math.random() - 0.5) * 0.25);
      p.vx = Math.cos(ang) * spd;
      p.vy = 0.65 + Math.random() * 1.15;
      p.vz = Math.sin(ang) * spd;
      p.maxLife = 0.32 + Math.random() * 0.24;
      p.life = p.maxLife;
      p.scale0 = 0.65 + Math.random() * 0.75;
      p.mat.color.setHex(isAmber ? 0xffa030 : 0xa5b4cc);
      p.mesh.visible = true;
    }
  }

  function updateDust(dt) {
    for (let i = 0; i < DUST_MAX; i++) {
      const p = dustParticles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      const k = p.life / p.maxLife;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vy -= 2.2 * dt;
      p.mesh.scale.setScalar(p.scale0 * (1.4 - k * 0.65));
      p.mat.opacity = k * 0.55;
    }
  }

  const gltfLoader = new GLTFLoader();
  const sculptMat = new THREE.MeshStandardMaterial({
    color: 0xdbe4f2,
    roughness: 0.52,
    metalness: 0.26,
    side: THREE.DoubleSide,
  });

  function clearHero() {
    if (activeRig) {
      root.remove(activeRig.skinned);
      root.remove(activeRig.slashTrail);
      activeRig = null;
    }
    cape.mesh.visible = false;
    if (customGlb) {
      root.remove(customGlb);
      customGlb = null;
    }
    activeMixer = null;
  }

  function mountAutoRiggedGltf(gltf, label, onLoaded) {
    clearHero();

    if (gltf.animations && gltf.animations.length > 0) {
      const model = gltf.scene;
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      model.scale.setScalar(2.6 / (Math.max(size.x, size.y, size.z) || 1));
      box.setFromObject(model);
      const center = box.getCenter(new THREE.Vector3());
      model.position.set(-center.x, -box.min.y, -center.z);
      customGlb = model;
      root.add(customGlb);
      activeMixer = new THREE.AnimationMixer(customGlb);
      activeMixer.clipAction(gltf.animations[0]).play();
      onLoaded?.();
      onNotify(`⚔️ Завантажено анімовану модель: ${label}`);
      return;
    }

    let firstMesh = null;
    gltf.scene.traverse((obj) => {
      if (!firstMesh && obj.isMesh && obj.geometry) firstMesh = obj;
    });
    if (!firstMesh) {
      onNotify('❌ У файлі .glb не знайдено 3D-геометрії');
      return;
    }

    const hasTex = firstMesh.material && (firstMesh.material.map || firstMesh.material.vertexColors);
    const mat = hasTex ? firstMesh.material : sculptMat;

    activeRig = buildAutoRiggedSkinnedMesh(firstMesh.geometry, mat);
    root.add(activeRig.skinned);
    root.add(activeRig.slashTrail);
    cape.mesh.visible = true;
    cape.resetToBone(activeRig.bones.chest, root);

    onLoaded?.();
    onNotify(`⚔️ ${label}: фізичний плащ (Verlet), стрибок, перекат і 3-ударне комбо готові!`);
  }

  function loadDefaultRonin() {
    gltfLoader.load(
      './assets/ronin_3d_opt.glb',
      (gltf) => mountAutoRiggedGltf(gltf, 'Самурай-Ронін'),
      undefined,
      () => {
        gltfLoader.load('./assets/ronin_3d.glb', (gltf) => mountAutoRiggedGltf(gltf, 'Самурай-Ронін'));
      }
    );
  }

  loadDefaultRonin();

  function loadCustomGLB(file, onLoaded) {
    const url = URL.createObjectURL(file);
    onNotify(`⏳ Ригінг та завантаження ${file.name}...`);
    gltfLoader.load(
      url,
      (gltf) => {
        URL.revokeObjectURL(url);
        mountAutoRiggedGltf(gltf, file.name, onLoaded);
      },
      undefined,
      (err) => {
        URL.revokeObjectURL(url);
        console.error(err);
        onNotify('❌ Не вдалося прочитати .GLB/.GLTF файл');
      }
    );
  }

  function resetToRonin() {
    loadDefaultRonin();
  }

  // === Стрибок (Пробіл) ===
  function triggerJump() {
    if (!grounded || rollTimer > 0) return;
    vy = 10.6;
    grounded = false;
    spawnDust(root.position.x, 0, root.position.z, 7, 1.35, false);
  }

  // === 3-ударне комбо катаною + удар у повітрі (ЛКМ / F) ===
  function triggerSlash() {
    if (rollTimer > 0.14 || slashTimer > 0.11) return;
    rollTimer = 0; // можна перервати кінець перекату раптовим ударом!

    if (!grounded) {
      comboStep = 2;
      slashDuration = 0.42;
      slashTimer = slashDuration;
      comboWindow = 0.85;
      airSlashing = true;
      vy = Math.min(vy, -7.5); // різкий удар вниз у повітрі!
      cameraShake = Math.max(cameraShake, 0.22);
      return;
    }

    comboStep = comboWindow > 0 ? (comboStep + 1) % 3 : 0;
    slashDuration = comboStep === 2 ? 0.44 : 0.34;
    slashTimer = slashDuration;
    comboWindow = 0.92;
    airSlashing = false;

    // Реальний бойовий випад уперед на кожному ударі!
    const lunge = comboStep === 2 ? 8.2 : 5.4;
    vx += Math.sin(root.rotation.y) * lunge;
    vz += Math.cos(root.rotation.y) * lunge;
    cameraShake = Math.max(cameraShake, comboStep === 2 ? 0.28 : 0.14);
    spawnDust(root.position.x, 0, root.position.z, 5, 1.2, true);
  }

  // === Бойовий перекат / ривок самурая (ПКМ / E / Ctrl або сенсорна кнопка) ===
  function triggerDash(camYaw, keys, touchMove) {
    if (rollCooldown > 0 || rollTimer > 0) return;
    let mx = 0, mz = 0;
    if (keys['KeyW'] || keys['ArrowUp']) mz -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) mz += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) mx -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) mx += 1;
    if (mx === 0 && mz === 0 && touchMove && (touchMove.x !== 0 || touchMove.z !== 0)) {
      mx = touchMove.x;
      mz = touchMove.z;
    }
    const ang = (mx !== 0 || mz !== 0) ? (Math.atan2(mx, mz) + camYaw) : root.rotation.y;
    root.rotation.y = ang;
    rollDir.set(Math.sin(ang), 0, Math.cos(ang));
    vx = rollDir.x * 11.2;
    vz = rollDir.z * 11.2;
    rollTimer = rollDuration;
    rollCooldown = 0.72;
    slashTimer = 0;
    spawnDust(root.position.x, posY, root.position.z, 8, 1.5, false);
  }

  function setFxVisible(v) {
    dustGroup.visible = v;
    if (activeRig && activeRig.slashTrail) {
      if (!v) {
        activeRig._trailWasVis = activeRig.slashTrail.visible;
        activeRig.slashTrail.visible = false;
      } else if (activeRig._trailWasVis) {
        activeRig.slashTrail.visible = true;
      }
    }
  }

  function update(t, dt, keys, camYaw, touchMove) {
    if (comboWindow > 0) comboWindow -= dt;
    if (rollCooldown > 0) rollCooldown -= dt;
    if (landImpact > 0) landImpact = Math.max(0, landImpact - dt * 4.5);
    if (cameraShake > 0) cameraShake = Math.max(0, cameraShake - dt * 1.8);

    updateDust(dt);

    let mx = 0, mz = 0;
    if (keys['KeyW'] || keys['ArrowUp']) mz -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) mz += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) mx -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) mx += 1;

    let analogMag = 1.0;
    let touchSprint = false;
    if (mx === 0 && mz === 0 && touchMove && (touchMove.x !== 0 || touchMove.z !== 0)) {
      mx = touchMove.x;
      mz = touchMove.z;
      analogMag = Math.min(1.0, Math.hypot(mx, mz));
      touchSprint = !!touchMove.sprint;
    }

    const moving = mx !== 0 || mz !== 0;
    const sprinting = moving && (keys['ShiftLeft'] || keys['ShiftRight'] || touchSprint);

    // 1. Горизонтальна фізика з розгоном, гальмуванням і нахилом у поворотах
    let turnRate = 0;
    if (rollTimer > 0) {
      rollTimer = Math.max(0, rollTimer - dt);
      const rollP = 1 - rollTimer / rollDuration;
      const rollSpd = 11.5 * (1 - rollP * 0.45);
      vx = rollDir.x * rollSpd;
      vz = rollDir.z * rollSpd;
      if (rollTimer === 0 && grounded) {
        landImpact = 0.45;
        spawnDust(root.position.x, 0, root.position.z, 6, 1.2, false);
      }
    } else if (moving) {
      const moveAngle = Math.atan2(mx, mz) + camYaw;
      const maxSpd = (sprinting ? 8.2 : 5.0 * Math.max(0.45, analogMag)) * (slashTimer > 0 ? 0.35 : 1.0);
      const targetVx = Math.sin(moveAngle) * maxSpd;
      const targetVz = Math.cos(moveAngle) * maxSpd;
      const accel = grounded ? 28.0 : 9.0;
      vx += (targetVx - vx) * Math.min(1, dt * accel);
      vz += (targetVz - vz) * Math.min(1, dt * accel);

      let diff = moveAngle - root.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const stepRot = diff * Math.min(1, dt * (grounded ? 13 : 6));
      root.rotation.y += stepRot;
      turnRate = Math.max(-1, Math.min(1, diff * 1.4));
    } else {
      const drag = grounded ? 14.0 : 2.5;
      vx *= Math.max(0, 1 - drag * dt);
      vz *= Math.max(0, 1 - drag * dt);
      if (Math.hypot(vx, vz) < 0.04) { vx = 0; vz = 0; }
    }

    // 2. Застосовуємо горизонтальне переміщення з колізіями об'єктів і межами арени
    let nextX = root.position.x + vx * dt;
    let nextZ = root.position.z + vz * dt;
    if (collisionFn) {
      const resolved = collisionFn(nextX, nextZ, 0.48, arenaBounds);
      nextX = resolved.x;
      nextZ = resolved.z;
    } else {
      nextX = Math.max(arenaBounds.minX, Math.min(arenaBounds.maxX, nextX));
      nextZ = Math.max(arenaBounds.minZ, Math.min(arenaBounds.maxZ, nextZ));
    }
    root.position.x = nextX;
    root.position.z = nextZ;

    // 3. Вертикальна фізика (стрибок + гравітація + висота підлоги/моста)
    const floorY = groundHeightFn ? groundHeightFn(nextX, nextZ) : 0;
    if (!grounded || vy !== 0 || posY > floorY + 0.02) {
      vy -= 26.5 * dt;
      posY += vy * dt;
      if (posY <= floorY) {
        posY = floorY;
        const impact = Math.min(1, Math.abs(vy) / 13);
        vy = 0;
        grounded = true;
        landImpact = Math.max(landImpact, 0.35 + impact * 0.65);
        cameraShake = Math.max(cameraShake, airSlashing ? 0.36 : impact * 0.16);
        spawnDust(root.position.x, floorY, root.position.z, airSlashing ? 14 : 9, airSlashing ? 2.2 : 1.5, airSlashing);
        airSlashing = false;
      }
    } else {
      // Плавне підняття на рампу мосту
      posY = floorY;
      grounded = true;
    }
    root.position.y = posY;

    // Реальна швидкість по землі синхронізує цикл кроків (нуль ковзання!)
    const horizSpeed = Math.hypot(vx, vz);
    const normSpeed = Math.min(1.6, horizSpeed / 5.0);
    speedBlend += (normSpeed - speedBlend) * Math.min(1, dt * 12);
    bankAngle += (turnRate * Math.min(1, normSpeed) * 0.24 - bankAngle) * Math.min(1, dt * 10);

    if (grounded && rollTimer <= 0 && horizSpeed > 0.25) {
      walkPhase += horizSpeed * dt * 2.15;
      const curSign = Math.sin(walkPhase) >= 0 ? 1 : -1;
      if (curSign !== prevStepSign) {
        prevStepSign = curSign;
        // Пил під лівим або правим чоботом точно в момент постановки ноги!
        const side = curSign * 0.22;
        const fx = root.position.x + Math.cos(root.rotation.y) * side;
        const fz = root.position.z - Math.sin(root.rotation.y) * side;
        spawnDust(fx, 0, fz, sprinting ? 4 : 2, sprinting ? 1.15 : 0.75, false);
      }
    }

    // === 3. Скелетна біомеханіка 14 кісток із плавним пружинним блендером поз ===
    if (activeRig) {
      const b = activeRig.bones;
      const w = Math.min(1.5, speedBlend);
      const sprintK = Math.max(0, w - 0.95);
      const s = Math.sin(walkPhase);
      const c = Math.cos(walkPhase);
      const bounce = -Math.cos(walkPhase * 2);

      // Цільові пози для всіх 14 кісток (потім плавно згладжуються без 1-кадрових ривків!)
      let hipX = 0, hipY = 1.12, hipZ = 0.02;
      let hipRx = 0, hipRy = 0, hipRz = 0;
      let spRx = 0, spRy = 0, spRz = 0;
      let chRx = 0, chRy = 0, chRz = 0;
      let hdRx = 0, hdRy = 0, hdRz = 0;
      let luaRx = 0, luaRy = 0, luaRz = -0.52;
      let lfaRx = -0.35, lfaRy = 0, lfaRz = -0.10;
      let ruaRx = 0, ruaRy = 0, ruaRz = 0.52;
      let rfaRx = -0.35, rfaRy = 0.08, rfaRz = 0.10;
      let ltRx = 0, lsRx = 0.08, lfRx = 0;
      let rtRx = 0, rsRx = 0.08, rfRx = 0;
      let poseSpeed = 16;

      if (rollTimer > 0) {
        // --- ПЕРЕКАТ (згруповане бойове сальто вперед 360°!) ---
        const rp = 1 - rollTimer / rollDuration;
        const spin = easeOutCubic(rp) * Math.PI * 2;
        const tuck = Math.sin(rp * Math.PI);

        hipY = 1.12 - tuck * 0.44;
        hipRx = spin;
        spRx = 0.62 * tuck;
        chRx = 0.42 * tuck;
        hdRx = 0.48 * tuck;

        ltRx = -1.32 * tuck; lsRx = 1.72 * tuck; lfRx = 0.35 * tuck;
        rtRx = -1.22 * tuck; rsRx = 1.72 * tuck; rfRx = 0.35 * tuck;

        luaRx = -1.05 * tuck; luaRz = -0.35; lfaRx = -1.25 * tuck;
        ruaRx = -1.05 * tuck; ruaRz =  0.35; rfaRx = -1.25 * tuck;
        poseSpeed = 28;
        // Нормалізуємо кут обертання після завершення сальто, щоб не крутився назад!
        if (rollTimer <= dt * 1.1) {
          b.hips.rotation.x = b.hips.rotation.x % (Math.PI * 2);
          if (b.hips.rotation.x > Math.PI) b.hips.rotation.x -= Math.PI * 2;
        }
      } else if (!grounded) {
        // --- СТРИБОК / ПОЛІТ (живе групування з відтягнутими носками) ---
        const rise = Math.max(-1, Math.min(1, vy / 9.5));
        hipY = 1.15;
        hipRx = -rise * 0.14;
        hipRz = -bankAngle * 0.65;

        spRx = 0.22 - rise * 0.12;
        chRx = 0.10;
        hdRx = -0.14 + rise * 0.10;

        ltRx = -0.92 - rise * 0.24; lsRx = 1.38 + rise * 0.20; lfRx = 0.38;
        rtRx = -0.32 + rise * 0.15; rsRx = 0.88;               rfRx = 0.32;

        luaRx = -0.52 - rise * 0.45; luaRz = -0.28; lfaRx = -0.92;
        ruaRx = -0.45 - rise * 0.45; ruaRz =  0.28; rfaRx = -0.88;
        poseSpeed = 14;
      } else {
        // --- СПОКІЙ (живий перенос ваги + дихання), БІГ, СПРИНТ + ПОСАДКА ---
        const squat = landImpact * 0.30;
        const idleK = Math.max(0, 1 - w * 1.4);
        const sway = Math.sin(t * 1.45) * idleK;
        const breath = Math.sin(t * 2.5) * idleK;

        const runBounce = bounce * (0.095 + sprintK * 0.045) * Math.min(1.25, w);
        const crouch = -0.06 * w - 0.09 * sprintK - squat;

        hipX = c * 0.055 * Math.min(1, w) + sway * 0.032;
        hipY = 1.12 + crouch + runBounce + breath * 0.018;
        hipRx = 0.06 * w + squat * 0.38;
        hipRy = s * 0.24 * Math.min(1.25, w) + sway * 0.06;
        hipRz = c * 0.08 * Math.min(1, w) - bankAngle + sway * 0.03;

        // 8-фазний живий крок: високий винос стегна, різке згинання коліна, перекат стопи з п'яти на носок!
        const strideAmp = 0.90 * Math.min(1.32, w);
        ltRx = -s * strideAmp - squat * 1.12 - 0.06 * w;
        rtRx =  s * strideAmp - squat * 1.12 - 0.06 * w;
        lsRx = Math.max(0,  c * 1.32 * Math.min(1.25, w)) + Math.max(0, -s) * 0.22 * w + 0.10 + squat * 2.0;
        rsRx = Math.max(0, -c * 1.32 * Math.min(1.25, w)) + Math.max(0,  s) * 0.22 * w + 0.10 + squat * 2.0;

        // Перекат стопи: підйом носка на виносі ноги вперед (-0.24), поштовх носком позаду (+0.45)
        lfRx = (s > 0 ? -s * 0.26 : -s * 0.45) * Math.min(1.2, w) - squat * 0.65;
        rfRx = (s < 0 ?  s * 0.26 :  s * 0.45) * Math.min(1.2, w) - squat * 0.65;

        // Вільні плечі + протифазне скручування торсу + інерція голови/капелюха
        const lean = 0.18 * w + 0.25 * sprintK + squat * 0.55;
        spRx = lean + breath * 0.03;
        spRy = -s * 0.26 * Math.min(1.2, w) - sway * 0.05;
        spRz = -bankAngle * 0.6;

        chRx = 0.07 * w + breath * 0.025;
        chRy = -s * 0.22 * Math.min(1.2, w);

        hdRx = -lean * 0.58 - breath * 0.02;
        hdRy = s * 0.20 * Math.min(1, w) + sway * 0.08;
        hdRz = bankAngle * 0.45 + Math.sin(t * 1.1) * 0.03 * idleK;

        // Розмашистий живий хід рук (плечі тепер повністю вільні!)
        const armSwing = 0.86 * Math.min(1.3, w);
        const lArmF = s * armSwing;
        const rArmF = -s * armSwing;

        luaRx = 0.08 + lArmF + sprintK * 0.14;
        luaRz = -0.52 + Math.min(0.14, w * 0.08) + breath * 0.025;
        lfaRx = -0.34 - Math.max(0, -lArmF) * 0.78 - 0.30 * w;

        ruaRx = -0.04 + rArmF + sprintK * 0.14;
        ruaRz = 0.52 - Math.min(0.14, w * 0.08) - breath * 0.025;
        rfaRx = -0.34 - Math.max(0, -rArmF) * 0.78 - 0.28 * w;
        poseSpeed = 16;
      }

      // === 4. Бойові удари Іайдо (клинок і дуга з'являються ЛИШЕ під час атаки!) ===
      if (slashTimer > 0) {
        slashTimer = Math.max(0, slashTimer - dt);
        const rawP = 1 - slashTimer / slashDuration;
        const p = easeOutCubic(rawP);
        const swing = Math.sin(rawP * Math.PI);
        poseSpeed = 30; // гостра, блискавична реакція на удар!

        if (comboStep === 0) {
          spRx += 0.16 * swing;
          chRy = -0.95 + p * 1.95;
          luaRx = 0.55; luaRz = -0.36;
          ruaRx = -0.95 + p * 1.35; ruaRy = -1.05 + p * 2.35; ruaRz = 0.88;
          rfaRx = -0.22; rfaRy = 0.12; rfaRz = 0.14;
          activeRig.slashTrail.rotation.set(Math.PI / 2 - 0.24, 0, -0.6 + p * 1.7);
        } else if (comboStep === 1) {
          spRx += 0.12 * swing;
          chRy = 0.95 - p * 1.95;
          luaRx = -0.45; luaRz = -0.28;
          ruaRx = 0.35 - p * 1.55; ruaRy = 1.2 - p * 2.45; ruaRz = 0.72;
          rfaRx = -0.30; rfaRy = 0.12; rfaRz = 0.14;
          activeRig.slashTrail.rotation.set(Math.PI / 2 + 0.32, 0, 1.3 - p * 2.0);
        } else {
          const pBack = easeInOutBack(rawP);
          spRx = -0.30 + p * 0.82;
          chRy = (1 - p) * 0.55;
          luaRx = -1.55 + p * 2.05; luaRy = 0.35; luaRz = -0.32;
          ruaRx = -2.45 + pBack * 3.0; ruaRy = 0; ruaRz = 0.24;
          rfaRx = -0.18; rfaRy = 0.12; rfaRz = 0.14;
          activeRig.slashTrail.rotation.set(0.08, Math.PI / 2, -0.9 + p * 1.8);
        }

        const showTrail = slashTimer > 0 && rawP > 0.1 && rawP < 0.88;
        activeRig.katanaGroup.visible = true;
        activeRig.slashTrail.visible = showTrail;
        activeRig.trailMat.opacity = showTrail ? Math.pow(swing, 1.3) * 0.9 : 0;
        activeRig.slashTrail.scale.setScalar(0.9 + swing * 0.3);
        if (activeRig.bladeMat) activeRig.bladeMat.emissiveIntensity = showTrail ? swing * 2.0 : 0.45;
      } else {
        activeRig.katanaGroup.visible = comboWindow > 0.58 && rollTimer <= 0;
        activeRig.slashTrail.visible = false;
        activeRig.trailMat.opacity = 0;
        if (activeRig.bladeMat) activeRig.bladeMat.emissiveIntensity = 0;
      }

      // Застосовуємо плавну пружинну інтерполяцію до всіх 14 кісток (голова має легшу інерцію!)
      b.hips.position.x = damp(b.hips.position.x, hipX, poseSpeed, dt);
      b.hips.position.y = damp(b.hips.position.y, hipY, poseSpeed, dt);
      b.hips.position.z = damp(b.hips.position.z, hipZ, poseSpeed, dt);
      if (rollTimer > 0) {
        b.hips.rotation.set(hipRx, hipRy, hipRz);
      } else {
        dampBone(b.hips, hipRx, hipRy, hipRz, poseSpeed, dt);
      }
      dampBone(b.spine,     spRx,  spRy,  spRz,  poseSpeed * 0.9, dt);
      dampBone(b.chest,     chRx,  chRy,  chRz,  poseSpeed * 0.9, dt);
      dampBone(b.head,      hdRx,  hdRy,  hdRz,  poseSpeed * 0.55, dt); // природна інерція капелюха!
      dampBone(b.lUpperArm, luaRx, luaRy, luaRz, poseSpeed, dt);
      dampBone(b.lForearm,  lfaRx, lfaRy, lfaRz, poseSpeed, dt);
      dampBone(b.rUpperArm, ruaRx, ruaRy, ruaRz, poseSpeed, dt);
      dampBone(b.rForearm,  rfaRx, rfaRy, rfaRz, poseSpeed, dt);
      dampBone(b.lThigh,    ltRx,  0,     0,     poseSpeed * 1.15, dt);
      dampBone(b.lShin,     lsRx,  0,     0,     poseSpeed * 1.15, dt);
      dampBone(b.lFoot,     lfRx,  0,     0,     poseSpeed * 1.2, dt);
      dampBone(b.rThigh,    rtRx,  0,     0,     poseSpeed * 1.15, dt);
      dampBone(b.rShin,     rsRx,  0,     0,     poseSpeed * 1.15, dt);
      dampBone(b.rFoot,     rfRx,  0,     0,     poseSpeed * 1.2, dt);

      // Verlet-симуляція плаща в світових координатах після оновлення всіх кісток!
      cape.update(t, dt, b.chest, b.hips, root, Math.min(1.2, horizSpeed / 7.5));
    }

    if (activeMixer) activeMixer.update(dt);
    return {
      isSlashing: slashTimer > 0 || rollTimer > 0,
      shake: cameraShake,
      speedRatio: Math.min(1, horizSpeed / 8.2),
    };
  }

  return { root, capeMesh: cape.mesh, loadCustomGLB, resetToRonin, setWorldPhysics, setSpawn, triggerJump, triggerSlash, triggerDash, setFxVisible, update };
}
