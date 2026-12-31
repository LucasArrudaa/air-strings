import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import {
  lengthToNote,
  lengthToContinuousFreq,
  GUITAR_STANDARD_TUNING,
  GUITAR_CHORDS,
} from './audio/scale.js';
import { GuitarAudioEngine, SAMPLED_TIMBRES } from './audio/guitarSampler.js';
import {
  HandTracker,
  FINGERTIP_INDICES,
  ACTIVE_POINT_INDICES,
  HAND_CONNECTIONS,
  getFingerGroup,
} from './vision/handTracker.js';
import { PersonSegmenter } from './vision/personSegmenter.js';
import HeroStartScreen from './components/HeroStartScreen.jsx';
import HudTop from './components/HudTop.jsx';
import HudBottom from './components/HudBottom.jsx';
import SettingsPanel from './components/SettingsPanel.jsx';

const MIN_STRING_LENGTH = 85;
const MIN_HOLD_MS = 230;
const GRAB_ENDPOINT_RADIUS = 38;
const PLUCK_COOLDOWN_MS = 95;
const STRING_MIN_RETRIGGER_MS = 65;
const FINGER_COLORS = ['#fbbf24', '#38bdf8', '#34d399', '#f472b6', '#c084fc', '#22d3ee'];
const CHORD_KEYS = ['open', 'Em', 'G', 'C', 'D', 'Am', 'E5'];

const HERO_MODE_TIMBRE = {
  guitar: 'electric_clean',
  acoustic: 'acoustic_steel',
  harp: 'harp',
};

function cross2D(ax, ay, bx, by) {
  return ax * by - ay * bx;
}

function intersectSegments(p1, p2, a, b) {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const denom = cross2D(rx, ry, sx, sy);
  if (Math.abs(denom) < 1e-6) return null;

  const qpx = a.x - p1.x;
  const qpy = a.y - p1.y;
  const t = cross2D(qpx, qpy, sx, sy) / denom;
  const u = cross2D(qpx, qpy, rx, ry) / denom;

  if (t >= 0 && t <= 1 && u >= 0.02 && u <= 0.98) {
    return {
      u,
      x: a.x + u * sx,
      y: a.y + u * sy,
      side: denom > 0 ? 1 : -1,
    };
  }
  return null;
}

function pointToSegmentSigned(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1) return null;
  const u = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  if (u < 0.05 || u > 0.95) return null;
  const len = Math.sqrt(lenSq);
  const nx = -dy / len;
  const ny = dx / len;
  const signedDist = (p.x - a.x) * nx + (p.y - a.y) * ny;
  return { u, signedDist, absDist: Math.abs(signedDist) };
}

function getVideoCoverRect(videoEl, canvasW, canvasH) {
  const vw = videoEl.videoWidth || canvasW;
  const vh = videoEl.videoHeight || canvasH;
  const scale = Math.max(canvasW / vw, canvasH / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (canvasW - dw) * 0.5;
  const dy = (canvasH - dh) * 0.5;
  return { dx, dy, dw, dh };
}

export default function App() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  // Motores singleton persistidos entre renders
  const synthRef = useRef(null);
  const trackerRef = useRef(null);
  const segmenterRef = useRef(null);
  if (!synthRef.current) synthRef.current = new GuitarAudioEngine();
  if (!trackerRef.current) trackerRef.current = new HandTracker();
  if (!segmenterRef.current) segmenterRef.current = new PersonSegmenter();

  // Estado reativo da UI
  const [started, setStarted] = useState(false);
  const [heroMode, setHeroMode] = useState('guitar');
  const [statusText, setStatusText] = useState('Pronto para iniciar');
  const [statusMode, setStatusMode] = useState('idle');
  const [inferenceMs, setInferenceMs] = useState('-- ms');
  const [stringCount, setStringCount] = useState(0);
  const [lastNote, setLastNote] = useState('--');
  const [hasGuitar, setHasGuitar] = useState(false);
  const [currentChordId, setCurrentChordId] = useState('open');
  const [audioBlocked, setAudioBlocked] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState('user');
  const [cameras, setCameras] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [cameraQuality, setCameraQuality] = useState('1080p');
  const [cameraResLabel, setCameraResLabel] = useState('');
  const [enhanceVideo, setEnhanceVideo] = useState(true);
  const [blackBgMode, setBlackBgMode] = useState(false);
  const [videoOpacity, setVideoOpacity] = useState(100);
  const [mouseMode, setMouseMode] = useState(false);
  const [playLockMode, setPlayLockMode] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [timbreId, setTimbreId] = useState('electric_clean');
  const [ampDrive, setAmpDrive] = useState(8);
  const [ampTone, setAmpTone] = useState(72);
  const [reverbMix, setReverbMix] = useState(32);
  const [scaleId, setScaleId] = useState('hirajoshi');
  const [slideMode, setSlideMode] = useState('continuous');

  // Estado mutável de alta frequência (60fps loop sem causar re-renders)
  const runtimeRef = useRef({
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    currentStream: null,
    cameraActive: false,
    facingMode: 'user',
    cameraQuality: '1080p',
    enhanceVideo: true,
    blackBgMode: false,
    videoOpacity: 1,
    mouseMode: false,
    playLockMode: false,
    scaleId: 'hirajoshi',
    slideMode: 'continuous',
    started: false,
    nextStringId: 1,
    strings: [],
    particles: [],
    shockwaves: [],
    heldString: null,
    mouseDraft: null,
    lastMousePos: null,
    latestHands: [],
    smoothInferenceMs: 0,
    prevFingertips: new Map(),
    fingertipTrails: new Map(),
    pluckCooldowns: new Map(),
    lastMsUiUpdate: 0,
  });

  // Mantém runtimeRef sincronizado com estados da UI
  useEffect(() => {
    const rt = runtimeRef.current;
    rt.started = started;
    rt.cameraActive = cameraActive;
    rt.facingMode = facingMode;
    rt.cameraQuality = cameraQuality;
    rt.enhanceVideo = enhanceVideo;
    rt.blackBgMode = blackBgMode;
    rt.videoOpacity = videoOpacity / 100;
    rt.mouseMode = mouseMode;
    rt.playLockMode = playLockMode;
    rt.scaleId = scaleId;
    rt.slideMode = slideMode;
    if (playLockMode) rt.heldString = null;
  }, [
    started,
    cameraActive,
    facingMode,
    cameraQuality,
    enhanceVideo,
    blackBgMode,
    videoOpacity,
    mouseMode,
    playLockMode,
    scaleId,
    slideMode,
  ]);

  const setStatus = useCallback((text, mode = 'idle') => {
    setStatusText(text);
    setStatusMode(mode);
  }, []);

  const syncStringsMeta = useCallback(() => {
    const list = runtimeRef.current.strings;
    setStringCount(list.length);
    setHasGuitar(list.some((s) => s.isGuitar));
  }, []);

  const createStringObj = useCallback((a, b, customNote = null, opts = {}) => {
    const rt = runtimeRef.current;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const note = customNote || lengthToNote(len, rt.width, rt.scaleId);
    return {
      id: rt.nextStringId++,
      a: { x: a.x, y: a.y },
      b: { x: b.x, y: b.y },
      length: len,
      note,
      liveFreq: note.freq,
      amp: 0,
      phase: 0,
      pluckPos: 0.5,
      direction: 1,
      glow: 0.85,
      bendU: 0.5,
      bendOffset: 0,
      thicknessScale: opts.thicknessScale || 1,
      timbreOverride: opts.timbreOverride || null,
      isGuitar: Boolean(opts.isGuitar),
      stringNumber: opts.stringNumber || null,
      createdAt: performance.now(),
      holdStartedAt: performance.now(),
      lastPluckedAt: 0,
      activeVoices: [],
    };
  }, []);

  const triggerPluck = useCallback((str, pluckPos, velocity, direction = 1, useLiveFreq = false) => {
    const rt = runtimeRef.current;
    const synth = synthRef.current;
    const now = performance.now();
    const vel = Math.max(0.12, Math.min(1, velocity));

    const midX = (str.a.x + str.b.x) * 0.5;
    const pan = (midX / Math.max(1, rt.width)) * 2 - 1;
    const freqToPlay = useLiveFreq && str.liveFreq ? str.liveFreq : str.note.freq;

    const voice = synth.pluck(freqToPlay, {
      velocity: vel,
      pluckPos: Math.max(0.08, Math.min(0.92, pluckPos)),
      pan,
      timbreId: str.timbreOverride || synth.timbreId,
      midi: useLiveFreq ? null : str.note.midi,
      stringNumber: str.stringNumber,
    });

    if (voice) {
      str.activeVoices = (str.activeVoices || []).filter((v) => v.isActive());
      str.activeVoices.push(voice);
      while (str.activeVoices.length > 2) {
        const oldest = str.activeVoices.shift();
        oldest?.stop?.();
      }
    }

    str.bendOffset = 0;
    str.amp = Math.min(36, 8 + vel * 28);
    str.phase = 0;
    str.pluckPos = pluckPos;
    str.direction = direction;
    str.glow = 1;
    str.lastPluckedAt = now;

    setLastNote(`${str.note.name} (${Math.round(freqToPlay)} Hz)`);

    const hitX = str.a.x + (str.b.x - str.a.x) * pluckPos;
    const hitY = str.a.y + (str.b.y - str.a.y) * pluckPos;

    rt.shockwaves.push({
      x: hitX,
      y: hitY,
      radius: 8,
      maxRadius: 42 + vel * 68,
      life: 1,
      hue: str.note.hue,
      lineWidth: 2 + vel * 3,
    });

    const count = Math.floor(7 + vel * 15);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (0.9 + Math.random() * 3.0) * (0.5 + vel);
      rt.particles.push({
        x: hitX,
        y: hitY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: 0.02 + Math.random() * 0.024,
        radius: 2 + Math.random() * 2.8,
        hue: str.note.hue,
      });
    }
  }, []);

  const addAirString = useCallback(
    (a, b, silent = false, customNote = null, opts = {}) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < MIN_STRING_LENGTH) return null;
      const str = createStringObj(a, b, customNote, opts);
      runtimeRef.current.strings.push(str);
      syncStringsMeta();
      if (!silent) triggerPluck(str, 0.5, 0.36, 1);
      return str;
    },
    [createStringObj, syncStringsMeta, triggerPluck]
  );

  const syncAmpFromSynth = useCallback(() => {
    const synth = synthRef.current;
    setAmpDrive(Math.round(synth.drive * 100));
    setAmpTone(Math.round(synth.tone * 100));
  }, []);

  const createHarpPreset = useCallback(() => {
    const rt = runtimeRef.current;
    synthRef.current.unlock();
    rt.strings.length = 0;
    const count = 6;
    const startY = rt.height * 0.22;
    const endY = rt.height * 0.74;
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const y = startY + t * (endY - startY);
      const span = rt.width * (0.6 - t * 0.36);
      const cx = rt.width * 0.5;
      addAirString({ x: cx - span / 2, y }, { x: cx + span / 2, y }, true);
    }
    syncStringsMeta();
  }, [addAirString, syncStringsMeta]);

  const createGuitarPreset = useCallback(
    async (chordId = 'open', forcedTimbre = null) => {
      const rt = runtimeRef.current;
      const synth = synthRef.current;
      await synth.unlock();

      const targetTimbre =
        forcedTimbre ||
        (SAMPLED_TIMBRES[synth.timbreId] ? synth.timbreId : 'electric_clean');
      synth.setTimbre(targetTimbre);
      setTimbreId(targetTimbre);
      syncAmpFromSynth();

      const chord = GUITAR_CHORDS[chordId] || GUITAR_CHORDS.open;
      setCurrentChordId(chord.id);
      rt.strings.length = 0;

      const count = chord.strings.length;
      const span = Math.min(rt.width * 0.76, 860);
      const cx = rt.width * 0.5;
      const startY = rt.height * 0.24;
      const endY = rt.height * 0.7;
      const tilt = Math.min(28, rt.height * 0.035);

      const created = [];
      for (let i = 0; i < count; i++) {
        const g = chord.strings[i];
        const t = i / (count - 1);
        const y = startY + t * (endY - startY);
        const str = addAirString(
          { x: cx - span / 2, y: y - tilt },
          { x: cx + span / 2, y: y + tilt },
          true,
          {
            index: g.index,
            name: g.name,
            midi: g.midi,
            freq: g.freq,
            hue: g.hue,
            pitchT: t,
          },
          {
            thicknessScale: g.thickness,
            timbreOverride: null,
            isGuitar: true,
            stringNumber: g.stringNumber,
          }
        );
        if (str) created.push(str);
      }

      syncStringsMeta();
      setPlayLockMode(true);

      const midis = chord.strings.map((s) => s.midi);
      await synth.preloadInstrument(targetTimbre, midis);
      setStatus(`Guitarra 6 cordas ativa (🔒 Só Tocar · ${chord.label})`, 'live');

      created.forEach((str, idx) => {
        setTimeout(() => {
          if (runtimeRef.current.strings.includes(str)) {
            triggerPluck(str, 0.52, 0.45, 1);
          }
        }, idx * 75);
      });
    },
    [addAirString, setStatus, syncAmpFromSynth, syncStringsMeta, triggerPluck]
  );

  const applyGuitarChord = useCallback(
    async (chordId, strumPreview = true) => {
      const synth = synthRef.current;
      const chord = GUITAR_CHORDS[chordId] || GUITAR_CHORDS.open;
      setCurrentChordId(chord.id);

      const guitarStrings = runtimeRef.current.strings.filter((s) => s.isGuitar);
      if (guitarStrings.length !== 6) return;

      const midis = chord.strings.map((s) => s.midi);
      await synth.preloadInstrument(synth.timbreId, midis);

      guitarStrings.forEach((str, idx) => {
        const g = chord.strings[idx];
        str.note = {
          index: g.index,
          name: g.name,
          midi: g.midi,
          freq: g.freq,
          hue: g.hue,
          pitchT: idx / 5,
        };
        str.liveFreq = g.freq;
        str.glow = 0.9;
      });

      const label =
        chord.id === 'open' ? 'Soltas (E2 A2 D3 G3 B3 E4)' : `Acorde ${chord.label}`;
      setStatus(`Guitarra 6 cordas · ${label}`, 'live');

      if (strumPreview) {
        guitarStrings.forEach((str, idx) => {
          setTimeout(() => {
            if (runtimeRef.current.strings.includes(str)) {
              triggerPluck(str, 0.48, 0.44, 1);
            }
          }, idx * 55);
        });
      }
    },
    [setStatus, triggerPluck]
  );

  const stopCurrentCamera = useCallback(() => {
    const rt = runtimeRef.current;
    if (rt.currentStream) {
      for (const track of rt.currentStream.getTracks()) track.stop();
      rt.currentStream = null;
    }
  }, []);

  const refreshCameraList = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setCameras(devices.filter((d) => d.kind === 'videoinput'));
    } catch {
      // Ignora restrições do navegador
    }
  }, []);

  const applyInitialInstrument = useCallback(
    async (mode) => {
      const targetTimbre = HERO_MODE_TIMBRE[mode] || 'electric_clean';
      synthRef.current.setTimbre(targetTimbre);
      setTimbreId(targetTimbre);
      syncAmpFromSynth();

      if (mode === 'harp') {
        setPlayLockMode(false);
        const rt = runtimeRef.current;
        rt.strings.length = 0;
        rt.heldString = null;
        rt.mouseDraft = null;
        syncStringsMeta();
        setStatus('Harpa Livre: crie suas cordas do zero', 'live');
      } else {
        await createGuitarPreset('open', targetTimbre);
      }
    },
    [createGuitarPreset, setStatus, syncAmpFromSynth, syncStringsMeta]
  );

  const startCamera = useCallback(
    async (
      requestedFacing = runtimeRef.current.facingMode,
      deviceId = selectedDeviceId,
      qualityOverride = runtimeRef.current.cameraQuality,
      initialMode = null
    ) => {
      const synth = synthRef.current;
      const tracker = trackerRef.current;
      synth.unlock();
      setStarted(true);
      setStatus('Solicitando acesso à câmera em alta definição...', 'loading');

      try {
        stopCurrentCamera();
        setFacingMode(requestedFacing);

        const is1080 = qualityOverride === '1080p';
        const baseTarget = deviceId
          ? { deviceId: { exact: deviceId } }
          : { facingMode: { ideal: requestedFacing } };

        const attempts = [
          {
            ...baseTarget,
            width: is1080 ? { ideal: 1920, min: 1280 } : { ideal: 1280, min: 640 },
            height: is1080 ? { ideal: 1080, min: 720 } : { ideal: 720, min: 480 },
            frameRate: { ideal: 30, max: 60 },
            resizeMode: 'none',
          },
          {
            ...baseTarget,
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          baseTarget,
        ];

        let stream = null;
        let lastErr = null;
        for (const videoConstraints of attempts) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: videoConstraints,
              audio: false,
            });
            break;
          } catch (err) {
            lastErr = err;
            if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
              throw err;
            }
          }
        }
        if (!stream) throw lastErr;

        runtimeRef.current.currentStream = stream;
        const videoEl = videoRef.current;
        videoEl.srcObject = stream;
        await videoEl.play();

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          try {
            const caps = videoTrack.getCapabilities();
            const advanced = {};
            if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
              advanced.focusMode = 'continuous';
            }
            if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
              advanced.exposureMode = 'continuous';
            }
            if (
              Array.isArray(caps.whiteBalanceMode) &&
              caps.whiteBalanceMode.includes('continuous')
            ) {
              advanced.whiteBalanceMode = 'continuous';
            }
            if (Object.keys(advanced).length > 0) {
              await videoTrack.applyConstraints({ advanced: [advanced] });
            }
          } catch {
            // Ignora constraints avançadas não suportadas
          }
        }

        const settings = videoTrack?.getSettings?.() || {};
        if (settings.deviceId) setSelectedDeviceId(settings.deviceId);
        await refreshCameraList();

        const actualW = settings.width || videoEl.videoWidth;
        const actualH = settings.height || videoEl.videoHeight;
        const actualFps = settings.frameRate ? Math.round(settings.frameRate) : null;
        if (actualW && actualH) {
          setCameraResLabel(
            actualFps ? `${actualW}×${actualH} · ${actualFps}fps` : `${actualW}×${actualH}`
          );
        }

        tracker.resetSmoothing();
        const okAudio = await synth.unlock();
        setAudioBlocked(!okAudio);

        await tracker.init((msg) => setStatus(msg, 'loading'));
        setCameraActive(true);

        if (initialMode) {
          await applyInitialInstrument(initialMode);
        }

        const resTag = actualW && actualH ? ` · ${actualW}×${actualH}` : '';
        setStatus(`Rastreio 3D ativo${resTag}`, 'live');
        synth.preloadInstrument(synth.timbreId);
      } catch (err) {
        console.error(err);
        setStatus(`Câmera indisponível (${err.name}). Usando modo Mouse.`, 'idle');
        setMouseMode(true);
        if (initialMode) {
          await applyInitialInstrument(initialMode);
        }
        setAudioBlocked(!synth.isRunning);
      }
    },
    [applyInitialInstrument, refreshCameraList, selectedDeviceId, setStatus, stopCurrentCamera]
  );

  // Desbloqueio de áudio mobile + callbacks de status do synth
  useEffect(() => {
    const synth = synthRef.current;
    synth.onStateChange = () => {
      setAudioBlocked(runtimeRef.current.started && !synth.isRunning);
    };
    synth.onSampleStatus = (msg) => {
      if (runtimeRef.current.cameraActive || runtimeRef.current.mouseMode) {
        setStatus(msg, 'live');
      }
    };

    const unlockOnGesture = () => {
      if (!runtimeRef.current.started) return;
      if (!synth.isRunning) {
        synth.unlock().then((ok) => setAudioBlocked(!ok));
      }
    };

    window.addEventListener('touchstart', unlockOnGesture, { passive: true });
    window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
    window.addEventListener('click', unlockOnGesture, { passive: true });
    return () => {
      window.removeEventListener('touchstart', unlockOnGesture);
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('click', unlockOnGesture);
      stopCurrentCamera();
    };
  }, [setStatus, stopCurrentCamera]);

  // Atalhos de teclado
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
      if (e.key === 'c' || e.key === 'C') {
        runtimeRef.current.strings.length = 0;
        syncStringsMeta();
      } else if (e.key === 'z' || e.key === 'Z') {
        runtimeRef.current.strings.pop();
        syncStringsMeta();
      } else if (e.key === 'l' || e.key === 'L') {
        setPlayLockMode((v) => !v);
      } else if (e.key === 'Escape') {
        setSettingsOpen(false);
      } else if (e.key >= '1' && e.key <= '7') {
        const chordId = CHORD_KEYS[Number(e.key) - 1];
        if (chordId && runtimeRef.current.strings.some((s) => s.isGuitar)) {
          applyGuitarChord(chordId, true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [applyGuitarChord, syncStringsMeta]);

  // Loop principal 60fps (Canvas 2D + MediaPipe Hands + Mouse/Touch)
  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const ctx = canvas.getContext('2d');
    const rt = runtimeRef.current;
    const tracker = trackerRef.current;
    const segmenter = segmenterRef.current;

    function resize() {
      rt.width = window.innerWidth;
      rt.height = window.innerHeight;
      rt.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(rt.width * rt.dpr);
      canvas.height = Math.floor(rt.height * rt.dpr);
      canvas.style.width = `${rt.width}px`;
      canvas.style.height = `${rt.height}px`;
      ctx.setTransform(rt.dpr, 0, 0, rt.dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize);

    function checkFingerCrossing(
      pointKey,
      curr,
      now,
      cooldownGroupKey = pointKey,
      saveTrail = true,
      extraTarget = null
    ) {
      const prev = rt.prevFingertips.get(pointKey);
      rt.prevFingertips.set(pointKey, { x: curr.x, y: curr.y, time: now });

      if (saveTrail) {
        let trail = rt.fingertipTrails.get(pointKey);
        if (!trail) {
          trail = [];
          rt.fingertipTrails.set(pointKey, trail);
        }
        trail.push({ x: curr.x, y: curr.y });
        if (trail.length > 8) trail.shift();
      }

      if (!prev) return;
      const dt = Math.max(4, now - prev.time);
      const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      if (dist < 1.4 || dt > 320) return;

      const speedNorm = (dist / Math.max(1, rt.width)) / (dt / 1000);
      const velocity = Math.max(0.12, Math.min(1, (speedNorm - 0.08) / 2.0));

      const targets = extraTarget ? [...rt.strings, extraTarget] : rt.strings;
      for (const str of targets) {
        if (str !== extraTarget && now - str.createdAt < 220) continue;
        if (now - (str.lastPluckedAt || 0) < STRING_MIN_RETRIGGER_MS) continue;
        const cdKey = `${str.id}_${cooldownGroupKey}`;
        const lastHit = rt.pluckCooldowns.get(cdKey) || 0;
        if (now - lastHit < PLUCK_COOLDOWN_MS) continue;

        const hit = intersectSegments(prev, curr, str.a, str.b);
        if (hit) {
          rt.pluckCooldowns.set(cdKey, now);
          const isHeld = str === extraTarget;
          triggerPluck(str, hit.u, velocity, hit.side, isHeld && rt.slideMode === 'continuous');
        }
      }
    }

    function updateElasticBend(points, extraTarget = null) {
      const targets = extraTarget ? [...rt.strings, extraTarget] : rt.strings;
      const maxPullDist = 26;
      for (const str of targets) {
        let best = null;
        for (const pt of points) {
          const res = pointToSegmentSigned(pt, str.a, str.b);
          if (res && res.absDist < maxPullDist && (!best || res.absDist < best.absDist)) {
            best = res;
          }
        }
        if (best && str.amp < 5) {
          const strength = 1 - best.absDist / maxPullDist;
          const targetOffset = best.signedDist * 0.45 * strength;
          str.bendU = best.u;
          str.bendOffset += (targetOffset - str.bendOffset) * 0.45;
        } else {
          str.bendOffset *= 0.72;
          if (Math.abs(str.bendOffset) < 0.1) str.bendOffset = 0;
        }
      }
    }

    function tryGrabExistingString(pinchPt, handId) {
      let bestIdx = -1;
      let bestDist = GRAB_ENDPOINT_RADIUS;
      let grabbedEnd = 'b';
      for (let i = rt.strings.length - 1; i >= 0; i--) {
        const s = rt.strings[i];
        const dA = Math.hypot(pinchPt.x - s.a.x, pinchPt.y - s.a.y);
        const dB = Math.hypot(pinchPt.x - s.b.x, pinchPt.y - s.b.y);
        if (dA < bestDist) {
          bestDist = dA;
          bestIdx = i;
          grabbedEnd = 'a';
        }
        if (dB < bestDist) {
          bestDist = dB;
          bestIdx = i;
          grabbedEnd = 'b';
        }
      }
      if (bestIdx === -1) return null;

      const [existing] = rt.strings.splice(bestIdx, 1);
      syncStringsMeta();
      if (grabbedEnd === 'a') {
        const oldA = existing.a;
        existing.a = existing.b;
        existing.b = oldA;
      }
      existing.anchorHandId = null;
      existing.dragHandId = handId;
      return existing;
    }

    function createHeldString(a, b, anchorHandId, dragHandId) {
      const str = createStringObj(a, b);
      str.glow = 0.9;
      str.anchorHandId = anchorHandId;
      str.dragHandId = dragHandId;
      return str;
    }

    function processHands(hands, now) {
      const handById = new Map(hands.map((h) => [h.id, h]));
      const pinchingHands = rt.playLockMode ? [] : hands.filter((h) => h.isPinching);

      if (rt.playLockMode && rt.heldString) rt.heldString = null;

      if (!rt.playLockMode) {
        if (!rt.heldString) {
          if (pinchingHands.length >= 2) {
            const [h0, h1] = pinchingHands;
            rt.heldString = createHeldString(h0.pinchPoint, h1.pinchPoint, h0.id, h1.id);
            rt.heldString.holdStartedAt = now;
          } else if (pinchingHands.length === 1) {
            const h0 = pinchingHands[0];
            rt.heldString =
              tryGrabExistingString(h0.pinchPoint, h0.id) ||
              createHeldString(h0.pinchPoint, h0.pinchPoint, null, h0.id);
            rt.heldString.holdStartedAt = now;
          }
        } else {
          const hs = rt.heldString;
          if (hs.anchorHandId) {
            const hA = handById.get(hs.anchorHandId);
            if (hA && hA.isPinching) hs.a = { ...hA.pinchPoint };
            else hs.anchorHandId = null;
          }
          if (hs.dragHandId) {
            const hB = handById.get(hs.dragHandId);
            if (hB && hB.isPinching) hs.b = { ...hB.pinchPoint };
            else hs.dragHandId = null;
          }
          if (!hs.anchorHandId && hs.dragHandId) {
            const otherPinch = pinchingHands.find((h) => h.id !== hs.dragHandId);
            if (otherPinch) {
              hs.anchorHandId = otherPinch.id;
              hs.a = { ...otherPinch.pinchPoint };
            }
          } else if (hs.anchorHandId && !hs.dragHandId) {
            const tmp = hs.a;
            hs.a = hs.b;
            hs.b = tmp;
            hs.dragHandId = hs.anchorHandId;
            hs.anchorHandId = null;
          }

          hs.length = Math.hypot(hs.b.x - hs.a.x, hs.b.y - hs.a.y);
          hs.note = lengthToNote(hs.length, rt.width, rt.scaleId);
          hs.liveFreq =
            rt.slideMode === 'continuous'
              ? lengthToContinuousFreq(hs.length, rt.width, rt.scaleId)
              : hs.note.freq;

          if (hs.activeVoices && hs.activeVoices.length > 0) {
            hs.activeVoices = hs.activeVoices.filter((v) => v.isActive());
            for (const voice of hs.activeVoices) voice.setFrequency(hs.liveFreq);
            if (hs.activeVoices.length > 0) {
              setLastNote(`${hs.note.name} (${Math.round(hs.liveFreq)} Hz)`);
            }
          }

          if (!hs.anchorHandId && !hs.dragHandId) {
            const heldDuration = now - (hs.holdStartedAt || now);
            if (hs.length >= MIN_STRING_LENGTH && heldDuration >= MIN_HOLD_MS) {
              const finalized = {
                ...hs,
                createdAt: now,
                anchorHandId: null,
                dragHandId: null,
                liveFreq: hs.note.freq,
              };
              rt.strings.push(finalized);
              syncStringsMeta();
              if (now - finalized.lastPluckedAt > 300) {
                triggerPluck(finalized, 0.5, 0.34, 1);
              }
            }
            rt.heldString = null;
          }
        }
      }

      const activeKeys = new Set();
      const freeFingertips = [];
      const playableHeld =
        rt.heldString && rt.heldString.length >= MIN_STRING_LENGTH ? rt.heldString : null;

      for (const hand of hands) {
        const isHoldingHand =
          rt.heldString &&
          (hand.id === rt.heldString.anchorHandId || hand.id === rt.heldString.dragHandId);

        for (const ptIdx of ACTIVE_POINT_INDICES) {
          const key = `${hand.id}_${ptIdx}`;
          activeKeys.add(key);

          if (isHoldingHand) {
            const pt = hand.points[ptIdx];
            rt.prevFingertips.set(key, { x: pt.x, y: pt.y, time: now });
            continue;
          }

          const groupKey = `${hand.id}_f${getFingerGroup(ptIdx)}`;
          const isTip = FINGERTIP_INDICES.includes(ptIdx);
          if (isTip) freeFingertips.push(hand.points[ptIdx]);
          checkFingerCrossing(key, hand.points[ptIdx], now, groupKey, isTip, playableHeld);
        }

        if (hand.palmCenter) {
          const palmKey = `${hand.id}_palmCenter`;
          activeKeys.add(palmKey);
          if (isHoldingHand) {
            rt.prevFingertips.set(palmKey, {
              x: hand.palmCenter.x,
              y: hand.palmCenter.y,
              time: now,
            });
          } else {
            freeFingertips.push(hand.palmCenter);
            checkFingerCrossing(
              palmKey,
              hand.palmCenter,
              now,
              `${hand.id}_palm`,
              true,
              playableHeld
            );
          }
        }
      }

      updateElasticBend(freeFingertips, playableHeld);

      for (const key of rt.prevFingertips.keys()) {
        if (!key.startsWith('mouse_') && !activeKeys.has(key)) {
          rt.prevFingertips.delete(key);
          rt.fingertipTrails.delete(key);
        }
      }
    }

    function drawBackground(coverRect) {
      ctx.clearRect(0, 0, rt.width, rt.height);
      if (rt.cameraActive) {
        const mirrored = rt.facingMode === 'user';
        if (rt.blackBgMode && segmenter.hasMask && coverRect) {
          video.style.visibility = 'hidden';
          ctx.fillStyle = '#04060b';
          ctx.fillRect(0, 0, rt.width, rt.height);
          segmenter.drawPerson(
            ctx,
            video,
            rt.width,
            rt.height,
            coverRect,
            rt.videoOpacity,
            mirrored,
            rt.dpr,
            rt.enhanceVideo
          );
          return;
        }
        video.style.visibility = 'visible';
        video.style.opacity = String(rt.videoOpacity);
        video.style.transform = mirrored ? 'scaleX(-1)' : 'none';
        return;
      }

      const grad = ctx.createRadialGradient(
        rt.width * 0.5,
        rt.height * 0.45,
        rt.width * 0.08,
        rt.width * 0.5,
        rt.height * 0.5,
        Math.max(rt.width, rt.height) * 0.75
      );
      grad.addColorStop(0, '#0d1324');
      grad.addColorStop(1, '#05070e');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, rt.width, rt.height);
    }

    function drawString(str, dtSec) {
      const { a, b, note } = str;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.max(1, str.length);
      const nx = -dy / len;
      const ny = dx / len;

      if (str.amp > 0.05) {
        str.phase += dtSec * (26 + (note.index / 23) * 44);
        str.amp *= Math.pow(0.08, dtSec);
      } else {
        str.amp = 0;
      }
      str.glow = Math.max(0.28, str.glow - dtSec * 1.15);

      const segments = 40;
      const glowColor = `hsl(${note.hue}, 100%, 56%)`;
      const bodyColor = `hsl(${note.hue}, 100%, 64%)`;
      const coreColor = `hsl(${note.hue}, 100%, 92%)`;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        let disp = 0;
        if (str.amp > 0.05) {
          const m1 = Math.sin(Math.PI * u) * Math.sin(str.phase);
          const m2 = 0.35 * Math.sin(2 * Math.PI * u) * Math.sin(str.phase * 2.02 + 0.6);
          const m3 = 0.14 * Math.sin(3 * Math.PI * u) * Math.sin(str.phase * 3.05 + 1.2);
          disp += str.amp * str.direction * (m1 + m2 + m3);
        }
        if (Math.abs(str.bendOffset) > 0.1) {
          const bu = Math.max(0.05, Math.min(0.95, str.bendU));
          const tent = u <= bu ? u / bu : (1 - u) / (1 - bu);
          disp += str.bendOffset * tent;
        }
        const px = a.x + dx * u + nx * disp;
        const py = a.y + dy * u + ny * disp;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }

      const gauge = str.thicknessScale || 1;
      ctx.strokeStyle = glowColor;
      ctx.globalAlpha = 0.45 + str.glow * 0.45;
      ctx.lineWidth = (12 + str.glow * 14) * gauge;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 24 + str.glow * 30;
      ctx.stroke();

      ctx.globalAlpha = 0.98;
      ctx.strokeStyle = bodyColor;
      ctx.lineWidth = (6 + str.glow * 4.5) * gauge;
      ctx.shadowBlur = 12;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = (2.6 + str.glow * 2) * gauge;
      ctx.shadowBlur = 4;
      ctx.stroke();

      for (const pt of [a, b]) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 7.5 + str.glow * 3, 0, Math.PI * 2);
        ctx.fillStyle = bodyColor;
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = 18;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3.8 + str.glow * 1.4, 0, Math.PI * 2);
        ctx.fillStyle = coreColor;
        ctx.shadowBlur = 0;
        ctx.fill();
      }

      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
      ctx.shadowBlur = 6;
      ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `hsla(${note.hue}, 100%, 84%, ${0.68 + str.glow * 0.32})`;
      ctx.fillText(note.name, midX + nx * 22, midY + ny * 22);
      ctx.restore();
    }

    function drawTuningBadge(a, b, note, freq, isSlide = false) {
      const color = `hsl(${note.hue}, 100%, 62%)`;
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5 - 32;
      const label = `${note.name} · ${Math.round(freq)} Hz${isSlide ? ' · SLIDE' : ''}`;

      ctx.save();
      ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = Math.max(126, ctx.measureText(label).width);
      const boxW = tw + 22;
      const boxH = 38;

      ctx.fillStyle = 'rgba(10, 14, 24, 0.88)';
      ctx.beginPath();
      ctx.roundRect(midX - boxW / 2, midY - boxH / 2, boxW, boxH, 10);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, midX, midY - 6);

      const barW = boxW - 24;
      const barX = midX - barW / 2;
      const barY = midY + 9;
      const t = note.pitchT ?? note.index / 23;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.roundRect(barX, barY - 2, barW, 4, 2);
      ctx.fill();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(barX, barY - 2, Math.max(4, barW * t), 4, 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(barX + barW * t, barY, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
    }

    function drawDraftString(draft) {
      if (!draft) return;
      const { a, b, length, note } = draft;
      const valid = length >= MIN_STRING_LENGTH;
      const color = valid ? `hsl(${note.hue}, 100%, 62%)` : '#94a3b8';

      ctx.save();
      ctx.lineCap = 'round';
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = 5.5;
      ctx.shadowColor = color;
      ctx.shadowBlur = 22;
      ctx.stroke();
      ctx.setLineDash([]);

      for (const pt of [a, b]) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.restore();

      if (valid) {
        drawTuningBadge(a, b, note, note.freq, false);
      }
    }

    function drawHands(hands) {
      ctx.save();
      for (const trail of rt.fingertipTrails.values()) {
        if (trail.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(trail[0].x, trail[0].y);
        for (let i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
        ctx.strokeStyle = 'rgba(110, 231, 255, 0.45)';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      for (const hand of hands) {
        const pts = hand.points;
        const pinchingActive = hand.isPinching && !rt.playLockMode;

        ctx.strokeStyle = pinchingActive
          ? 'rgba(251, 191, 36, 0.85)'
          : 'rgba(110, 231, 255, 0.55)';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.shadowColor = pinchingActive ? '#f59e0b' : '#38bdf8';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        for (const [i, j] of HAND_CONNECTIONS) {
          ctx.moveTo(pts[i].x, pts[i].y);
          ctx.lineTo(pts[j].x, pts[j].y);
        }
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(226, 232, 240, 0.75)';
        ctx.fill();

        for (const idx of ACTIVE_POINT_INDICES) {
          const pt = pts[idx];
          const isTip = FINGERTIP_INDICES.includes(idx);
          const color = FINGER_COLORS[getFingerGroup(idx)] || '#6ee7ff';

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, isTip ? 6.5 : 4.5, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.shadowColor = color;
          ctx.shadowBlur = isTip ? 14 : 8;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, isTip ? 2.6 : 1.7, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.shadowBlur = 0;
          ctx.fill();
        }

        if (hand.palmCenter) {
          ctx.beginPath();
          ctx.arc(hand.palmCenter.x, hand.palmCenter.y, 7, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(34, 211, 238, 0.32)';
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2;
          ctx.shadowColor = '#22d3ee';
          ctx.shadowBlur = 12;
          ctx.fill();
          ctx.stroke();
          ctx.shadowBlur = 0;
        }

        if (pinchingActive) {
          ctx.beginPath();
          ctx.arc(hand.pinchPoint.x, hand.pinchPoint.y, 15, 0, Math.PI * 2);
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 3;
          ctx.shadowColor = '#f59e0b';
          ctx.shadowBlur = 18;
          ctx.stroke();
        } else if (!rt.playLockMode && hand.pinchProgress > 0.08) {
          ctx.beginPath();
          ctx.arc(
            hand.pinchPoint.x,
            hand.pinchPoint.y,
            15,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * hand.pinchProgress
          );
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 3;
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 12;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    function drawEffects() {
      ctx.save();
      for (let i = rt.shockwaves.length - 1; i >= 0; i--) {
        const sw = rt.shockwaves[i];
        sw.radius += (sw.maxRadius - sw.radius) * 0.16;
        sw.life -= 0.045;
        if (sw.life <= 0) {
          rt.shockwaves.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${sw.hue}, 100%, 72%, ${sw.life * 0.85})`;
        ctx.lineWidth = sw.lineWidth * sw.life;
        ctx.shadowColor = `hsl(${sw.hue}, 100%, 60%)`;
        ctx.shadowBlur = 14;
        ctx.stroke();
      }
      for (let i = rt.particles.length - 1; i >= 0; i--) {
        const p = rt.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.life -= p.decay;
        if (p.life <= 0) {
          rt.particles.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * p.life, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${p.hue}, 100%, 78%, ${p.life})`;
        ctx.fill();
      }
      ctx.restore();
    }

    // Eventos de Mouse / Toque no canvas
    const getPointerPos = (e) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const onPointerDown = (e) => {
      if (!rt.mouseMode || rt.playLockMode) return;
      synthRef.current.unlock();
      const pos = getPointerPos(e);
      rt.lastMousePos = pos;
      rt.mouseDraft = createStringObj(pos, pos);
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e) => {
      if (!rt.mouseMode) return;
      const pos = getPointerPos(e);
      rt.lastMousePos = pos;
      const now = performance.now();

      if (rt.mouseDraft) {
        rt.mouseDraft.b = pos;
        rt.mouseDraft.length = Math.hypot(
          pos.x - rt.mouseDraft.a.x,
          pos.y - rt.mouseDraft.a.y
        );
        rt.mouseDraft.note = lengthToNote(rt.mouseDraft.length, rt.width, rt.scaleId);
        rt.mouseDraft.liveFreq = rt.mouseDraft.note.freq;
        rt.prevFingertips.set('mouse_0', { x: pos.x, y: pos.y, time: now });
      } else {
        checkFingerCrossing('mouse_0', pos, now);
        updateElasticBend([pos]);
      }
    };

    const onPointerUp = (e) => {
      if (!rt.mouseMode || !rt.mouseDraft) return;
      addAirString(rt.mouseDraft.a, rt.mouseDraft.b, false);
      rt.mouseDraft = null;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    };

    const onPointerLeave = () => {
      rt.lastMousePos = null;
      rt.prevFingertips.delete('mouse_0');
      rt.fingertipTrails.delete('mouse_0');
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);

    let lastFrameTime = performance.now();
    let rafId = null;

    function tick(now) {
      const dtSec = Math.min(0.05, (now - lastFrameTime) / 1000);
      lastFrameTime = now;

      if (rt.started) {
        let coverRect = null;
        if (rt.cameraActive) {
          const mirrored = rt.facingMode === 'user';
          coverRect = getVideoCoverRect(video, rt.width, rt.height);
          const res = tracker.detect(video, rt.width, rt.height, coverRect, mirrored);
          if (res.updated && res.hands) {
            rt.latestHands = res.hands;
            rt.smoothInferenceMs = rt.smoothInferenceMs
              ? rt.smoothInferenceMs * 0.85 + res.inferenceMs * 0.15
              : res.inferenceMs;
            if (now - rt.lastMsUiUpdate > 160) {
              rt.lastMsUiUpdate = now;
              setInferenceMs(`${rt.smoothInferenceMs.toFixed(1)} ms`);
            }
            processHands(rt.latestHands, now);
          }
          if (rt.blackBgMode) segmenter.update(video, now);
        } else if (rt.mouseMode && rt.lastMousePos && !rt.mouseDraft) {
          updateElasticBend([rt.lastMousePos]);
        }

        drawBackground(coverRect);

        for (const str of rt.strings) drawString(str, dtSec);

        if (rt.heldString) {
          if (rt.heldString.length >= MIN_STRING_LENGTH) {
            drawString(rt.heldString, dtSec);
            drawTuningBadge(
              rt.heldString.a,
              rt.heldString.b,
              rt.heldString.note,
              rt.heldString.liveFreq || rt.heldString.note.freq,
              rt.slideMode === 'continuous'
            );
          } else {
            drawDraftString(rt.heldString);
          }
        }

        drawDraftString(rt.mouseDraft);
        drawEffects();

        if (rt.cameraActive && rt.latestHands.length > 0) {
          drawHands(rt.latestHands);
        }
      }

      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [addAirString, createStringObj, syncStringsMeta, triggerPluck]);

  // Handlers da Tela Inicial
  const handleSelectHeroMode = useCallback(
    (mode) => {
      setHeroMode(mode);
      const tId = HERO_MODE_TIMBRE[mode] || 'electric_clean';
      const synth = synthRef.current;
      synth.setTimbre(tId);
      setTimbreId(tId);
      syncAmpFromSynth();

      synth.unlock().then((ok) => {
        if (!ok) return;
        const previewMidi = mode === 'harp' ? 60 : 52;
        const previewFreq = 440 * Math.pow(2, (previewMidi - 69) / 12);
        synth.pluck(previewFreq, {
          velocity: 0.55,
          pluckPos: 0.48,
          pan: 0,
          timbreId: tId,
          midi: previewMidi,
          stringNumber: 4,
        });
      });
    },
    [syncAmpFromSynth]
  );

  const handleHeroPluck = useCallback(
    (str, u, velocity, pan) => {
      const synth = synthRef.current;
      if (!synth.isRunning) return;
      synth.pluck(str.freq, {
        velocity: velocity * 0.78,
        pluckPos: u,
        pan,
        timbreId: HERO_MODE_TIMBRE[heroMode] || 'electric_clean',
        midi: str.midi,
        stringNumber: str.stringNumber,
      });
    },
    [heroMode]
  );

  const handleFirstHeroInteraction = useCallback(() => {
    const synth = synthRef.current;
    synth.unlock();
    synth.preloadInstrument(HERO_MODE_TIMBRE[heroMode] || 'electric_clean');
  }, [heroMode]);

  const handleStartWithMouse = useCallback(async () => {
    await synthRef.current.unlock();
    setStarted(true);
    setMouseMode(true);
    await applyInitialInstrument(heroMode);
    setAudioBlocked(!synthRef.current.isRunning);
  }, [applyInitialInstrument, heroMode]);

  const handleTimbreChange = useCallback(
    async (nextTimbre) => {
      const synth = synthRef.current;
      await synth.unlock();
      synth.setTimbre(nextTimbre);
      setTimbreId(nextTimbre);
      syncAmpFromSynth();

      if (SAMPLED_TIMBRES[nextTimbre]) {
        await synth.preloadInstrument(nextTimbre, [40, 45, 50, 55, 59, 64]);
      }
      const demoFreq = GUITAR_STANDARD_TUNING[2].freq;
      synth.pluck(demoFreq, {
        velocity: 0.62,
        pluckPos: 0.45,
        pan: 0,
        midi: 50,
        stringNumber: 4,
      });
    },
    [syncAmpFromSynth]
  );

  const handleScaleChange = useCallback((nextScale) => {
    setScaleId(nextScale);
    const rt = runtimeRef.current;
    rt.scaleId = nextScale;
    for (const str of rt.strings) {
      if (str.isGuitar) continue;
      str.note = lengthToNote(str.length, rt.width, nextScale);
      str.liveFreq = str.note.freq;
    }
  }, []);

  const handleToggleBlackBg = useCallback(async () => {
    const next = !blackBgMode;
    setBlackBgMode(next);
    if (next) {
      try {
        await segmenterRef.current.init((msg) => setStatus(msg, 'loading'));
        if (cameraActive) setStatus('Rastreio 3D + Fundo Preto ativo', 'live');
      } catch (err) {
        console.warn('Selfie Segmenter indisponível:', err);
        setBlackBgMode(false);
      }
    } else {
      if (videoRef.current) videoRef.current.style.visibility = 'visible';
      if (cameraActive) setStatus('Rastreio 3D ativo', 'live');
    }
  }, [blackBgMode, cameraActive, setStatus]);

  const handleBackToStart = useCallback(() => {
    const rt = runtimeRef.current;
    synthRef.current.stopAll();
    stopCurrentCamera();
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.style.visibility = 'visible';
    }
    trackerRef.current.resetSmoothing();
    rt.strings.length = 0;
    rt.heldString = null;
    rt.mouseDraft = null;
    rt.latestHands = [];
    rt.particles.length = 0;
    rt.shockwaves.length = 0;
    rt.prevFingertips.clear();
    rt.fingertipTrails.clear();
    rt.pluckCooldowns.clear();
    syncStringsMeta();
    setCameraActive(false);
    setMouseMode(false);
    setPlayLockMode(false);
    setSettingsOpen(false);
    setAudioBlocked(false);
    setLastNote('--');
    setInferenceMs('-- ms');
    setStatus('Pronto para iniciar', 'idle');
    setStarted(false);
  }, [setStatus, stopCurrentCamera, syncStringsMeta]);

  return (
    <div id="app">
      <video
        ref={videoRef}
        id="webcam"
        className={enhanceVideo ? 'video-enhanced' : ''}
        autoPlay
        playsInline
        muted
      />
      <canvas ref={canvasRef} id="stage" />

      {started && (
        <>
          <HudTop
            statusText={statusText}
            statusMode={statusMode}
            inferenceMs={inferenceMs}
            stringCount={stringCount}
            lastNote={lastNote}
            onBack={handleBackToStart}
          />

          {audioBlocked && (
            <button
              type="button"
              className="audio-unlock-banner"
              onClick={async (e) => {
                e.stopPropagation();
                const ok = await synthRef.current.unlock();
                setAudioBlocked(!ok);
                if (ok) {
                  synthRef.current.pluck(261.63, { velocity: 0.45, pluckPos: 0.5, pan: 0 });
                }
              }}
            >
              <Volume2 size={17} />
              Toque aqui para ativar o som
            </button>
          )}

          <SettingsPanel
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            timbreId={timbreId}
            onTimbreChange={handleTimbreChange}
            ampDrive={ampDrive}
            onAmpDriveChange={(val) => {
              setAmpDrive(val);
              synthRef.current.setDrive(val / 100);
            }}
            ampTone={ampTone}
            onAmpToneChange={(val) => {
              setAmpTone(val);
              synthRef.current.setTone(val / 100);
            }}
            reverbMix={reverbMix}
            onReverbChange={(val) => {
              setReverbMix(val);
              synthRef.current.setReverbMix(val / 100);
            }}
            scaleId={scaleId}
            onScaleChange={handleScaleChange}
            slideMode={slideMode}
            onSlideModeChange={setSlideMode}
            cameras={cameras}
            selectedDeviceId={selectedDeviceId}
            onCameraDeviceChange={(devId) => {
              setSelectedDeviceId(devId);
              if (cameraActive) startCamera(facingMode, devId, cameraQuality);
            }}
            cameraQuality={cameraQuality}
            onCameraQualityChange={(q) => {
              setCameraQuality(q);
              if (cameraActive) startCamera(facingMode, selectedDeviceId, q);
            }}
            cameraResLabel={cameraResLabel}
            enhanceVideo={enhanceVideo}
            onToggleEnhanceVideo={() => setEnhanceVideo((v) => !v)}
            blackBgMode={blackBgMode}
            onToggleBlackBg={handleToggleBlackBg}
            mouseMode={mouseMode}
            onToggleMouseMode={() => {
              synthRef.current.unlock();
              setMouseMode((v) => !v);
            }}
            facingMode={facingMode}
            onFlipCamera={() => {
              const next = facingMode === 'user' ? 'environment' : 'user';
              setSelectedDeviceId('');
              startCamera(next, '', cameraQuality);
            }}
            videoOpacity={videoOpacity}
            onVideoOpacityChange={(val) => {
              setVideoOpacity(val);
              if (videoRef.current) videoRef.current.style.opacity = String(val / 100);
            }}
          />

          <HudBottom
            cameraActive={cameraActive}
            hasGuitar={hasGuitar}
            currentChordId={currentChordId}
            playLockMode={playLockMode}
            settingsOpen={settingsOpen}
            mouseMode={mouseMode}
            onStartCamera={() => {
              if (!cameraActive) startCamera(facingMode, selectedDeviceId, cameraQuality);
            }}
            onCreateGuitar={() => createGuitarPreset(currentChordId)}
            onCreateHarp={createHarpPreset}
            onSelectChord={(id) => {
              synthRef.current.unlock();
              applyGuitarChord(id, true);
            }}
            onTogglePlayLock={() => setPlayLockMode((v) => !v)}
            onUndo={() => {
              runtimeRef.current.strings.pop();
              syncStringsMeta();
            }}
            onClear={() => {
              runtimeRef.current.strings.length = 0;
              syncStringsMeta();
            }}
            onToggleSettings={() => setSettingsOpen((v) => !v)}
            onToggleFullscreen={() => {
              if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen?.().catch(() => {});
              } else {
                document.exitFullscreen?.().catch(() => {});
              }
            }}
          />
        </>
      )}

      {!started && (
        <HeroStartScreen
          selectedMode={heroMode}
          onSelectMode={handleSelectHeroMode}
          onStartCamera={() => startCamera('user', '', cameraQuality, heroMode)}
          onStartMouse={handleStartWithMouse}
          onHeroPluck={handleHeroPluck}
          onFirstInteraction={handleFirstHeroInteraction}
        />
      )}
    </div>
  );
}
