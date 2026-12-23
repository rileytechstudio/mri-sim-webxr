import * as THREE from 'three';
import { MRIAudioEngine } from './audio.js?v=32';
import { MRIScene } from './mri-scene.js?v=32';
import { HeadsetClient, getSavedRoomCode, getSyncMode } from './remote-sync.js';

const audio = new MRIAudioEngine();

const state = {
  started: false,
  phase: 'waiting_lie_back', // waiting_lie_back | sliding_in | scanning | sliding_out | sit_up
  scanDuration: 25,
  scanElapsed: 0,
  autoLieBack: true,
  inVR: false,
  vrSession: null,
  lieBackHoldMs: 0,
  wiggleCooldownMs: 0
};

const prevQuat = new THREE.Quaternion();

const sceneContainer = document.getElementById('scene-container');
const setupScreen = document.getElementById('setup-screen');
const btnStartSim = document.getElementById('btn-start-sim');
const btnEnterVR = document.getElementById('btn-enter-vr');
const btnResetOrientation = document.getElementById('btn-reset-orientation');

const scanDurationSelect = document.getElementById('scan-duration');
const themeSelect = document.getElementById('theme-select');
const volumeSlider = document.getElementById('volume-slider');
const volumePct = document.getElementById('volume-pct');
const toggleHeadphones = document.getElementById('toggle-headphones');
const toggleAutoLieBack = document.getElementById('toggle-auto-lieback');

const mriScene = new MRIScene(sceneContainer, {
  onVRSessionChange: (inVR) => {
    state.inVR = inVR;
    if (inVR) {
      enterSimUI();
      resetToWaiting();
    } else {
      clearTimeout(phaseTimer);
      clearInterval(scanLoop);
      audio.stopScanSounds();
      audio.stopBedMotor();
      state.started = false;
      setupScreen.classList.remove('hidden');
      btnResetOrientation.classList.add('hidden');
    }
  },
  onSqueezeVR: () => {
    if (state.phase === 'sliding_in' || state.phase === 'scanning') {
      triggerPauseBreak();
    }
  }
});

let phaseTimer = null;
let scanLoop = null;
let headsetClient = null;

function pushTelemetry(extra = {}) {
  if (!headsetClient) return;
  const labels = {
    waiting_lie_back: 'Waiting to Lay Back',
    sliding_in: 'Sliding Into Tunnel',
    scanning: 'Scanning',
    sliding_out: 'Sliding Out',
    sit_up: 'Finished — Sit Up'
  };
  headsetClient.sendTelemetry({
    sim: 'MRI Explorer v2.0',
    phase: state.phase,
    phaseLabel: labels[state.phase] || state.phase,
    progress: state.phase === 'scanning' ? state.scanElapsed / state.scanDuration : (state.phase === 'sliding_out' || state.phase === 'sit_up' ? 1 : 0),
    remaining: state.phase === 'scanning' ? Math.ceil(state.scanDuration - state.scanElapsed) : null,
    ...extra
  });
}

function initRemoteSync() {
  const code = getSavedRoomCode();
  if (!code) return;
  // When paired to an iPad CCLS controller, skip the local setup screen so the headset acts as a clean viewing device
  enterSimUI();
  resetToWaiting();
  headsetClient = new HeadsetClient(code, {
    mode: getSyncMode(),
    onStatus: (kind) => {
      if (kind === 'connected') pushTelemetry();
    },
    onCommand: async (msg) => {
      if (msg.type === 'settings') {
        if (msg.scanDuration) {
          state.scanDuration = Number(msg.scanDuration);
          scanDurationSelect.value = String(state.scanDuration);
        }
        if (msg.theme) {
          themeSelect.value = msg.theme;
          mriScene.setTheme(msg.theme);
        }
        if (typeof msg.volume === 'number') {
          volumeSlider.value = String(msg.volume);
          volumePct.textContent = `${msg.volume}%`;
          audio.setVolume(msg.volume);
        }
        if (typeof msg.headphones === 'boolean') {
          toggleHeadphones.checked = msg.headphones;
          audio.setHeadphones(msg.headphones);
        }
        if (typeof msg.autoLieBack === 'boolean') {
          state.autoLieBack = msg.autoLieBack;
          toggleAutoLieBack.checked = msg.autoLieBack;
        }
      } else if (msg.type === 'action') {
        if (msg.action === 'start') {
          if (!state.started) {
            enterSimUI();
            resetToWaiting();
          }
          startExperience();
        } else if (msg.action === 'pause') {
          triggerPauseBreak();
        } else if (msg.action === 'finish') {
          clearInterval(scanLoop);
          clearTimeout(phaseTimer);
          finishScanAndSlideOut();
        } else if (msg.action === 'resetView') {
          mriScene.resetOrientation();
        }
      } else if (msg.type === 'nudge') {
        mriScene.nudgePosition(msg.dx || 0, msg.dy || 0, msg.dz || 0);
      } else if (msg.type === 'sound') {
        audio.setMode(msg.mode || 'off');
        mriScene.setScanning(msg.mode && msg.mode !== 'off');
      } else if (msg.type === 'navigate' && msg.url) {
        if (state.vrSession) {
          try { await state.vrSession.end(); } catch (_) {}
        }
        window.location.href = msg.url;
      }
    }
  });
  headsetClient.start();
}

function enterSimUI() {
  state.started = true;
  setupScreen.classList.add('hidden');
  btnResetOrientation.classList.remove('hidden');
}

function resetToWaiting(customTitle, customSub) {
  clearTimeout(phaseTimer);
  clearInterval(scanLoop);
  audio.stopScanSounds();
  audio.stopBedMotor();

  state.phase = 'waiting_lie_back';
  state.lieBackHoldMs = 0;
  mriScene.setTableIn(false);
  mriScene.setLyingDown(false);
  mriScene.setScanning(false);

  mriScene.updateSeatedHUD(
    customTitle || 'Sit on the Bed & Lay Back',
    customSub || 'Lay back on the pillow to start',
    true
  );

  mriScene.updateCeilingHUD({
    title: 'Ready for Your Space Ride',
    sub: 'Lay back on the pillow to start',
    progress: 0,
    color: '#4cc9f0'
  });
  pushTelemetry({ stillness: 'Ready' });
}

function startExperience() {
  if (!state.started || state.phase !== 'waiting_lie_back') return;
  audio.ensureContext();

  state.phase = 'sliding_in';
  mriScene.setLyingDown(true);
  mriScene.setTableIn(true);
  audio.setMode('idle');
  audio.startBedMotor();

  mriScene.updateSeatedHUD('', '', false);
  mriScene.updateCeilingHUD({
    title: 'Sliding Into the Tunnel...',
    sub: 'Relax on the pillow and look at the stars',
    progress: 0,
    color: '#4cc9f0'
  });
  pushTelemetry({ stillness: 'Sliding in...' });

  phaseTimer = setTimeout(() => {
    audio.stopBedMotor();
    startScanning();
  }, 12200);
}

function startScanning() {
  state.phase = 'scanning';
  state.scanElapsed = 0;
  state.wiggleCooldownMs = 0;
  mriScene.setScanning(true);

  prevQuat.copy(mriScene.camera.quaternion);
  audio.setMode('knock');

  const tickMs = 200;
  scanLoop = setInterval(() => {
    if (state.phase !== 'scanning') return;

    const frac = state.scanElapsed / state.scanDuration;
    if (frac < 0.3) audio.setMode('knock');
    else if (frac < 0.68) audio.setMode('woodpecker');
    else audio.setMode('fast');

    const delta = mriScene.getCameraMotionDelta(prevQuat);
    const isWiggling = delta > 0.045;

    if (isWiggling) {
      state.wiggleCooldownMs = 900;
    } else if (state.wiggleCooldownMs > 0) {
      state.wiggleCooldownMs = Math.max(0, state.wiggleCooldownMs - tickMs);
    }

    const stillNow = state.wiggleCooldownMs === 0;
    if (stillNow) {
      state.scanElapsed = Math.min(state.scanDuration, state.scanElapsed + tickMs / 1000);
    }

    const progress = state.scanElapsed / state.scanDuration;
    const remaining = Math.ceil(state.scanDuration - state.scanElapsed);
    const statusText = stillNow ? 'Super Still!' : 'Tiny Wiggle - Hold Still!';
    const statusColor = stillNow ? '#06d6a0' : '#ffb703';

    mriScene.updateCeilingHUD({
      title: statusText,
      sub: `Taking picture... ${remaining}s left`,
      progress,
      color: statusColor
    });
    pushTelemetry({ stillness: statusText, wiggling: !stillNow });

    if (state.scanElapsed >= state.scanDuration) {
      clearInterval(scanLoop);
      finishScanAndSlideOut();
    }
  }, tickMs);
}

function finishScanAndSlideOut() {
  state.phase = 'sliding_out';
  audio.stopScanSounds();
  audio.playSuccessChime();
  audio.startBedMotor();
  mriScene.setScanning(false);
  mriScene.setTableIn(false);

  mriScene.updateCeilingHUD({
    title: 'All Done! Great Job!',
    sub: 'Sliding back out now...',
    progress: 1,
    color: '#06d6a0'
  });

  phaseTimer = setTimeout(() => {
    audio.stopBedMotor();
    promptSitUp();
  }, 12200);
}

function promptSitUp() {
  state.phase = 'sit_up';
  mriScene.setLyingDown(false);
  mriScene.updateSeatedHUD('Awesome Job! Picture Ready!', 'You can sit up now', true);
  pushTelemetry({ stillness: 'Complete!' });
}

function triggerPauseBreak() {
  clearTimeout(phaseTimer);
  clearInterval(scanLoop);
  audio.playSqueezeAlert();
  resetToWaiting('Paused - You Are the Boss', 'Lay back whenever you are ready again');
}

setInterval(() => {
  if (!state.started || !state.autoLieBack) return;
  const canSensePosture = state.inVR || mriScene.gyroEnabled;
  if (!canSensePosture) return;

  const upward = mriScene.getUpwardLookFactor();

  if (state.phase === 'waiting_lie_back') {
    // Narrower threshold (>51 deg upward for 1.1s) so looking around doesn't trigger accidentally
    if (upward > 0.78) {
      state.lieBackHoldMs += 100;
      if (state.lieBackHoldMs >= 1100) {
        startExperience();
      }
    } else {
      state.lieBackHoldMs = 0;
    }
  } else if (state.phase === 'sit_up' && upward < 0.28) {
    state.phase = 'waiting_lie_back';
  }
}, 100);

let gyroActive = false;
async function enableGyroIfAvailable() {
  if (gyroActive || typeof DeviceOrientationEvent === 'undefined') return;
  const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  if (!isTouch) return;

  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const perm = await DeviceOrientationEvent.requestPermission();
      if (perm !== 'granted') return;
    } catch {
      return;
    }
  }

  window.addEventListener('deviceorientation', (e) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    mriScene.updateGyroOrientation(e.alpha, e.beta, e.gamma);
  });
  gyroActive = true;
  mriScene.setGyroEnabled(true);
}

async function initWebXR() {
  if (!('xr' in navigator)) return;
  try {
    const supported = await navigator.xr.isSessionSupported('immersive-vr');
    if (!supported) return;
    btnEnterVR.classList.remove('hidden');
    btnEnterVR.addEventListener('click', async () => {
      if (state.vrSession) {
        await state.vrSession.end();
        state.vrSession = null;
        return;
      }
      try {
        audio.ensureContext();
        state.vrSession = await navigator.xr.requestSession('immersive-vr', {
          optionalFeatures: ['local-floor', 'bounded-floor']
        });
        state.vrSession.addEventListener('end', () => {
          state.vrSession = null;
        });
        await mriScene.renderer.xr.setSession(state.vrSession);
      } catch (err) {
        console.warn('VR session failed:', err);
      }
    });
  } catch {}
}

btnStartSim.addEventListener('click', async () => {
  await enableGyroIfAvailable();
  enterSimUI();
  resetToWaiting();
});

btnResetOrientation.addEventListener('click', () => {
  mriScene.resetOrientation();
});

sceneContainer.addEventListener('click', () => {
  if (!state.started || state.inVR || mriScene.gyroEnabled) return;
  if (state.phase === 'waiting_lie_back') {
    startExperience();
  } else if (state.phase === 'sit_up') {
    resetToWaiting();
    startExperience();
  }
});

scanDurationSelect.addEventListener('change', (e) => {
  state.scanDuration = Number(e.target.value);
});

themeSelect.addEventListener('change', (e) => {
  mriScene.setTheme(e.target.value);
});

volumeSlider.addEventListener('input', (e) => {
  const val = Number(e.target.value);
  volumePct.textContent = `${val}%`;
  audio.setVolume(val);
});

toggleHeadphones.addEventListener('change', (e) => {
  audio.setHeadphones(e.target.checked);
});

toggleAutoLieBack.addEventListener('change', (e) => {
  state.autoLieBack = e.target.checked;
});

initWebXR();
initRemoteSync();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.update().catch(() => {});
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!state.inVR) window.location.reload();
  });
}
