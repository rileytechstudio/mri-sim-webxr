// In-session runner for launching MRI Explorer inside an already-active WebXR session
// (prevents Meta Quest from exiting VR on page navigation).

import * as THREE from 'three';
import { MRIAudioEngine } from './audio.js?v=32';
import { MRIScene } from './mri-scene.js?v=32';

export function mountMRISimInSession({ container, renderer, assetBaseUrl, headsetClient }) {
  const audio = new MRIAudioEngine();
  audio.ensureContext();

  const state = {
    phase: 'waiting_lie_back',
    scanDuration: 25,
    scanElapsed: 0,
    autoLieBack: true,
    lieBackHoldMs: 0,
    wiggleCooldownMs: 0
  };

  const prevQuat = new THREE.Quaternion();
  let phaseTimer = null;
  let scanLoop = null;
  let postureTimer = null;

  const mriScene = new MRIScene(container, {
    renderer,
    assetBaseUrl,
    startFaded: true,
    onSqueezeVR: () => {
      if (state.phase === 'sliding_in' || state.phase === 'scanning') {
        triggerPauseBreak();
      }
    }
  });

  function pushTelemetry(extra = {}) {
    if (!headsetClient) return;
    const labels = {
      waiting_lie_back: 'Waiting to Lay Back',
      sliding_in: 'Sliding Into Tunnel',
      scanning: 'Scanning',
      sliding_out: 'Sliding Out',
      sit_up: 'Finished - Sit Up'
    };
    headsetClient.sendTelemetry({
      sim: 'MRI Explorer v2.3 (In-VR)',
      phase: state.phase,
      phaseLabel: labels[state.phase] || state.phase,
      progress:
        state.phase === 'scanning'
          ? state.scanElapsed / state.scanDuration
          : state.phase === 'sliding_out' || state.phase === 'sit_up'
          ? 1
          : 0,
      remaining: state.phase === 'scanning' ? Math.ceil(state.scanDuration - state.scanElapsed) : null,
      ...extra
    });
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
    if (state.phase !== 'waiting_lie_back') return;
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
      if (isWiggling) state.wiggleCooldownMs = 900;
      else if (state.wiggleCooldownMs > 0) state.wiggleCooldownMs = Math.max(0, state.wiggleCooldownMs - tickMs);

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
      state.phase = 'sit_up';
      mriScene.setLyingDown(false);
      mriScene.updateSeatedHUD('Awesome Job! Picture Ready!', 'You can sit up now', true);
      pushTelemetry({ stillness: 'Complete!' });
    }, 12200);
  }

  function triggerPauseBreak() {
    clearTimeout(phaseTimer);
    clearInterval(scanLoop);
    audio.playSqueezeAlert();
    resetToWaiting('Paused - You Are the Boss', 'Lay back whenever you are ready again');
  }

  postureTimer = setInterval(() => {
    if (!state.autoLieBack) return;
    const upward = mriScene.getUpwardLookFactor();
    if (state.phase === 'waiting_lie_back') {
      // Narrower threshold (>51 deg upward for 1.1s) so looking around doesn't trigger accidentally
      if (upward > 0.78) {
        state.lieBackHoldMs += 100;
        if (state.lieBackHoldMs >= 1100) startExperience();
      } else {
        state.lieBackHoldMs = 0;
      }
    } else if (state.phase === 'sit_up' && upward < 0.28) {
      state.phase = 'waiting_lie_back';
    }
  }, 100);

  resetToWaiting();

  return {
    handleCommand(msg) {
      if (msg.type === 'settings') {
        if (msg.scanDuration) state.scanDuration = Number(msg.scanDuration);
        if (msg.theme) mriScene.setTheme(msg.theme);
        if (typeof msg.volume === 'number') audio.setVolume(msg.volume);
        if (typeof msg.headphones === 'boolean') audio.setHeadphones(msg.headphones);
        if (typeof msg.autoLieBack === 'boolean') state.autoLieBack = msg.autoLieBack;
      } else if (msg.type === 'action') {
        if (msg.action === 'start') startExperience();
        else if (msg.action === 'pause') triggerPauseBreak();
        else if (msg.action === 'finish') {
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
        mriScene.setScanning(Boolean(msg.mode && msg.mode !== 'off'));
      }
    },
    fadeOut() {
      return mriScene.fadeTo(1);
    },
    dispose() {
      clearTimeout(phaseTimer);
      clearInterval(scanLoop);
      clearInterval(postureTimer);
      audio.stopScanSounds();
      audio.stopBedMotor();
      mriScene.dispose();
    }
  };
}
