import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { applyRenderStyle } from '../src/style/applyRenderStyle.js';

const THEMES = {
  space: {
    wall: 0xdbe7f6,
    boreInner: 0x0b132b,
    halo: 0x4cc9f0,
    starsVisible: true
  },
  ocean: {
    wall: 0xcdf0ea,
    boreInner: 0x06394c,
    halo: 0x06d6a0,
    starsVisible: true
  },
  cozy: {
    wall: 0xf6ebd8,
    boreInner: 0x2b2d42,
    halo: 0xffb703,
    starsVisible: false
  }
};

export class MRIScene {
  constructor(container, { renderer = null, assetBaseUrl = '.', startFaded = false, onVRSessionChange, onSqueezeVR } = {}) {
    this.container = container;
    this.assetBaseUrl = assetBaseUrl.replace(/\/$/, '');
    this.onVRSessionChange = onVRSessionChange;
    this.onSqueezeVR = onSqueezeVR;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      container.clientWidth / container.clientHeight,
      0.05,
      50
    );

    this.cameraRig = new THREE.Group();
    this.scene.add(this.cameraRig);
    this.cameraRig.add(this.camera);

    this._ownsRenderer = !renderer;
    if (renderer) {
      this.renderer = renderer;
    } else {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      this.renderer.setSize(container.clientWidth, container.clientHeight);
      this.renderer.xr.enabled = true;
      container.appendChild(this.renderer.domElement);
    }

    if (this._ownsRenderer) {
      applyRenderStyle(this.renderer, this.scene);
    } else {
      // Reusing an active WebXR renderer: never call setPixelRatio/shadowMap.enabled while presenting!
      const hemi = new THREE.HemisphereLight(0x9ed8f2, 0x5c4a32, 0.78);
      const sun = new THREE.DirectionalLight(0xffe6b3, 1.45);
      sun.position.set(28, 36, 20);
      this.scene.add(hemi, sun);
    }
    this.scene.background = new THREE.Color(0xdbe7f6);
    this.scene.fog = new THREE.Fog(0xdbe7f6, 10, 22);

    this.tableSlideProgress = 0;
    this.tableSlideTarget = 0;
    this.postureTarget = 0;
    this.postureCurrent = 0;
    this.isScanning = false;
    this.gyroEnabled = false;
    this._gyroQuat = new THREE.Quaternion();
    this._gyroYawOffset = null;
    this._lastAlpha = 0;
    this._vrOffsetX = 0;
    this._vrOffsetY = 0;
    this._vrOffsetZ = 0;
    this._nudgeX = 0;
    this._nudgeY = 0;
    this._nudgeZ = 0;
    this._headWorld = new THREE.Vector3();
    this._forwardVec = new THREE.Vector3();

    this._buildRoom();
    this._buildMRIScanner();
    this._loadStagedRoomProps();
    this._buildCeilingHUD();
    this._buildSeatedHUD();
    this._bindVRControllers();
    this._buildFadeSphere(startFaded);
    this._bindEvents();

    // If reusing an active VR session, align rig 180 deg immediately
    if (this.renderer.xr.isPresenting) {
      this.cameraRig.rotation.y = Math.PI;
    }

    this.startLoop();
  }

  startLoop() {
    this.renderer.setAnimationLoop((t) => this._animate(t));
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    if (this._onResize) window.removeEventListener('resize', this._onResize);
    this.scene.clear();
  }

  _buildRoom() {
    const room = new THREE.Group();

    // Warm wood-tone hospital vinyl floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(9.2, 8.6),
      new THREE.MeshStandardMaterial({ color: 0xdec2a3, roughness: 0.82 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    room.add(floor);

    // Soft blue pathway rug under the MRI bed
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 4.4),
      new THREE.MeshStandardMaterial({ color: 0x8ecae6, roughness: 0.95 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.005, 1.45);
    rug.receiveShadow = true;
    room.add(rug);

    // Room walls (9m wide x 8.4m deep x 3.6m tall)
    this.wallMat = new THREE.MeshStandardMaterial({ color: 0xdbe7f6, roughness: 0.9 });
    const wallSpecs = [
      { pos: [0, 1.8, -3.4], rotY: 0, w: 9.2 },
      { pos: [0, 1.8, 4.8], rotY: Math.PI, w: 9.2 },
      { pos: [-4.5, 1.8, 0.7], rotY: Math.PI / 2, w: 8.6 },
      { pos: [4.5, 1.8, 0.7], rotY: -Math.PI / 2, w: 8.6 }
    ];
    for (const w of wallSpecs) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w.w, 3.6), this.wallMat);
      mesh.position.set(...w.pos);
      mesh.rotation.y = w.rotY;
      room.add(mesh);
    }

    // Baseboard trim
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.6 });
    const trims = [
      { pos: [0, 0.08, -3.38], size: [9.0, 0.16, 0.04] },
      { pos: [0, 0.08, 4.78], size: [9.0, 0.16, 0.04] },
      { pos: [-4.48, 0.08, 0.7], size: [0.04, 0.16, 8.4] },
      { pos: [4.48, 0.08, 0.7], size: [0.04, 0.16, 8.4] }
    ];
    for (const tr of trims) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...tr.size), trimMat);
      m.position.set(...tr.pos);
      room.add(m);
    }

    // Ceiling + calming pediatric LED skylight panel
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(9.2, 8.6),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.95 })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 3.6, 0.7);
    room.add(ceiling);

    const skylight = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 2.4),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
    );
    skylight.rotation.x = Math.PI / 2;
    skylight.position.set(0, 3.58, 1.4);
    room.add(skylight);

    // Control Room Observation Window (front-left wall, visible when sitting up)
    const windowFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 1.35, 0.12),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.4 })
    );
    windowFrame.position.set(-1.7, 1.7, 4.74);
    room.add(windowFrame);

    const windowGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(2.25, 1.1),
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x3b82f6,
        emissiveIntensity: 0.28,
        roughness: 0.15
      })
    );
    windowGlass.position.set(-1.7, 1.7, 4.67);
    windowGlass.rotation.y = Math.PI;
    room.add(windowGlass);

    // Door on front-right wall
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(1.05, 2.15, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5 })
    );
    door.position.set(2.4, 1.075, 4.76);
    room.add(door);

    // Cheerful framed wall murals (left & right walls)
    const muralColors = [0x38bdf8, 0x34d399, 0xfbbf24];
    [-1.2, 1.2].forEach((zPos, idx) => {
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 1.0, 1.4),
        new THREE.MeshStandardMaterial({ color: 0xfef3c7 })
      );
      frame.position.set(-4.46, 1.75, zPos);
      room.add(frame);

      const art = new THREE.Mesh(
        new THREE.PlaneGeometry(1.24, 0.84),
        new THREE.MeshStandardMaterial({
          color: muralColors[idx],
          emissive: muralColors[idx],
          emissiveIntensity: 0.12
        })
      );
      art.position.set(-4.42, 1.75, zPos);
      art.rotation.y = Math.PI / 2;
      room.add(art);
    });

    // Cheerful wall stars above observation window
    const colors = [0xffb703, 0x4cc9f0, 0xf72585, 0x06d6a0];
    for (let i = 0; i < 6; i++) {
      const star = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.11, 0),
        new THREE.MeshStandardMaterial({
          color: colors[i % colors.length],
          emissive: colors[i % colors.length],
          emissiveIntensity: 0.22
        })
      );
      star.position.set(-2.6 + i * 0.68, 2.78 + (i % 2) * 0.22, 4.72);
      room.add(star);
    }

    // Soft interior bore light
    this.boreLight = new THREE.PointLight(0x4cc9f0, 1.35, 4.5);
    this.boreLight.position.set(0, 1.35, -0.35);
    this.scene.add(this.boreLight);

    this.scene.add(room);
  }

  async _loadStagedRoomProps() {
    const loader = new GLTFLoader();
    // Normalize every model by its bounding box to real-world hospital meter heights
    const placements = [
      // Parent / CCLS comfort corner (flush against right wall with zero clipping)
      { url: './assets/models/loungeChairRelax.glb', pos: [3.6, 0, 2.55], rotY: -1.9, targetHeight: 0.85, wall: 'right' },
      { url: './assets/models/sideTableDrawers.glb', pos: [3.8, 0, 1.55], rotY: -Math.PI / 2, targetHeight: 0.58, wall: 'right' },
      { url: './assets/models/lampRoundFloor.glb', pos: [3.9, 0, 3.45], rotY: 0, targetHeight: 1.55, wall: 'right' },
      // Potted plants tucked into front corners (flush with both front and side walls)
      { url: './assets/models/pottedPlant.glb', pos: [-3.8, 0, 4.1], rotY: 0.4, targetHeight: 1.15, wall: 'front-left' },
      { url: './assets/models/pottedPlant.glb', pos: [3.8, 0, 4.1], rotY: -0.6, targetHeight: 1.15, wall: 'front-right' },
      // Supply cabinets flush against right & left walls
      { url: './assets/models/bookcaseClosedWide.glb', pos: [3.8, 0, -0.6], rotY: -Math.PI / 2, targetHeight: 1.65, wall: 'right' },
      { url: './assets/models/bookcaseOpenLow.glb', pos: [-3.8, 0, 2.0], rotY: Math.PI / 2, targetHeight: 0.85, wall: 'left' },
      // Tech / CCLS workstation against front wall
      { url: './assets/models/desk.glb', pos: [-2.8, 0, 4.0], rotY: Math.PI, targetHeight: 0.76, wall: 'front' },
      { url: './assets/models/chairDesk.glb', pos: [-2.8, 0, 3.35], rotY: 0, targetHeight: 0.9 }
    ];

    for (const item of placements) {
      try {
        const url = `${this.assetBaseUrl}/${item.url.replace(/^\.\//, '')}`;
        const gltf = await loader.loadAsync(url);
        const obj = gltf.scene;

        const box = new THREE.Box3().setFromObject(obj);
        const size = box.getSize(new THREE.Vector3());
        const scale = (item.targetHeight * 1.1) / Math.max(size.y, 0.01);
        obj.scale.setScalar(scale);

        obj.position.set(item.pos[0], 0, item.pos[2]);
        obj.rotation.y = item.rotY;

        // Snap base flush to y = 0 and push cleanly inside walls using rotated bounds
        const finalBox = new THREE.Box3().setFromObject(obj);
        obj.position.y -= finalBox.min.y;
        if (item.wall?.includes('right')) obj.position.x += 4.42 - finalBox.max.x;
        if (item.wall?.includes('left')) obj.position.x += -4.42 - finalBox.min.x;
        if (item.wall?.includes('front')) obj.position.z += 4.7 - finalBox.max.z;

        obj.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        this.scene.add(obj);
      } catch (err) {
        console.warn('Could not load prop:', item.url, err);
      }
    }
  }

  _buildMRIScanner() {
    this.mriGroup = new THREE.Group();
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.08 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x60a5fa, roughness: 0.4 });

    const base = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.45, 1.7), accentMat);
    base.position.set(0, 0.225, -0.5);
    base.castShadow = true;
    this.mriGroup.add(base);

    const outerRadius = 1.15;
    const boreRadius = 0.58;
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outerRadius, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, boreRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);

    const housing = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, {
        depth: 1.6,
        bevelEnabled: true,
        bevelSegments: 4,
        steps: 1,
        bevelSize: 0.08,
        bevelThickness: 0.08
      }),
      shellMat
    );
    housing.position.set(0, 1.25, -1.3);
    housing.castShadow = true;
    this.mriGroup.add(housing);

    // Inner bore tunnel
    this.boreMat = new THREE.MeshStandardMaterial({
      color: 0x0b132b,
      emissive: 0x0d1b3e,
      emissiveIntensity: 0.55,
      side: THREE.BackSide,
      roughness: 0.7
    });
    const boreTube = new THREE.Mesh(
      new THREE.CylinderGeometry(boreRadius + 0.01, boreRadius + 0.01, 1.75, 36, 1, true),
      this.boreMat
    );
    boreTube.rotation.x = Math.PI / 2;
    boreTube.position.set(0, 1.25, -0.5);
    this.mriGroup.add(boreTube);

    // Twinkling stars inside bore
    this.boreStars = new THREE.Group();
    const starGeo = new THREE.SphereGeometry(0.011, 6, 6);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (let i = 0; i < 75; i++) {
      const angle = (i / 75) * Math.PI * 2 * 4.1;
      const z = -1.28 + (i / 75) * 1.56;
      const s = new THREE.Mesh(starGeo, starMat);
      s.position.set(
        Math.cos(angle) * (boreRadius - 0.025),
        1.25 + Math.sin(angle) * (boreRadius - 0.025),
        z
      );
      this.boreStars.add(s);
    }
    this.mriGroup.add(this.boreStars);

    // LED Halo Ring
    this.haloMat = new THREE.MeshBasicMaterial({ color: 0x4cc9f0 });
    const halo = new THREE.Mesh(new THREE.TorusGeometry(boreRadius + 0.06, 0.022, 12, 48), this.haloMat);
    halo.position.set(0, 1.25, 0.39);
    this.mriGroup.add(halo);

    // Stationary pedestal
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.72, 1.35), shellMat);
    pedestal.position.set(0, 0.36, 1.45);
    this.mriGroup.add(pedestal);

    // Sliding patient table
    this.tableGroup = new THREE.Group();
    this.tableGroup.position.set(0, 0.78, 1.45);

    const cradle = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.08, 1.95), shellMat);
    this.tableGroup.add(cradle);

    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.07, 1.85),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.65 })
    );
    pad.position.y = 0.07;
    this.tableGroup.add(pad);

    const pillow = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.08, 0.28),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 })
    );
    pillow.position.set(0, 0.13, -0.68);
    this.tableGroup.add(pillow);

    this.mriGroup.add(this.tableGroup);
    this.scene.add(this.mriGroup);
  }

  _buildCeilingHUD() {
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = 640;
    this.hudCanvas.height = 220;
    this.hudCtx = this.hudCanvas.getContext('2d');
    this.hudTex = new THREE.CanvasTexture(this.hudCanvas);

    const hudGeo = new THREE.PlaneGeometry(0.38, 0.13);
    this.ceilingHudMat = new THREE.MeshBasicMaterial({
      map: this.hudTex,
      transparent: true,
      opacity: 0
    });
    this.ceilingHudTargetOpacity = 0;
    this.ceilingHudMesh = new THREE.Mesh(hudGeo, this.ceilingHudMat);
    // Horizontal, facing straight down (-Y), clearing the 0.58m bore roof; tracks headZ as bed slides
    this.ceilingHudMesh.position.set(0, 1.73, 0.77);
    this.ceilingHudMesh.rotation.order = 'YXZ';
    this.ceilingHudMesh.rotation.y = Math.PI;
    this.ceilingHudMesh.rotation.x = Math.PI / 2;
    this.ceilingHudMesh.visible = false;
    this.scene.add(this.ceilingHudMesh);

    this.updateCeilingHUD({
      title: 'Ready for Your Space Ride',
      sub: 'Lay back on the pillow',
      progress: 0,
      color: '#4cc9f0'
    });
  }

  updateCeilingHUD({ title, sub, progress = 0, color = '#06d6a0' }) {
    const ctx = this.hudCtx;
    const w = this.hudCanvas.width;
    const h = this.hudCanvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(11, 19, 43, 0.88)';
    ctx.beginPath();
    ctx.roundRect(8, 8, w - 16, h - 16, 26);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, w / 2, 74);

    ctx.fillStyle = '#b8c4e0';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(sub, w / 2, 118);

    const barX = 64;
    const barY = 148;
    const barW = w - 128;
    const barH = 26;
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 13);
    ctx.fill();

    if (progress > 0) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(barX, barY, Math.max(26, barW * Math.min(1, progress)), barH, 13);
      ctx.fill();
    }

    this.hudTex.needsUpdate = true;
  }

  _buildSeatedHUD() {
    this.seatedCanvas = document.createElement('canvas');
    this.seatedCanvas.width = 640;
    this.seatedCanvas.height = 180;
    this.seatedCtx = this.seatedCanvas.getContext('2d');
    this.seatedTex = new THREE.CanvasTexture(this.seatedCanvas);

    this.seatedHudMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.27),
      new THREE.MeshBasicMaterial({ map: this.seatedTex, transparent: true, opacity: 0.94 })
    );
    this.seatedHudMesh.position.set(0, 1.55, 2.55);
    this.seatedHudMesh.rotation.y = Math.PI;
    this.scene.add(this.seatedHudMesh);

    this.updateSeatedHUD('Sit on the Bed & Lay Back', 'Lay back on the pillow to start');
  }

  updateSeatedHUD(title, sub, visible = true) {
    this.seatedHudMesh.visible = visible;
    if (!visible) return;
    const ctx = this.seatedCtx;
    const w = this.seatedCanvas.width;
    const h = this.seatedCanvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(15, 22, 38, 0.88)';
    ctx.beginPath();
    ctx.roundRect(8, 8, w - 16, h - 16, 26);
    ctx.fill();
    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, w / 2, 74);

    ctx.fillStyle = '#b8c4e0';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(sub, w / 2, 124);

    this.seatedTex.needsUpdate = true;
  }

  _bindVRControllers() {
    for (let i = 0; i < 2; i++) {
      const controller = this.renderer.xr.getController(i);
      controller.addEventListener('selectstart', () => {
        this.onSqueezeVR?.();
      });
      this.cameraRig.add(controller);
    }
  }

  _bindEvents() {
    this._onResize = () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      if (this._ownsRenderer) this.renderer.setSize(w, h);
    };
    window.addEventListener('resize', this._onResize);

    if (this._ownsRenderer) {
      this.renderer.xr.addEventListener('sessionstart', () => {
        this.cameraRig.rotation.y = Math.PI;
        this._vrOffsetX = 0;
        this._vrOffsetZ = 0;
        this.onVRSessionChange?.(true);
      });

      this.renderer.xr.addEventListener('sessionend', () => {
        this.cameraRig.rotation.y = 0;
        this.onVRSessionChange?.(false);
      });
    }
  }

  setTableIn(isIn) {
    this.tableSlideTarget = isIn ? 1 : 0;
  }

  setLyingDown(isLying) {
    this.postureTarget = isLying ? 1 : 0;
    this.ceilingHudTargetOpacity = isLying ? 0.96 : 0;
  }

  setScanning(scanning) {
    this.isScanning = Boolean(scanning);
  }

  setTheme(themeKey) {
    const t = THEMES[themeKey] || THEMES.space;
    this.scene.background.setHex(t.wall);
    this.scene.fog.color.setHex(t.wall);
    this.wallMat.color.setHex(t.wall);
    this.boreMat.color.setHex(t.boreInner);
    this.haloMat.color.setHex(t.halo);
    this.boreLight.color.setHex(t.halo);
    this.boreStars.visible = t.starsVisible;
  }

  setGyroEnabled(enabled) {
    this.gyroEnabled = Boolean(enabled);
  }

  updateGyroOrientation(alpha, beta, gamma) {
    if (!this.gyroEnabled) return;
    this._lastAlpha = alpha;
    if (this._gyroYawOffset === null) {
      this._gyroYawOffset = alpha - 180;
    }
    const adjustedAlpha = alpha - this._gyroYawOffset;
    const euler = new THREE.Euler(
      THREE.MathUtils.degToRad(beta),
      THREE.MathUtils.degToRad(adjustedAlpha),
      -THREE.MathUtils.degToRad(gamma),
      'YXZ'
    );
    this._gyroQuat.setFromEuler(euler);
    const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
    this._gyroQuat.multiply(q1);
    this.camera.quaternion.copy(this._gyroQuat);
  }

  resetOrientation() {
    if (this.gyroEnabled) {
      this._gyroYawOffset = this._lastAlpha - 180;
    }
    if (this.renderer.xr.isPresenting) {
      // 1. Align yaw so current facing direction looks straight into the room (+Z)
      this.camera.getWorldDirection(this._forwardVec);
      const currentYaw = Math.atan2(this._forwardVec.x, this._forwardVec.z);
      this.cameraRig.rotation.y -= currentYaw;
      this.cameraRig.updateMatrixWorld(true);

      // 2. Measure world head position AFTER rotation and shift rig so head sits at center of bed (x=0, z=tableZ-0.10)
      this.camera.getWorldPosition(this._headWorld);
      const seatedCenterZ = this.tableGroup.position.z - 0.10;
      this._vrOffsetX -= this._headWorld.x;
      this._vrOffsetZ -= (this._headWorld.z - seatedCenterZ);
    }
  }

  nudgePosition(dx = 0, dy = 0, dz = 0) {
    this._nudgeX += dx;
    this._nudgeY += dy;
    this._nudgeZ += dz;
  }

  getUpwardLookFactor() {
    this.camera.getWorldDirection(this._forwardVec);
    return this._forwardVec.y;
  }

  getCameraMotionDelta(prevQuat) {
    const angle = this.camera.quaternion.angleTo(prevQuat);
    prevQuat.copy(this.camera.quaternion);
    return angle;
  }

  _buildFadeSphere(startFaded) {
    this._fadeAlpha = startFaded ? 1 : 0;
    this._fadeTarget = 0;
    this._fadeResolve = null;
    this._fadeMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: this._fadeAlpha,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false
    });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 16), this._fadeMat);
    sphere.renderOrder = 9999;
    this.camera.add(sphere);
  }

  fadeTo(targetAlpha) {
    this._fadeTarget = targetAlpha;
    return new Promise((resolve) => {
      this._fadeResolve = resolve;
      setTimeout(() => {
        if (this._fadeResolve === resolve) {
          this._fadeAlpha = targetAlpha;
          this._fadeMat.opacity = targetAlpha;
          this._fadeResolve = null;
          resolve();
        }
      }, 420);
    });
  }

  _animate(time) {
    const t = time * 0.001;
    const dt = this._lastTime ? Math.min(0.05, t - this._lastTime) : 0.016;
    this._lastTime = t;

    // Frame-rate independent slow bed glide (~12 seconds full travel with gentle ease-in/out)
    const speed = 1 / 12;
    if (this.tableSlideProgress < this.tableSlideTarget) {
      this.tableSlideProgress = Math.min(this.tableSlideTarget, this.tableSlideProgress + speed * dt);
    } else if (this.tableSlideProgress > this.tableSlideTarget) {
      this.tableSlideProgress = Math.max(this.tableSlideTarget, this.tableSlideProgress - speed * dt);
    }
    const eased = this.tableSlideProgress * this.tableSlideProgress * (3 - 2 * this.tableSlideProgress);
    this.tableGroup.position.z = THREE.MathUtils.lerp(1.45, 0.15, eased);

    this.postureCurrent += (this.postureTarget - this.postureCurrent) * 0.045;

    const headZ = this.tableGroup.position.z - 0.68;

    // Move the down-facing status screen smoothly with the bed/patient, fading in when lying back
    this.ceilingHudMesh.position.z = headZ + 0.18;
    this.ceilingHudMat.opacity += (this.ceilingHudTargetOpacity - this.ceilingHudMat.opacity) * Math.min(1, dt * 4.5);
    this.ceilingHudMesh.visible = this.ceilingHudMat.opacity > 0.01;

    if (this.renderer.xr.isPresenting) {
      // Start seated at center of bed (tableZ - 0.10) so laying back ~0.58m lands head directly on pillow (tableZ - 0.68)
      const seatedCenterZ = this.tableGroup.position.z - 0.10;
      this.cameraRig.position.set(
        this._vrOffsetX + this._nudgeX,
        0.28 + this._vrOffsetY + this._nudgeY,
        seatedCenterZ + this._vrOffsetZ + this._nudgeZ
      );
    } else {
      const eyeY = THREE.MathUtils.lerp(1.45, 1.08, this.postureCurrent);
      this.cameraRig.position.set(0, 0, 0);
      this.camera.position.set(0, eyeY, headZ + THREE.MathUtils.lerp(0.2, 0.0, this.postureCurrent));

      if (!this.gyroEnabled) {
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = Math.PI;
        this.camera.rotation.x = THREE.MathUtils.lerp(0.05, 1.32, this.postureCurrent);
        this.camera.rotation.z = 0;
      }
    }

    if (this.isScanning) {
      this.boreLight.intensity = 1.1 + (0.5 + Math.sin(t * 5) * 0.5) * 0.9;
    } else {
      this.boreLight.intensity = 1.25;
    }

    if (Math.abs(this._fadeTarget - this._fadeAlpha) > 0.005) {
      this._fadeAlpha += (this._fadeTarget - this._fadeAlpha) * 0.14;
      this._fadeMat.opacity = this._fadeAlpha;
    } else if (this._fadeResolve) {
      this._fadeAlpha = this._fadeTarget;
      this._fadeMat.opacity = this._fadeAlpha;
      const r = this._fadeResolve;
      this._fadeResolve = null;
      r();
    }

    this.renderer.render(this.scene, this.camera);
  }
}
