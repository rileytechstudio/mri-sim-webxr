import * as THREE from 'three';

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
  constructor(container, { onVRSessionChange, onSqueezeVR } = {}) {
    this.container = container;
    this.onVRSessionChange = onVRSessionChange;
    this.onSqueezeVR = onSqueezeVR;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdbe7f6);
    this.scene.fog = new THREE.Fog(0xdbe7f6, 9, 20);

    this.camera = new THREE.PerspectiveCamera(
      68,
      container.clientWidth / container.clientHeight,
      0.05,
      50
    );

    // CameraRig sits on the patient table so the user rides smoothly with the bed
    this.cameraRig = new THREE.Group();
    this.scene.add(this.cameraRig);
    this.cameraRig.add(this.camera);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.xr.enabled = true;
    container.appendChild(this.renderer.domElement);

    this.tableSlideProgress = 0; // 0 = out, 1 = inside bore
    this.tableSlideTarget = 0;
    this.postureTarget = 0; // 0 = sitting up looking into room, 1 = lying back looking up into bore
    this.postureCurrent = 0;
    this.isScanning = false;
    this.gyroEnabled = false;
    this._gyroQuat = new THREE.Quaternion();
    this._gyroYawOffset = null;
    this._lastAlpha = 0;
    this._forwardVec = new THREE.Vector3();

    this._buildLights();
    this._buildRoom();
    this._buildMRIScanner();
    this._buildCeilingHUD();
    this._buildSeatedHUD();
    this._bindVRControllers();
    this._bindEvents();

    this.renderer.setAnimationLoop((t) => this._animate(t));
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0xffffff, 0x8d99ae, 0.95);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfff8e7, 0.9);
    dir.position.set(3, 5, 4);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    this.scene.add(dir);

    this.boreLight = new THREE.PointLight(0x4cc9f0, 1.3, 4.5);
    this.boreLight.position.set(0, 1.35, -0.35);
    this.scene.add(this.boreLight);
  }

  _buildRoom() {
    const room = new THREE.Group();

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshStandardMaterial({ color: 0xe6ccb2, roughness: 0.8 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    room.add(floor);

    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 4.2),
      new THREE.MeshStandardMaterial({ color: 0x90dbf4, roughness: 0.95 })
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.005, 1.2);
    room.add(rug);

    this.wallMat = new THREE.MeshStandardMaterial({ color: 0xdbe7f6, roughness: 0.9 });
    const wallSpecs = [
      { pos: [0, 2.25, -3.5], rotY: 0 },
      { pos: [0, 2.25, 4.5], rotY: Math.PI },
      { pos: [-4.5, 2.25, 0], rotY: Math.PI / 2 },
      { pos: [4.5, 2.25, 0], rotY: -Math.PI / 2 }
    ];
    for (const w of wallSpecs) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.5), this.wallMat);
      mesh.position.set(...w.pos);
      mesh.rotation.y = w.rotY;
      room.add(mesh);
    }

    // Friendly window on the front-left wall (visible when sitting up facing +z)
    const windowFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 1.2, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x4a5568 })
    );
    windowFrame.position.set(-1.6, 1.75, 4.42);
    room.add(windowFrame);

    const windowGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 1.0),
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        emissive: 0x3b82f6,
        emissiveIntensity: 0.25,
        roughness: 0.2
      })
    );
    windowGlass.position.set(-1.6, 1.75, 4.36);
    windowGlass.rotation.y = Math.PI;
    room.add(windowGlass);

    // Cheerful wall stars in front of the patient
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
      star.position.set(-1.8 + i * 0.72, 2.75 + (i % 2) * 0.25, 4.38);
      room.add(star);
    }

    this.scene.add(room);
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
    // 3D display mounted on the upper inner ceiling of the MRI bore
    // Visible right above the child's eyes when lying back inside the scanner (VR & iPad)
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = 640;
    this.hudCanvas.height = 220;
    this.hudCtx = this.hudCanvas.getContext('2d');
    this.hudTex = new THREE.CanvasTexture(this.hudCanvas);

    const hudGeo = new THREE.PlaneGeometry(0.56, 0.19);
    const hudMat = new THREE.MeshBasicMaterial({
      map: this.hudTex,
      transparent: true,
      opacity: 0.95
    });
    this.ceilingHudMesh = new THREE.Mesh(hudGeo, hudMat);
    // Positioned inside the top of the bore facing down toward the patient's eyes (right-side-up when lying back)
    this.ceilingHudMesh.position.set(0, 1.71, -0.52);
    this.ceilingHudMesh.rotation.order = 'YXZ';
    this.ceilingHudMesh.rotation.y = Math.PI;
    this.ceilingHudMesh.rotation.x = Math.PI * 0.42;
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
    ctx.fillStyle = 'rgba(11, 19, 43, 0.85)';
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

    // Progress bar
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
      new THREE.PlaneGeometry(0.9, 0.25),
      new THREE.MeshBasicMaterial({ map: this.seatedTex, transparent: true, opacity: 0.94 })
    );
    // Floating gently in front of the seated child (looking toward +Z)
    this.seatedHudMesh.position.set(0, 1.48, 2.35);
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
    ctx.fillStyle = 'rgba(15, 22, 38, 0.85)';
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
        // Pressing any Quest trigger acts as the Squeeze Ball ("I Need a Break") during scan
        this.onSqueezeVR?.();
      });
      this.cameraRig.add(controller);
    }
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });

    this.renderer.xr.addEventListener('sessionstart', () => {
      this.onVRSessionChange?.(true);
    });

    this.renderer.xr.addEventListener('sessionend', () => {
      this.onVRSessionChange?.(false);
    });
  }

  setTableIn(isIn) {
    this.tableSlideTarget = isIn ? 1 : 0;
  }

  setLyingDown(isLying) {
    this.postureTarget = isLying ? 1 : 0;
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
      // Recenter so current iPad facing direction looks straight ahead (+Z)
      this._gyroYawOffset = this._lastAlpha - 180;
    }
    if (this.renderer.xr.isPresenting) {
      // Align VR rig yaw so current head facing direction looks straight ahead (+Z)
      this.camera.getWorldDirection(this._forwardVec);
      const currentYaw = Math.atan2(this._forwardVec.x, this._forwardVec.z);
      this.cameraRig.rotation.y -= currentYaw;
    }
  }

  // Returns how strongly the user is looking upward (1.0 = straight up at ceiling, 0.0 = level)
  getUpwardLookFactor() {
    this.camera.getWorldDirection(this._forwardVec);
    return this._forwardVec.y;
  }

  getCameraMotionDelta(prevQuat) {
    const angle = this.camera.quaternion.angleTo(prevQuat);
    prevQuat.copy(this.camera.quaternion);
    return angle;
  }

  _animate(time) {
    const t = time * 0.001;

    // Smooth table glide
    this.tableSlideProgress += (this.tableSlideTarget - this.tableSlideProgress) * 0.03;
    this.tableGroup.position.z = THREE.MathUtils.lerp(1.45, 0.15, this.tableSlideProgress);

    // Smooth posture transition for non-VR/non-gyro users
    this.postureCurrent += (this.postureTarget - this.postureCurrent) * 0.045;

    // Keep cameraRig anchored to the head/pillow end of the sliding bed
    const headZ = this.tableGroup.position.z - 0.68;

    if (this.renderer.xr.isPresenting) {
      // In WebXR, the user physically sits/lays back; rig aligns their head with the pillow/bore
      this.cameraRig.position.set(0, -0.35, headZ + 0.12);
    } else {
      // In 2D / iPad mode, smoothly transition from seated (y=1.42, looking +z) to lying (y=1.08, looking up into bore)
      const eyeY = THREE.MathUtils.lerp(1.42, 1.06, this.postureCurrent);
      this.cameraRig.position.set(0, 0, 0);
      this.camera.position.set(0, eyeY, headZ + THREE.MathUtils.lerp(0.2, 0.0, this.postureCurrent));

      if (!this.gyroEnabled) {
        // Pitch from level (0.05 rad) up to 1.32 rad (looking up at the starry bore ceiling)
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = Math.PI;
        this.camera.rotation.x = THREE.MathUtils.lerp(0.05, 1.32, this.postureCurrent);
        this.camera.rotation.z = 0;
      }
    }

    if (this.isScanning) {
      this.boreLight.intensity = 1.1 + (0.5 + Math.sin(t * 5) * 0.5) * 0.9;
    } else {
      this.boreLight.intensity = 1.15;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
