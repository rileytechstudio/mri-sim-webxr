import * as THREE from 'three';
import { MRIAudioEngine } from './audio.js';
import { MRIScene } from './mri-scene.js';

const audio = new MRIAudioEngine();

const state = {
  phase: 'waiting_lie_back', // waiting_lie_back | sliding_in | scanning | sliding_out | sit_up | complete
  scanDuration: 25,
  scanElapsed: 0,
  autoLieBack: true,
  inVR: false,
  vrSession: null,
  lieBackHoldMs: 0,
  wiggleCooldownMs: 0
};

const prevQuat = new THREE.Quaternion();

// DOM
const sceneContainer = document.getElementById('scene-container');
const btnEnterVR = document.getElementById('btn-enter-vr');
const btnSettings = document.getElementById('btn-settings');
const settingsDialog = document.getElementById('settings-dialog');
const btnCloseSettings = document.getElementById('btn-close-settings');

const phaseBadge = document.getElementById('phase-badge');
const phaseTitle = document.getElementById('phase-title');
const phaseDesc = document.getElementById('phase-desc');
const btnPrimaryAction = document.getElementById('btn-primary-action');
const btnSqueezeBall = document.getElementById('btn-squeeze-ball');

const scanMeter = document.getElementById('scan-meter');
const meterFill = document.getElementById('meter-fill');
const stillnessLabel = document.getElementById('stillness-label');
const scanTimer = document.getElementById('scan-timer');

const scanDurationSelect = document.getElementById('scan-duration');
const themeSelect = document.getElementById('theme-select');
const volumeSlider = document.getElementById('volume-slider');
const volumePct = document.getElementById('volume-pct');
const toggleHeadphones = document.getElementById('toggle-headphones');
const toggleAutoLieBack = document.getElementById('toggle-auto-lieback');

const mriScene = new MRIScene(sceneContainer, {
  onVRSessionChange: (inVR) => {
    state.inVR = inVR;
    btnEnterVR.textContent = inVR ? '🥽 Exit VR' : '🥽 Enter VR';
    if (inVR) {
      resetToWaiting();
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

function setPhaseUI({ badge, title, desc, showButton, buttonText, showMeter, showSqueeze }) {
  phaseBadge.textContent = badge;
  phaseTitle.textContent = title;
  phaseDesc.textContent = desc;
  btnPrimaryAction.classList.toggle('hidden', !showButton);
  if (buttonText) btnPrimaryAction.textContent = buttonText;
  scanMeter.classList.toggle('hidden', !showMeter);
  btnSqueezeBall.classList.toggle('hidden', !showSqueeze);
}

function resetToWaiting(customDesc) {
  clearTimeout(phaseTimer);
  clearInterval(scanLoop);
  audio.stopScanSounds();

  state.phase = 'waiting_lie_back';
  state.lieBackHoldMs = 0;
  mriScene.setTableIn(false);
  mriScene.setLyingDown(false);
  mriScene.setScanning(false);

  mriScene.updateCeilingHUD({
    title: 'Ready for Your Space Ride',
    sub: 'Lay back on the pillow to start',
    progress: 0,
    color: '#4cc9f0'
  });

  setPhaseUI({
    badge: 'Step 1 • Get Cozy',
    title: 'Sit on the Bed & Lay Back',
    desc:
      customDesc ||
      'Put on your headset (or hold the iPad), then lay back on the pillow to start your ride into the MRI camera.',
    showButton: true,
    buttonText: '🛏️ Lay Back & Start',
    showMeter: false,
    showSqueeze: false
  });
}

function startExperience() {
  if (state.phase !== 'waiting_lie_back') return;
  audio.ensureContext();
  enableGyroIfAvailable();

  state.phase = 'sliding_in';
  mriScene.setLyingDown(true);
  mriScene.setTableIn(true);
  audio.setMode('idle');

  mriScene.updateCeilingHUD({
    title: 'Sliding Into the Tunnel…',
    sub: 'Relax on the pillow and look at the stars',
    progress: 0,
    color: '#4cc9f0'
  });

  setPhaseUI({
    badge: 'Step 2 • Gliding In',
    title: 'Sliding Into the Spaceship Tunnel…',
    desc: 'Relax on your pillow and look up at the stars. The camera never touches you.',
    showButton: false,
    showMeter: false,
    showSqueeze: true
  });

  phaseTimer = setTimeout(() => {
    startScanning();
  }, 4200);
}

function startScanning() {
  state.phase = 'scanning';
  state.scanElapsed = 0;
  state.wiggleCooldownMs = 0;
  mriScene.setScanning(true);

  prevQuat.copy(mriScene.camera.quaternion);
  audio.setMode('knock');

  meterFill.style.width = '0%';
  meterFill.style.backgroundColor = '#06d6a0';
  stillnessLabel.textContent = 'Super Still! ✨';
  scanTimer.textContent = `${state.scanDuration}s`;

  setPhaseUI({
    badge: 'Step 3 • Taking Pictures',
    title: 'Hold Still Like a Statue!',
    desc: 'Listen to the robot music while the camera takes your picture.',
    showButton: false,
    showMeter: true,
    showSqueeze: true
  });

  const tickMs = 200;
  scanLoop = setInterval(() => {
    if (state.phase !== 'scanning') return;

    // Rotate through realistic MRI sounds during the scan
    const frac = state.scanElapsed / state.scanDuration;
    if (frac < 0.3) audio.setMode('knock');
    else if (frac < 0.68) audio.setMode('woodpecker');
    else audio.setMode('fast');

    // Check stillness via head/device rotation delta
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
    const statusText = stillNow ? 'Super Still! ✨' : 'Tiny Wiggle — Hold Still!';
    const statusColor = stillNow ? '#06d6a0' : '#ffb703';

    // Update 2D meter
    meterFill.style.width = `${Math.round(progress * 100)}%`;
    meterFill.style.backgroundColor = statusColor;
    stillnessLabel.textContent = statusText;
    scanTimer.textContent = `${remaining}s`;

    // Update 3D Bore Ceiling HUD (visible in VR & iPad)
    mriScene.updateCeilingHUD({
      title: statusText,
      sub: `Taking picture… ${remaining}s left`,
      progress,
      color: statusColor
    });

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
  mriScene.setScanning(false);
  mriScene.setTableIn(false);

  mriScene.updateCeilingHUD({
    title: 'All Done! Great Job!',
    sub: 'Sliding back out now…',
    progress: 1,
    color: '#06d6a0'
  });

  setPhaseUI({
    badge: 'Step 4 • All Done',
    title: 'Awesome! Sliding Back Out…',
    desc: 'Your picture is ready! Wait for the bed to stop, then you can sit up.',
    showButton: false,
    showMeter: false,
    showSqueeze: false
  });

  phaseTimer = setTimeout(() => {
    promptSitUp();
  }, 3800);
}

function promptSitUp() {
  state.phase = 'sit_up';
  mriScene.setLyingDown(false);

  setPhaseUI({
    badge: 'Step 5 • Sit Up',
    title: 'You Can Sit Up Now!',
    desc: 'You stayed super still and did an amazing job!',
    showButton: true,
    buttonText: '🔄 Play Again',
    showMeter: false,
    showSqueeze: false
  });
}

function triggerPauseBreak() {
  clearTimeout(phaseTimer);
  clearInterval(scanLoop);
  audio.playSqueezeAlert();
  resetToWaiting('You pressed I Need a Break — the bed slid right back out. You are always in control!');
}

// Auto-detect physical lay-back (VR headset or iPad gyro) and sit-up
setInterval(() => {
  if (!state.autoLieBack) return;
  const canSensePosture = state.inVR || mriScene.gyroEnabled;
  if (!canSensePosture) return;

  const upward = mriScene.getUpwardLookFactor();

  if (state.phase === 'waiting_lie_back') {
    if (upward > 0.52) {
      state.lieBackHoldMs += 100;
      if (state.lieBackHoldMs >= 600) {
        startExperience();
      }
    } else {
      state.lieBackHoldMs = 0;
    }
  } else if (state.phase === 'sit_up' && upward < 0.28) {
    state.phase = 'complete';
    phaseBadge.textContent = '🌟 Complete';
    phaseTitle.textContent = 'Great Job Sitting Up!';
    phaseDesc.textContent = 'Whenever you are ready, you can take off the headset or play again.';
  }
}, 100);

// iPad / Mobile Gyroscope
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

// WebXR Detection (Meta Quest)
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

// Event bindings
btnPrimaryAction.addEventListener('click', () => {
  if (state.phase === 'waiting_lie_back') {
    startExperience();
  } else {
    resetToWaiting();
  }
});

btnSqueezeBall.addEventListener('click', triggerPauseBreak);

btnSettings.addEventListener('click', () => settingsDialog.showModal());
btnCloseSettings.addEventListener('click', () => settingsDialog.close());
settingsDialog.addEventListener('click', (e) => {
  if (e.target === settingsDialog) settingsDialog.close();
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

resetToWaiting();
initWebXR();
