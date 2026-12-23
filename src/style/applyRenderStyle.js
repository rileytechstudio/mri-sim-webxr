// AUTO-GENERATED FROM style-contract.json (stylized-sunlit-adventure)
// Import and call applyRenderStyle(renderer, scene) and styleMeshMaterial(mesh, diffuseTex)
// instead of hand-coding flat AmbientLight / uncalibrated materials.
import * as THREE from 'three';

export const RENDER_STYLE_CONFIG = {
  "preset": "stylized-matte",
  "toneMapping": "ACESFilmicToneMapping",
  "toneMappingExposure": 1.1,
  "backgroundColor": "#98d2eb",
  "skyColor": "#9ed8f2",
  "groundColor": "#5c4a32",
  "hemiIntensity": 0.78,
  "sunColor": "#ffe6b3",
  "sunIntensity": 1.45,
  "sunPosition": [
    28,
    36,
    20
  ],
  "rimColor": "#72c2e8",
  "rimIntensity": 0.35,
  "fogColor": "#cbe8ee",
  "fogDensity": 0.007,
  "materialMode": "matte-lowpoly",
  "roughness": 0.88,
  "metalness": 0.06,
  "flatShading": false,
  "pixelRatioMax": 2
};

const TONE_MAP_LOOKUP = {
  ACESFilmicToneMapping: THREE.ACESFilmicToneMapping,
  ReinhardToneMapping: THREE.ReinhardToneMapping,
  CineonToneMapping: THREE.CineonToneMapping,
  LinearToneMapping: THREE.LinearToneMapping,
  NoToneMapping: THREE.NoToneMapping,
};

export function applyRenderStyle(renderer, scene) {
  const cfg = RENDER_STYLE_CONFIG;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE_MAP_LOOKUP[cfg.toneMapping] ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = cfg.toneMappingExposure ?? 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (cfg.pixelRatioMax) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioMax));
  }

  const bgHex = cfg.backgroundColor || cfg.fogColor || cfg.skyColor || '#8ecae6';
  scene.background = new THREE.Color(bgHex);
  if (cfg.fogDensity && cfg.fogDensity > 0) {
    scene.fog = new THREE.FogExp2(cfg.fogColor || bgHex, cfg.fogDensity);
  }

  const rig = new THREE.Group();
  rig.name = '__STYLE_LIGHT_RIG__';

  const hemi = new THREE.HemisphereLight(
    cfg.skyColor || '#8ecae6',
    cfg.groundColor || '#3d5a45',
    cfg.hemiIntensity ?? 0.7
  );
  rig.add(hemi);

  const sun = new THREE.DirectionalLight(
    cfg.sunColor || '#fff1d0',
    cfg.sunIntensity ?? 1.3
  );
  const sp = cfg.sunPosition || [24, 38, 18];
  sun.position.set(sp[0], sp[1], sp[2]);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  const d = cfg.shadowExtent ?? 45;
  sun.shadow.camera.left = -d;
  sun.shadow.camera.right = d;
  sun.shadow.camera.top = d;
  sun.shadow.camera.bottom = -d;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 160;
  rig.add(sun);

  if (cfg.rimColor && cfg.rimIntensity) {
    const rim = new THREE.DirectionalLight(cfg.rimColor, cfg.rimIntensity);
    rim.position.set(-sp[0] * 0.8, sp[1] * 0.5, -sp[2] * 0.8);
    rig.add(rim);
  }

  scene.add(rig);
  return { rig, hemi, sun, config: cfg };
}

export function createStyledMaterial(diffuseTex = null, colorOverride = null) {
  const cfg = RENDER_STYLE_CONFIG;
  if (diffuseTex) {
    diffuseTex.colorSpace = THREE.SRGBColorSpace;
  }
  const mode = cfg.materialMode || 'matte-lowpoly';
  if (mode === 'cel-toon') {
    return new THREE.MeshToonMaterial({
      map: diffuseTex || null,
      color: colorOverride ?? 0xffffff,
    });
  }
  if (mode === 'flat-vector') {
    return new THREE.MeshLambertMaterial({
      map: diffuseTex || null,
      color: colorOverride ?? 0xffffff,
      flatShading: true,
    });
  }
  return new THREE.MeshStandardMaterial({
    map: diffuseTex || null,
    color: colorOverride ?? 0xffffff,
    roughness: cfg.roughness ?? 0.88,
    metalness: cfg.metalness ?? 0.06,
    flatShading: Boolean(cfg.flatShading),
  });
}

export function applyStyleToObject(root, diffuseTex = null) {
  const cfg = RENDER_STYLE_CONFIG;
  const mat = createStyledMaterial(diffuseTex);
  root.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    child.material = mat;
    if (cfg.wireframeEdges && child.geometry) {
      const edges = new THREE.EdgesGeometry(child.geometry, cfg.edgeThresholdAngle ?? 24);
      const line = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: cfg.edgeColor || '#000000' })
      );
      line.userData.isStyleOverlay = true;
      child.add(line);
    }
  });
  return root;
}
