/*
 * Fx3D — Three.js の背景演出
 *  - つやのあるハートと星がゆっくり漂う（タイトルのみ。マウスで視差）
 *  - 花びら（InstancedMesh）が舞う
 *  - burst(x, y, colors) で紙吹雪
 *  - mood("title" | "game" | "event" | "ending") で雰囲気を切り替え
 */
(function (root) {
  "use strict";
  const THREE = root.THREE;

  function create(canvas, palette) {
    if (!THREE) return stub();
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); }
    catch (e) { console.warn("WebGL が使えないため 3D 演出を省略します", e); return stub(); }
    const reduce = root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setPixelRatio(Math.min(root.devicePixelRatio || 1, 2));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    camera.position.set(0, 0, 30);
    scene.add(new THREE.HemisphereLight(0xffffff, 0xd9cbb5, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(8, 14, 10); scene.add(sun);

    const ink = new THREE.Color(palette.ink);
    const colors = [palette.main, palette.accent, palette.sub2 || "#4cc3d9", "#ffffff"].map(c => new THREE.Color(c));

    /* ---- 漂うハートと星（タイトル用） ---- */
    const heart = new THREE.Shape();
    heart.moveTo(0, -1.1);
    heart.bezierCurveTo(-0.4, -0.7, -1.4, -0.2, -1.4, 0.45);
    heart.bezierCurveTo(-1.4, 1.1, -0.6, 1.35, 0, 0.75);
    heart.bezierCurveTo(0.6, 1.35, 1.4, 1.1, 1.4, 0.45);
    heart.bezierCurveTo(1.4, -0.2, 0.4, -0.7, 0, -1.1);
    const star = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const r = k % 2 ? 0.55 : 1.3, a = Math.PI / 2 + k * Math.PI / 5;
      k ? star.lineTo(Math.cos(a) * r, Math.sin(a) * r) : star.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const ext = { depth: 0.45, bevelEnabled: true, bevelThickness: 0.22, bevelSize: 0.18, bevelSegments: 4, curveSegments: 16 };
    const geos = [new THREE.ExtrudeGeometry(heart, ext), new THREE.ExtrudeGeometry(star, ext)];
    geos.forEach(g => g.center());
    const shapes = [];
    const group = new THREE.Group(); scene.add(group);
    const SHAPES = reduce ? 5 : 12;
    for (let i = 0; i < SHAPES; i++) {
      const g = geos[i % 3 === 2 ? 1 : 0];
      const mat = new THREE.MeshPhongMaterial({ color: colors[i % 3], shininess: 90, specular: 0xffffff, transparent: true, opacity: 0.95 });
      const mesh = new THREE.Mesh(g, mat);
      const side = i % 2 ? 1 : -1;
      mesh.position.set(side * (11 + Math.random() * 9), (Math.random() - 0.5) * 22, -6 - Math.random() * 18);
      const s = 0.6 + Math.random() * 0.9; mesh.scale.setScalar(s);
      mesh.userData = { spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.5),
        base: mesh.position.clone(), phase: Math.random() * 6.28 };
      group.add(mesh); shapes.push(mesh);
    }

    /* ---- 花びら ---- */
    const petalShape = new THREE.Shape();
    petalShape.moveTo(0, 0); petalShape.bezierCurveTo(0.35, 0.25, 0.4, 0.75, 0, 1); petalShape.bezierCurveTo(-0.4, 0.75, -0.35, 0.25, 0, 0);
    const petalGeo = new THREE.ShapeGeometry(petalShape, 4);
    petalGeo.translate(0, -0.5, 0);
    const PETALS = reduce ? 40 : 140;
    const petalMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.85 });
    const petals = new THREE.InstancedMesh(petalGeo, petalMat, PETALS);
    const pData = [];
    const dummy = new THREE.Object3D();
    const petalColor = new THREE.Color(palette.petal || "#ffb7c5");
    for (let i = 0; i < PETALS; i++) {
      pData.push({ x: (Math.random() - 0.5) * 60, y: Math.random() * 40 - 20, z: (Math.random() - 0.5) * 20,
        r: Math.random() * 6, vy: 0.6 + Math.random() * 1.2, sway: Math.random() * 2, s: 0.35 + Math.random() * 0.45 });
      petals.setColorAt(i, petalColor.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.12));
    }
    scene.add(petals);

    /* ---- 紙吹雪 ---- */
    const CONF = 220;
    const confGeo = new THREE.PlaneGeometry(0.35, 0.6);
    const conf = new THREE.InstancedMesh(confGeo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), CONF);
    conf.frustumCulled = false;
    const cData = [];
    for (let i = 0; i < CONF; i++) { cData.push({ life: 0 }); conf.setColorAt(i, colors[0]); }
    scene.add(conf);
    let confCursor = 0;

    const state = { speed: 1, petalAmount: 1, shape: 1, mouseX: 0, mouseY: 0, targetX: 0, targetY: 0, running: true };
    root.addEventListener("pointermove", e => {
      state.targetX = (e.clientX / root.innerWidth - 0.5) * 2;
      state.targetY = (e.clientY / root.innerHeight - 0.5) * 2;
    });

    function resize() {
      const w = root.innerWidth, h = root.innerHeight;
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    root.addEventListener("resize", resize); resize();
    document.addEventListener("visibilitychange", () => { state.running = !document.hidden; if (state.running) loop(); });

    // 画面座標 → z=0 平面上の座標
    function screenToWorld(x, y) {
      const v = new THREE.Vector3((x / root.innerWidth) * 2 - 1, -(y / root.innerHeight) * 2 + 1, 0.5).unproject(camera);
      const dir = v.sub(camera.position).normalize();
      const dist = -camera.position.z / dir.z;
      return camera.position.clone().add(dir.multiplyScalar(dist));
    }

    function burst(x, y, list, count) {
      const p = screenToWorld(x == null ? root.innerWidth / 2 : x, y == null ? root.innerHeight / 2 : y);
      const cols = (list && list.length ? list : [palette.main, palette.accent, palette.ink]).map(c => new THREE.Color(c));
      const n = Math.min(count || 90, CONF);
      for (let k = 0; k < n; k++) {
        const i = confCursor = (confCursor + 1) % CONF;
        const a = Math.random() * Math.PI * 2, sp = 8 + Math.random() * 14;
        cData[i] = { life: 1.6 + Math.random() * 1.2, x: p.x, y: p.y, z: 2 + Math.random() * 4,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp + 8, vz: (Math.random() - 0.5) * 6,
          rx: Math.random() * 6, ry: Math.random() * 6, vr: (Math.random() - 0.5) * 18 };
        conf.setColorAt(i, cols[k % cols.length]);
      }
      conf.instanceColor.needsUpdate = true;
    }

    function mood(name) {
      const G = root.gsap;
      // shape: ハートと星の濃さ（タイトルだけ見せる）、front: 画面の手前に重ねるか（イベントとエンディングの紙吹雪・花びら）
      const cfg = { title: { z: 26, speed: 1.0, petal: 0.6, shape: 0.85, front: 1 }, game: { z: 32, speed: 0.6, petal: 0.16, shape: 0, front: 1 },
        event: { z: 22, speed: 2.0, petal: 0.6, shape: 0, front: 1 }, ending: { z: 20, speed: 0.5, petal: 1.4, shape: 0, front: 1 } }[name] || { z: 30, speed: 1, petal: 1, shape: 0, front: 0 };
      canvas.style.zIndex = cfg.front ? 75 : 0;
      if (G) { G.to(camera.position, { z: cfg.z, duration: 1.6, ease: "power3.inOut" }); G.to(state, { speed: cfg.speed, petalAmount: cfg.petal, shape: cfg.shape, duration: 1.2 }); }
      else { camera.position.z = cfg.z; state.speed = cfg.speed; state.petalAmount = cfg.petal; state.shape = cfg.shape; }
    }

    const clock = new THREE.Clock();
    function loop() {
      if (!state.running) return;
      requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      state.mouseX += (state.targetX - state.mouseX) * 0.04;
      state.mouseY += (state.targetY - state.mouseY) * 0.04;
      group.rotation.y = state.mouseX * 0.12; group.rotation.x = state.mouseY * 0.06;
      group.visible = state.shape > 0.01;
      shapes.forEach(m => {
        const u = m.userData;
        m.material.opacity = 0.95 * state.shape;
        m.rotation.x += u.spin.x * dt * state.speed; m.rotation.y += u.spin.y * dt * state.speed; m.rotation.z += u.spin.z * dt * state.speed;
        m.position.y = u.base.y + Math.sin(t * 0.5 + u.phase) * 1.2;
      });
      const visible = Math.floor(PETALS * Math.min(1, state.petalAmount));
      for (let i = 0; i < PETALS; i++) {
        const d = pData[i];
        d.y -= d.vy * dt * state.speed * 2.2; d.x += Math.sin(t * 0.8 + d.sway) * dt * 1.4; d.r += dt * state.speed;
        if (d.y < -24) { d.y = 24; d.x = (Math.random() - 0.5) * 60; }
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(d.r, d.r * 0.7, d.r * 0.3);
        dummy.scale.setScalar(i < visible ? d.s : 0.0001);
        dummy.updateMatrix(); petals.setMatrixAt(i, dummy.matrix);
      }
      petals.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < CONF; i++) {
        const d = cData[i];
        if (d.life > 0) {
          d.life -= dt; d.vy -= 22 * dt; d.vx *= 0.985; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
          d.rx += d.vr * dt; d.ry += d.vr * 0.6 * dt;
          dummy.position.set(d.x, d.y, d.z); dummy.rotation.set(d.rx, d.ry, 0);
          dummy.scale.setScalar(Math.min(1, d.life * 2));
        } else { dummy.position.set(0, -999, 0); dummy.scale.setScalar(0.0001); }
        dummy.updateMatrix(); conf.setMatrixAt(i, dummy.matrix);
      }
      conf.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
    }
    loop();

    function setPalette(p) {
      shapes.forEach((m, i) => m.material.color.set([p.main, p.accent, p.sub2 || "#4cc3d9"][i % 3]));
      petalMat.color && petals.instanceColor && (() => {
        const pc = new THREE.Color(p.petal || "#ffb7c5");
        for (let i = 0; i < PETALS; i++) petals.setColorAt(i, pc.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.12));
        petals.instanceColor.needsUpdate = true;
      })();
    }
    return { burst, mood, setPalette, ok: true };
  }

  function stub() { return { burst() {}, mood() {}, setPalette() {}, ok: false }; }

  root.Fx3D = { create };
})(window);
