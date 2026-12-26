import {
  arrayUnion,
  auth,
  collection,
  db,
  doc,
  ensureAnonymousSignIn,
  ensureGoogleSignIn,
  getDoc,
  getStandaloneUrl,
  handleFirestoreError,
  isEmbeddedPreview,
  isFirebaseConfigured,
  normalizeLocalhostOrigin,
  onAuthStateChanged,
  onSnapshot,
  OperationType,
  POPUP_FALLBACK_CODES,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from '/firebase-config.js?v=8';
import {
  generateRoomCode,
  pickAvatarColor,
  pickPromptPack,
} from '/games/soundoff/prompts.js?v=8';

normalizeLocalhostOrigin();

const MAX_RECORD_MS = 4000;
const CORRECT_GUESS_POINTS = 100;
const SOUND_MAKER_BONUS_PER_CORRECT = 50;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours of inactivity
const SUBDOC_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours for subcollection TTL cleanup

function makeRoomExpiresAt(nowMs = Date.now()) {
  return Timestamp.fromMillis(nowMs + ROOM_TTL_MS);
}

function makeSubdocExpiresAt(nowMs = Date.now()) {
  return Timestamp.fromMillis(nowMs + SUBDOC_TTL_MS);
}

function isRoomExpired(roomData) {
  if (!roomData) return false;
  if (roomData.expiresAt && typeof roomData.expiresAt.toMillis === 'function') {
    return roomData.expiresAt.toMillis() <= Date.now();
  }
  if (typeof roomData.updatedAt === 'number') {
    return roomData.updatedAt + ROOM_TTL_MS <= Date.now();
  }
  return false;
}

// DOM references
const els = {
  banner: document.getElementById('status-banner'),
  topbarRoomPill: document.getElementById('topbar-room-pill'),
  topbarShareBtn: document.getElementById('topbar-share-btn'),
  topbarDemoPill: document.getElementById('topbar-demo-pill'),
  leaveRoomBtn: document.getElementById('leave-room-btn'),

  views: {
    entry: document.getElementById('view-entry'),
    lobby: document.getElementById('view-lobby'),
    recording: document.getElementById('view-recording'),
    guessing: document.getElementById('view-guessing'),
    reveal: document.getElementById('view-reveal'),
    finished: document.getElementById('view-finished'),
  },

  inviteJoinBanner: document.getElementById('invite-join-banner'),
  inviteRoomCode: document.getElementById('invite-room-code'),
  nicknameInput: document.getElementById('nickname-input'),
  hostRoomBtn: document.getElementById('host-room-btn'),
  entryDivider: document.getElementById('entry-divider'),
  joinRoomForm: document.getElementById('join-room-form'),
  joinCodeInput: document.getElementById('join-code-input'),
  joinRoomBtn: document.getElementById('join-room-btn'),
  clearInviteBtn: document.getElementById('clear-invite-btn'),
  entryAuthNote: document.getElementById('entry-auth-note'),
  demoCallout: document.getElementById('demo-callout'),
  startDemoBtn: document.getElementById('start-demo-btn'),

  lobbyRoomCode: document.getElementById('lobby-room-code'),
  hostShareActions: document.getElementById('host-share-actions'),
  shareRoomBtn: document.getElementById('share-room-btn'),
  copyInviteBtn: document.getElementById('copy-invite-btn'),
  copyPromptBtn: document.getElementById('copy-prompt-btn'),
  lobbyPlayerCount: document.getElementById('lobby-player-count'),
  lobbyPlayerList: document.getElementById('lobby-player-list'),
  hostLobbyControls: document.getElementById('host-lobby-controls'),
  guestLobbyWaiting: document.getElementById('guest-lobby-waiting'),
  startGameBtn: document.getElementById('start-game-btn'),
  roundOptBtns: Array.from(document.querySelectorAll('.round-opt')),

  recRoundTag: document.getElementById('rec-round-tag'),
  recCategoryTag: document.getElementById('rec-category-tag'),
  makerRecordPanel: document.getElementById('maker-record-panel'),
  makerWordList: document.getElementById('maker-word-list'),
  recordWaveform: document.getElementById('record-waveform'),
  recordProgressFill: document.getElementById('record-progress-fill'),
  recordStatusText: document.getElementById('record-status-text'),
  recordTimerText: document.getElementById('record-timer-text'),
  recordBtn: document.getElementById('record-btn'),
  recordPreviewActions: document.getElementById('record-preview-actions'),
  previewPlayBtn: document.getElementById('preview-play-btn'),
  rerecordBtn: document.getElementById('rerecord-btn'),
  sendSoundBtn: document.getElementById('send-sound-btn'),
  micFallbackBox: document.getElementById('mic-fallback-box'),
  micFallbackMsg: document.getElementById('mic-fallback-msg'),
  synthFallbackBtn: document.getElementById('synth-fallback-btn'),
  guesserWaitPanel: document.getElementById('guesser-wait-panel'),
  waitMakerHeadline: document.getElementById('wait-maker-headline'),
  waitWordList: document.getElementById('wait-word-list'),

  guessRoundTag: document.getElementById('guess-round-tag'),
  guessCategoryTag: document.getElementById('guess-category-tag'),
  guessKicker: document.getElementById('guess-kicker'),
  guessHeadline: document.getElementById('guess-headline'),
  guessAudioBtn: document.getElementById('guess-audio-btn'),
  guessAudioLabel: document.getElementById('guess-audio-label'),
  guessAudioProgress: document.getElementById('guess-audio-progress'),
  guessAudioBy: document.getElementById('guess-audio-by'),
  guessAudioDuration: document.getElementById('guess-audio-duration'),
  guesserChoiceWrap: document.getElementById('guesser-choice-wrap'),
  guessWordList: document.getElementById('guess-word-list'),
  confirmGuessBtn: document.getElementById('confirm-guess-btn'),
  guessLockStatus: document.getElementById('guess-lock-status'),
  makerRevealWrap: document.getElementById('maker-reveal-wrap'),
  makerGuessTally: document.getElementById('maker-guess-tally'),
  makerWaitSubtext: document.getElementById('maker-wait-subtext'),
  revealRoundBtn: document.getElementById('reveal-round-btn'),
  hostOverrideReveal: document.getElementById('host-override-reveal'),
  hostRevealBtn: document.getElementById('host-reveal-btn'),

  revealRoundTag: document.getElementById('reveal-round-tag'),
  revealCategoryTag: document.getElementById('reveal-category-tag'),
  revealSecretWord: document.getElementById('reveal-secret-word'),
  revealReplayBtn: document.getElementById('reveal-replay-btn'),
  revealGuessList: document.getElementById('reveal-guess-list'),
  revealScoreboard: document.getElementById('reveal-scoreboard'),
  nextRoundBtn: document.getElementById('next-round-btn'),

  winnerHeadline: document.getElementById('winner-headline'),
  winnerSubtext: document.getElementById('winner-subtext'),
  finalScoreboard: document.getElementById('final-scoreboard'),
  playAgainBtn: document.getElementById('play-again-btn'),
};

// Runtime State
const state = {
  mode: 'idle', // 'idle' | 'online' | 'demo'
  user: null,
  roomCode: null,
  inviteRoomCode: '',
  autoRejoinAttempted: false,
  selectedRounds: 5,
  usedCategories: [],
  room: null,
  players: [],
  rounds: [],
  guesses: [],
  secretWord: '',
  unsubs: [],
  secretUnsub: null,
  secretWatchedRound: '',

  // Local recorder & guessing state
  mediaRecorder: null,
  mediaStream: null,
  audioCtx: null,
  analyser: null,
  waveformRaf: 0,
  recordInterval: 0,
  recordStartTime: 0,
  recordedChunks: [],
  recordedDataUrl: '',
  recordedMimeType: '',
  recordedDurationMs: 0,
  isRecording: false,
  activeAudio: null,
  audioProgressRaf: 0,
  lastRenderedRoundKey: '',
  pendingGuessWord: '',
  isSubmittingGuess: false,
  autoRevealTriggeredKey: '',
  autoRevealTimer: 0,
  initializingRoundKey: '',
  isInitializingRound: false,
};

// Helpers
function showBanner(message, { isError = true, openInBrowser = false } = {}) {
  els.banner.replaceChildren();
  els.banner.classList.toggle('is-error', isError);
  els.banner.classList.toggle('is-info', !isError);
  const text = document.createElement('span');
  text.textContent = message;
  els.banner.appendChild(text);
  if (openInBrowser) {
    const link = document.createElement('a');
    link.href = getStandaloneUrl();
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Open in Browser to Sign In';
    els.banner.appendChild(link);
  }
  els.banner.classList.remove('hidden');
}

function clearBanner() {
  els.banner.classList.add('hidden');
  els.banner.replaceChildren();
}

function showView(viewKey) {
  for (const [key, node] of Object.entries(els.views)) {
    node.classList.toggle('hidden', key !== viewKey);
  }
}

function sanitizeNickname(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 24);
}

function getCurrentUid() {
  if (state.mode === 'demo') return 'demo_you';
  return state.user?.uid ?? null;
}

function getNicknameOrDefault() {
  const inputVal = sanitizeNickname(els.nicknameInput.value);
  if (inputVal) return inputVal;
  if (state.user?.displayName) {
    return sanitizeNickname(state.user.displayName.split(' ')[0]);
  }
  return '';
}

function getCurrentRoundDoc() {
  if (!state.room || !state.room.roundNumber) return null;
  const gameNum = state.room.gameNumber || 1;
  const roundNum = state.room.roundNumber;
  return (
    state.rounds.find((r) => r.gameNumber === gameNum && r.roundNumber === roundNum) || null
  );
}

// Deterministic, tamper-proof score calculation from verified rounds + immutable guesses
function computeScoresForCurrentGame() {
  const scores = new Map();
  for (const p of state.players) {
    scores.set(p.uid, 0);
  }
  if (!state.room) return scores;

  const gameNum = state.room.gameNumber || 1;
  const revealedRounds = state.rounds.filter(
    (r) => r.gameNumber === gameNum && typeof r.revealedWord === 'string' && r.revealedWord.length > 0
  );

  for (const r of revealedRounds) {
    const rGuesses = state.guesses.filter(
      (g) => g.gameNumber === gameNum && g.roundNumber === r.roundNumber && g.uid !== r.soundMakerUid
    );
    let correctCount = 0;
    for (const g of rGuesses) {
      if (g.word === r.revealedWord) {
        correctCount += 1;
        scores.set(g.uid, (scores.get(g.uid) || 0) + CORRECT_GUESS_POINTS);
      }
    }
    if (correctCount > 0 && r.soundMakerUid) {
      scores.set(
        r.soundMakerUid,
        (scores.get(r.soundMakerUid) || 0) + correctCount * SOUND_MAKER_BONUS_PER_CORRECT
      );
    }
  }
  return scores;
}

function updateTopbar() {
  const inRoom = Boolean(state.roomCode && state.mode !== 'idle');
  const isHostOnline = Boolean(
    state.mode === 'online' &&
      state.room &&
      state.user &&
      state.room.hostUid === state.user.uid
  );
  els.topbarRoomPill.classList.toggle('hidden', !inRoom);
  els.topbarShareBtn.classList.toggle('hidden', !isHostOnline);
  els.leaveRoomBtn.classList.toggle('hidden', !inRoom);
  els.topbarDemoPill.classList.toggle('hidden', state.mode !== 'demo');
  if (inRoom) {
    els.topbarRoomPill.textContent = state.roomCode;
  }
}

function setRoomQueryParam(roomCode) {
  try {
    const url = new URL(window.location.href);
    if (roomCode) {
      url.searchParams.set('room', roomCode);
    } else {
      url.searchParams.delete('room');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  } catch {
    // Ignore history API errors
  }
}

function applyEntryInviteMode(code) {
  const isInvite = Boolean(code && code.length === 4);
  els.inviteJoinBanner.classList.toggle('hidden', !isInvite);
  els.hostRoomBtn.classList.toggle('hidden', isInvite);
  els.entryDivider.classList.toggle('hidden', isInvite);
  els.joinCodeInput.classList.toggle('hidden', isInvite);
  els.demoCallout.classList.toggle('hidden', isInvite);
  els.clearInviteBtn.classList.toggle('hidden', !isInvite);
  els.joinRoomForm.classList.toggle('is-invite-mode', isInvite);

  if (isInvite) {
    els.inviteRoomCode.textContent = code;
    els.joinCodeInput.value = code;
    els.joinRoomBtn.className = 'btn btn-primary btn-block';
    els.joinRoomBtn.textContent = `Join Room ${code}`;
  } else {
    els.joinCodeInput.value = '';
    els.joinRoomBtn.className = 'btn btn-secondary';
    els.joinRoomBtn.textContent = 'Join';
  }
}

function initFromQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const code = (params.get('room') || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4);
  if (code.length === 4) {
    state.inviteRoomCode = code;
    applyEntryInviteMode(code);
  } else {
    state.inviteRoomCode = '';
    applyEntryInviteMode('');
  }
  if (!isFirebaseConfigured) {
    els.entryAuthNote.textContent =
      'Online multiplayer needs configuration. Use Local Demo Mode below to play right away.';
    els.hostRoomBtn.disabled = true;
    els.joinRoomBtn.disabled = true;
  }
}

// Audio Recording & Playback
function resetRecorderState() {
  stopActiveAudio();
  stopRecordingHardware();
  state.recordedChunks = [];
  state.recordedDataUrl = '';
  state.recordedMimeType = '';
  state.recordedDurationMs = 0;
  state.isRecording = false;
  els.recordProgressFill.style.width = '0%';
  els.recordTimerText.textContent = '0.0s / 4.0s';
  els.recordStatusText.textContent = 'Ready to record';
  els.recordBtn.textContent = 'Tap to Record (4s max)';
  els.recordBtn.classList.remove('is-recording');
  els.recordBtn.classList.remove('hidden');
  els.recordPreviewActions.classList.add('hidden');
  els.micFallbackBox.classList.add('hidden');
  clearWaveformCanvas();
}

function clearWaveformCanvas() {
  const ctx = els.recordWaveform.getContext('2d');
  if (!ctx) return;
  const { width, height } = els.recordWaveform;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(31, 26, 23, 0.16)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(12, height / 2);
  ctx.lineTo(width - 12, height / 2);
  ctx.stroke();
}

function drawWaveformFrame() {
  if (!state.analyser || !state.isRecording) return;
  const ctx = els.recordWaveform.getContext('2d');
  if (!ctx) return;
  const { width, height } = els.recordWaveform;
  const bufferLen = state.analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLen);
  state.analyser.getByteTimeDomainData(dataArray);

  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#E84A27';
  ctx.beginPath();

  const sliceWidth = width / bufferLen;
  let x = 0;
  for (let i = 0; i < bufferLen; i += 1) {
    const v = dataArray[i] / 128.0;
    const y = (v * height) / 2;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
    x += sliceWidth;
  }
  ctx.lineTo(width, height / 2);
  ctx.stroke();

  state.waveformRaf = requestAnimationFrame(drawWaveformFrame);
}

function stopRecordingHardware() {
  if (state.waveformRaf) {
    cancelAnimationFrame(state.waveformRaf);
    state.waveformRaf = 0;
  }
  if (state.recordInterval) {
    clearInterval(state.recordInterval);
    state.recordInterval = 0;
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((t) => t.stop());
    state.mediaStream = null;
  }
  if (state.audioCtx) {
    state.audioCtx.close().catch(() => {});
    state.audioCtx = null;
  }
  state.analyser = null;
}

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not encode audio clip'));
    reader.readAsDataURL(blob);
  });
}

async function startRecording() {
  clearBanner();
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    els.micFallbackMsg.textContent =
      'Audio recording is not supported in this browser. You can generate a sample sound clip instead.';
    els.micFallbackBox.classList.remove('hidden');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
      },
    });
    state.mediaStream = stream;
    state.recordedChunks = [];

    const mimeType = pickSupportedAudioMime();
    const options = mimeType
      ? { mimeType, audioBitsPerSecond: 24000 }
      : { audioBitsPerSecond: 24000 };
    const recorder = new MediaRecorder(stream, options);
    state.mediaRecorder = recorder;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      state.audioCtx = new AudioCtx();
      const src = state.audioCtx.createMediaStreamSource(stream);
      state.analyser = state.audioCtx.createAnalyser();
      state.analyser.fftSize = 256;
      src.connect(state.analyser);
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        state.recordedChunks.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const elapsed = Math.min(
        MAX_RECORD_MS,
        Math.max(300, Date.now() - state.recordStartTime)
      );
      state.isRecording = false;
      stopRecordingHardware();

      const resolvedMime = recorder.mimeType || mimeType || 'audio/webm';
      const blob = new Blob(state.recordedChunks, { type: resolvedMime });
      try {
        const dataUrl = await blobToDataUrl(blob);
        if (dataUrl.length > 440000) {
          showBanner('Clip was too large to send. Try a shorter sound under 4 seconds.');
          resetRecorderState();
          return;
        }
        state.recordedDataUrl = dataUrl;
        state.recordedMimeType = resolvedMime;
        state.recordedDurationMs = elapsed;
        showRecordedReadyUI(elapsed);
      } catch {
        showBanner('Could not process your recording. Please try again.');
        resetRecorderState();
      }
    };

    state.isRecording = true;
    state.recordStartTime = Date.now();
    els.micFallbackBox.classList.add('hidden');
    els.recordBtn.textContent = 'Stop Recording';
    els.recordBtn.classList.add('is-recording');
    els.recordStatusText.textContent = 'Recording live...';

    recorder.start();
    drawWaveformFrame();

    state.recordInterval = setInterval(() => {
      const elapsed = Date.now() - state.recordStartTime;
      const clamped = Math.min(elapsed, MAX_RECORD_MS);
      els.recordProgressFill.style.width = `${(clamped / MAX_RECORD_MS) * 100}%`;
      els.recordTimerText.textContent = `${(clamped / 1000).toFixed(1)}s / 4.0s`;
      if (elapsed >= MAX_RECORD_MS && state.mediaRecorder?.state === 'recording') {
        state.mediaRecorder.stop();
      }
    }, 50);
  } catch {
    stopRecordingHardware();
    els.micFallbackMsg.textContent =
      'Microphone permission was denied or no mic was found. Allow mic access or generate a sample sound clip.';
    els.micFallbackBox.classList.remove('hidden');
  }
}

function stopRecording() {
  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
  }
}

function showRecordedReadyUI(durationMs) {
  els.recordProgressFill.style.width = `${Math.min(100, (durationMs / MAX_RECORD_MS) * 100)}%`;
  els.recordTimerText.textContent = `${(durationMs / 1000).toFixed(1)}s recorded`;
  els.recordStatusText.textContent = 'Sound ready! Preview or send it.';
  els.recordBtn.classList.add('hidden');
  els.recordPreviewActions.classList.remove('hidden');
}

function createSyntheticWavDataUrl(seedWord = 'sound') {
  const sampleRate = 16000;
  const durationSec = 1.6;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  function writeStr(offset, str) {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let hash = 7;
  for (let i = 0; i < seedWord.length; i += 1) {
    hash = (hash * 31 + seedWord.charCodeAt(i)) & 0xffff;
  }
  const baseFreq = 220 + (hash % 360);
  const modRate = 4 + (hash % 9);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const env = Math.sin(Math.min(1, t / 0.12) * (Math.PI / 2)) * Math.max(0, 1 - t / durationSec);
    const freq = baseFreq + Math.sin(2 * Math.PI * modRate * t) * 95 + t * 140;
    const sample =
      (Math.sin(2 * Math.PI * freq * t) * 0.65 +
        Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.25) *
      env;
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 28000, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function stopActiveAudio() {
  if (state.audioProgressRaf) {
    cancelAnimationFrame(state.audioProgressRaf);
    state.audioProgressRaf = 0;
  }
  if (state.activeAudio) {
    state.activeAudio.pause();
    state.activeAudio.currentTime = 0;
    state.activeAudio = null;
  }
  els.guessAudioProgress.style.width = '0%';
  els.guessAudioLabel.textContent = 'Play Sound';
}

function playDataUrl(dataUrl, { trackGuessBar = false } = {}) {
  if (!dataUrl) return;
  stopActiveAudio();
  const audio = new Audio(dataUrl);
  state.activeAudio = audio;

  if (trackGuessBar) {
    els.guessAudioLabel.textContent = 'Playing...';
    const tick = () => {
      if (!state.activeAudio || state.activeAudio !== audio) return;
      if (audio.duration && Number.isFinite(audio.duration)) {
        const pct = Math.min(100, (audio.currentTime / audio.duration) * 100);
        els.guessAudioProgress.style.width = `${pct}%`;
      }
      if (!audio.paused && !audio.ended) {
        state.audioProgressRaf = requestAnimationFrame(tick);
      }
    };
    audio.onplay = () => {
      state.audioProgressRaf = requestAnimationFrame(tick);
    };
    audio.onended = () => {
      els.guessAudioProgress.style.width = '100%';
      els.guessAudioLabel.textContent = 'Replay Sound';
      setTimeout(() => {
        if (state.activeAudio === audio) {
          els.guessAudioProgress.style.width = '0%';
        }
      }, 400);
    };
  }

  audio.play().catch(() => {
    showBanner('Tap again to play audio on this device.', { isError: false });
  });
}

// Firestore Subscription Lifecycle (strictly gated on auth!)
function detachRoomListeners() {
  state.unsubs.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore cleanup error
    }
  });
  state.unsubs = [];
  if (state.secretUnsub) {
    try {
      state.secretUnsub();
    } catch {
      // ignore cleanup error
    }
    state.secretUnsub = null;
  }
  state.secretWatchedRound = '';
}

function leaveRoom() {
  detachRoomListeners();
  resetRecorderState();
  if (state.autoRevealTimer) {
    clearTimeout(state.autoRevealTimer);
    state.autoRevealTimer = 0;
  }
  state.mode = 'idle';
  state.roomCode = null;
  state.room = null;
  state.players = [];
  state.rounds = [];
  state.guesses = [];
  state.secretWord = '';
  state.usedCategories = [];
  state.lastRenderedRoundKey = '';
  state.pendingGuessWord = '';
  state.isSubmittingGuess = false;
  state.autoRevealTriggeredKey = '';
  state.initializingRoundKey = '';
  state.isInitializingRound = false;
  state.inviteRoomCode = '';
  state.autoRejoinAttempted = false;
  setRoomQueryParam('');
  applyEntryInviteMode('');
  clearBanner();
  updateTopbar();
  showView('entry');
}

function syncSecretSubscription(retryCount = 0) {
  if (state.mode !== 'online' || !state.user || !state.roomCode || !state.room) return;
  if (state.isInitializingRound) return;

  const uid = state.user.uid;
  const gameNum = state.room.gameNumber || 1;
  const roundNum = state.room.roundNumber || 0;
  const secretDocId = `g${gameNum}_r${roundNum}`;
  const activeRound = getCurrentRoundDoc();
  const canSeeSecret =
    roundNum > 0 &&
    uid === state.room.soundMakerUid &&
    Boolean(activeRound) &&
    (state.room.status === 'recording' || state.room.status === 'guessing');

  if (!canSeeSecret) {
    if (state.secretUnsub) {
      state.secretUnsub();
      state.secretUnsub = null;
      state.secretWatchedRound = '';
    }
    state.secretWord = '';
    return;
  }

  if (state.secretWatchedRound === secretDocId && state.secretUnsub) return;

  if (state.secretUnsub) {
    state.secretUnsub();
    state.secretUnsub = null;
  }
  state.secretWatchedRound = secretDocId;

  const secretPath = `rooms/${state.roomCode}/secrets/${secretDocId}`;
  state.secretUnsub = onSnapshot(
    doc(db, 'rooms', state.roomCode, 'secrets', secretDocId),
    (snap) => {
      if (snap.exists()) {
        state.secretWord = snap.data().targetWord || '';
        clearBanner();
        renderActiveRoom();
      }
    },
    (err) => {
      state.secretWatchedRound = '';
      if (state.secretUnsub) {
        state.secretUnsub();
        state.secretUnsub = null;
      }
      if (retryCount < 2 && state.mode === 'online' && state.room?.roundNumber === roundNum) {
        setTimeout(() => syncSecretSubscription(retryCount + 1), 650);
        return;
      }
      try {
        handleFirestoreError(err, OperationType.GET, secretPath);
      } catch {
        showBanner('Could not load the secret prompt for this round.');
      }
    }
  );
}

function attachOnlineRoomListeners(roomCode) {
  detachRoomListeners();
  if (!state.user || !db) return;

  const roomPath = `rooms/${roomCode}`;
  const unsubRoom = onSnapshot(
    doc(db, 'rooms', roomCode),
    (snap) => {
      if (!snap.exists()) {
        leaveRoom();
        showBanner('This room is no longer available.', { isError: false });
        return;
      }
      const roomData = snap.data();
      if (isRoomExpired(roomData)) {
        leaveRoom();
        showBanner('This room expired after 2 hours of inactivity. Start a new room to play!', {
          isError: false,
        });
        return;
      }
      state.room = roomData;
      ensureMakerRoundInitialized();
      syncSecretSubscription();
      renderActiveRoom();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, roomPath);
      } catch {
        showBanner('Lost connection to the room.');
      }
    }
  );

  const playersPath = `rooms/${roomCode}/players`;
  const unsubPlayers = onSnapshot(
    collection(db, 'rooms', roomCode, 'players'),
    (snap) => {
      state.players = snap.docs
        .map((d) => d.data())
        .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
      renderActiveRoom();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, playersPath);
      } catch {
        showBanner('Could not sync players in this room.');
      }
    }
  );

  const roundsPath = `rooms/${roomCode}/rounds`;
  const unsubRounds = onSnapshot(
    collection(db, 'rooms', roomCode, 'rounds'),
    (snap) => {
      state.rounds = snap.docs.map((d) => d.data());
      ensureMakerRoundInitialized();
      syncSecretSubscription();
      renderActiveRoom();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, roundsPath);
      } catch {
        showBanner('Could not sync rounds in this room.');
      }
    }
  );

  const guessesPath = `rooms/${roomCode}/guesses`;
  const unsubGuesses = onSnapshot(
    collection(db, 'rooms', roomCode, 'guesses'),
    (snap) => {
      state.guesses = snap.docs.map((d) => d.data());
      renderActiveRoom();
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, guessesPath);
      } catch {
        showBanner('Could not sync guesses in this room.');
      }
    }
  );

  state.unsubs = [unsubRoom, unsubPlayers, unsubRounds, unsubGuesses];
}

// Nickname-only Anonymous Auth (with fallback to Google Sign-In if Anonymous isn't enabled yet)
async function requireOnlineSignIn() {
  if (!isFirebaseConfigured || !auth) {
    showBanner('Online rooms are not configured yet. Try Local Demo Mode below!', { isError: false });
    return null;
  }
  if (auth.currentUser) {
    state.user = auth.currentUser;
    return auth.currentUser;
  }
  try {
    const user = await ensureAnonymousSignIn();
    state.user = user;
    return user;
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/admin-restricted-operation' || code === 'auth/operation-not-allowed') {
      if (isEmbeddedPreview()) {
        showBanner('Enable Anonymous sign-in in Firebase Console, or open in a full browser tab to sign in with Google.', {
          isError: false,
          openInBrowser: true,
        });
        return null;
      }
      try {
        const user = await ensureGoogleSignIn();
        state.user = user;
        return user;
      } catch (googleErr) {
        if (POPUP_FALLBACK_CODES.has(googleErr?.code || '')) {
          showBanner('Your browser blocked the sign-in popup. Open in a full browser tab to continue.', {
            isError: false,
            openInBrowser: true,
          });
        } else {
          showBanner('Enable Anonymous sign-in in Firebase Console for instant nickname-only play, or try signing in again.');
        }
        return null;
      }
    }
    showBanner('Could not connect to the game server right now. Please try again.');
    return null;
  }
}

// Online Actions
async function hostOnlineRoom() {
  clearBanner();
  const nickname = getNicknameOrDefault();
  if (!nickname) {
    showBanner('Enter a nickname first to host a room.', { isError: false });
    els.nicknameInput.focus();
    return;
  }

  const user = await requireOnlineSignIn();
  if (!user) return;

  els.nicknameInput.value = nickname;
  els.hostRoomBtn.disabled = true;

  try {
    let roomCode = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateRoomCode();
      const existing = await getDoc(doc(db, 'rooms', candidate));
      if (!existing.exists()) {
        roomCode = candidate;
        break;
      }
    }
    if (!roomCode) {
      throw new Error('Could not allocate a fresh room code');
    }

    const now = Date.now();
    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', roomCode), {
      roomCode,
      hostUid: user.uid,
      status: 'lobby',
      gameNumber: 1,
      roundNumber: 0,
      totalRounds: state.selectedRounds,
      playerUids: [user.uid],
      soundMakerUid: '',
      soundMakerName: '',
      createdAt: now,
      updatedAt: now,
      expiresAt: makeRoomExpiresAt(now),
    });
    batch.set(doc(db, 'rooms', roomCode, 'players', user.uid), {
      uid: user.uid,
      nickname,
      avatarColor: pickAvatarColor(user.uid),
      isHost: true,
      joinedAt: now,
      expiresAt: makeSubdocExpiresAt(now),
    });
    await batch.commit();

    state.mode = 'online';
    state.roomCode = roomCode;
    state.usedCategories = [];
    setRoomQueryParam(roomCode);
    updateTopbar();
    attachOnlineRoomListeners(roomCode);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.CREATE, 'rooms');
    } catch {
      showBanner('Could not create the room. Please try again.');
    }
  } finally {
    els.hostRoomBtn.disabled = false;
  }
}

async function joinOnlineRoom(rawCode) {
  clearBanner();
  const nickname = getNicknameOrDefault();
  if (!nickname) {
    showBanner('Enter a nickname first to join a room.', { isError: false });
    els.nicknameInput.focus();
    return;
  }

  const roomCode = String(rawCode || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  if (roomCode.length !== 4) {
    showBanner('Enter a 4-letter room code to join.');
    els.joinCodeInput.focus();
    return;
  }

  const user = await requireOnlineSignIn();
  if (!user) return;

  els.nicknameInput.value = nickname;
  els.joinRoomBtn.disabled = true;

  try {
    const roomRef = doc(db, 'rooms', roomCode);
    const roomSnap = await getDoc(roomRef);
    if (!roomSnap.exists()) {
      showBanner(`Room "${roomCode}" was not found. Double-check the 4 letters.`);
      return;
    }

    const roomData = roomSnap.data();
    if (isRoomExpired(roomData)) {
      showBanner(`Room "${roomCode}" expired after 2 hours of inactivity. Start a new room to play!`);
      return;
    }

    const alreadyIn = Array.isArray(roomData.playerUids) && roomData.playerUids.includes(user.uid);
    if (!alreadyIn && roomData.status === 'finished') {
      showBanner('That game has already wrapped up. Ask the host to start a new room!');
      return;
    }
    if (!alreadyIn && (roomData.playerUids?.length || 0) >= 12) {
      showBanner('That room is full (12 players max).');
      return;
    }

    const now = Date.now();
    const playerRef = doc(db, 'rooms', roomCode, 'players', user.uid);
    if (!alreadyIn) {
      const batch = writeBatch(db);
      batch.update(roomRef, {
        playerUids: arrayUnion(user.uid),
        updatedAt: now,
        expiresAt: makeRoomExpiresAt(now),
      });
      batch.set(playerRef, {
        uid: user.uid,
        nickname,
        avatarColor: pickAvatarColor(user.uid),
        isHost: roomData.hostUid === user.uid,
        joinedAt: now,
        expiresAt: makeSubdocExpiresAt(now),
      });
      await batch.commit();
    } else {
      const pSnap = await getDoc(playerRef);
      if (pSnap.exists()) {
        await updateDoc(playerRef, { nickname });
      }
    }

    state.mode = 'online';
    state.roomCode = roomCode;
    setRoomQueryParam(roomCode);
    updateTopbar();
    attachOnlineRoomListeners(roomCode);
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, `rooms/${roomCode}`);
    } catch {
      showBanner('Could not join that room. Please try again.');
    }
  } finally {
    els.joinRoomBtn.disabled = false;
  }
}

async function tryAutoRejoinInvitedRoom(roomCode, user) {
  if (!isFirebaseConfigured || !db || !user || !roomCode || state.mode !== 'idle') return;
  state.autoRejoinAttempted = true;
  try {
    const roomSnap = await getDoc(doc(db, 'rooms', roomCode));
    if (!roomSnap.exists()) return;
    const roomData = roomSnap.data();
    if (isRoomExpired(roomData)) {
      state.inviteRoomCode = '';
      setRoomQueryParam('');
      applyEntryInviteMode('');
      showBanner(`Room "${roomCode}" expired after 2 hours of inactivity. Start a new room to play!`, {
        isError: false,
      });
      return;
    }
    const isHostOrMember =
      roomData.hostUid === user.uid ||
      (Array.isArray(roomData.playerUids) && roomData.playerUids.includes(user.uid));
    if (!isHostOrMember) return;

    state.mode = 'online';
    state.roomCode = roomCode;
    updateTopbar();
    attachOnlineRoomListeners(roomCode);
  } catch {
    // Stay on the invite join screen if lookup fails
  }
}

async function startOrAdvanceRound() {
  clearBanner();
  if (!state.room) return;
  const startingStatus = state.room.status;
  const startingRound = state.room.roundNumber || 0;
  const gameNum = state.room.gameNumber || 1;
  const nextRound = startingRound + 1;
  const finishedRoundDocId = startingRound > 0 ? `g${gameNum}_r${startingRound}` : '';

  els.startGameBtn.disabled = true;
  els.nextRoundBtn.disabled = true;

  if (nextRound > (state.room.totalRounds || state.selectedRounds)) {
    const now = Date.now();
    if (state.mode === 'demo') {
      const activeR = getCurrentRoundDoc();
      if (activeR) {
        activeR.audioDataUrl = '';
        activeR.audioMimeType = '';
        activeR.audioDurationMs = 0;
        activeR.updatedAt = now;
      }
      state.room.status = 'finished';
      els.startGameBtn.disabled = false;
      els.nextRoundBtn.disabled = false;
      renderActiveRoom();
      return;
    }
    try {
      const batch = writeBatch(db);
      if (finishedRoundDocId) {
        batch.update(doc(db, 'rooms', state.roomCode, 'rounds', finishedRoundDocId), {
          audioDataUrl: '',
          audioMimeType: '',
          audioDurationMs: 0,
          updatedAt: now,
        });
      }
      batch.update(doc(db, 'rooms', state.roomCode), {
        status: 'finished',
        updatedAt: now,
        expiresAt: makeRoomExpiresAt(now),
      });
      await batch.commit();
    } catch (err) {
      if (state.room?.status === startingStatus && (state.room?.roundNumber || 0) === startingRound) {
        try {
          handleFirestoreError(err, OperationType.UPDATE, `rooms/${state.roomCode}`);
        } catch {
          showBanner('Could not finish game.');
        }
      }
    } finally {
      els.startGameBtn.disabled = false;
      els.nextRoundBtn.disabled = false;
    }
    return;
  }

  const orderedUids =
    Array.isArray(state.room.playerUids) && state.room.playerUids.length > 0
      ? state.room.playerUids
      : state.players.map((p) => p.uid);
  const makerUid =
    state.mode === 'demo'
      ? nextRound % 2 === 1
        ? 'demo_you'
        : state.players[1].uid
      : orderedUids[(nextRound - 1) % orderedUids.length];
  let makerObj = state.players.find((p) => p.uid === makerUid);
  let makerName = makerObj?.nickname || '';
  if (!makerName && state.mode === 'online') {
    try {
      const pSnap = await getDoc(doc(db, 'rooms', state.roomCode, 'players', makerUid));
      if (pSnap.exists()) {
        makerName = pSnap.data().nickname || '';
      }
    } catch {
      // ignore fallback error
    }
  }
  makerName = makerName || 'Sound Maker';

  if (state.mode === 'demo') {
    const prevR = getCurrentRoundDoc();
    if (prevR) {
      prevR.audioDataUrl = '';
      prevR.audioMimeType = '';
      prevR.audioDurationMs = 0;
    }
    const syncedUsedCategories = state.rounds
      .filter((r) => r.promptCategory)
      .map((r) => r.promptCategory);
    const pack = pickPromptPack([...new Set([...state.usedCategories, ...syncedUsedCategories])]);
    state.usedCategories.push(pack.category);
    const totalRounds = startingRound === 0 ? state.selectedRounds : state.room.totalRounds;
    const now = Date.now();
    const newRoundDoc = {
      gameNumber: gameNum,
      roundNumber: nextRound,
      soundMakerUid: makerUid,
      soundMakerName: makerName,
      promptCategory: pack.category,
      promptWords: pack.words,
      audioDataUrl: '',
      audioMimeType: '',
      audioDurationMs: 0,
      revealedWord: '',
      createdAt: now,
      updatedAt: now,
    };

    state.secretWord = pack.targetWord;
    state.rounds.push(newRoundDoc);
    state.room = {
      ...state.room,
      status: 'recording',
      gameNumber: gameNum,
      roundNumber: nextRound,
      totalRounds,
      soundMakerUid: makerUid,
      soundMakerName: makerName,
      updatedAt: now,
    };
    els.startGameBtn.disabled = false;
    els.nextRoundBtn.disabled = false;
    resetRecorderState();
    renderActiveRoom();

    if (makerUid !== 'demo_you') {
      setTimeout(() => {
        if (state.mode !== 'demo' || state.room?.roundNumber !== nextRound || state.room?.status !== 'recording') {
          return;
        }
        const activeR = getCurrentRoundDoc();
        if (activeR) {
          activeR.audioDataUrl = createSyntheticWavDataUrl(pack.targetWord);
          activeR.audioMimeType = 'audio/wav';
          activeR.audioDurationMs = 1600;
          activeR.updatedAt = Date.now();
        }
        state.room = {
          ...state.room,
          status: 'guessing',
          updatedAt: Date.now(),
        };
        const otherBot = state.players.find((p) => p.uid !== makerUid && p.uid !== 'demo_you');
        if (otherBot) {
          const botWord =
            Math.random() < 0.65
              ? pack.targetWord
              : pack.words[Math.floor(Math.random() * pack.words.length)];
          state.guesses.push({
            uid: otherBot.uid,
            nickname: otherBot.nickname,
            gameNumber: gameNum,
            roundNumber: nextRound,
            word: botWord,
            submittedAt: Date.now(),
          });
        }
        renderActiveRoom();
      }, 1500);
    }
    return;
  }

  const totalRounds = startingRound === 0 ? state.selectedRounds : state.room.totalRounds;
  const now = Date.now();

  try {
    const roomUpdate = {
      status: 'recording',
      roundNumber: nextRound,
      soundMakerUid: makerUid,
      soundMakerName: makerName,
      updatedAt: now,
      expiresAt: makeRoomExpiresAt(now),
    };
    if (startingRound === 0) {
      roomUpdate.totalRounds = totalRounds;
      await updateDoc(doc(db, 'rooms', state.roomCode), roomUpdate);
    } else {
      const batch = writeBatch(db);
      batch.update(doc(db, 'rooms', state.roomCode, 'rounds', finishedRoundDocId), {
        audioDataUrl: '',
        audioMimeType: '',
        audioDurationMs: 0,
        updatedAt: now,
      });
      batch.update(doc(db, 'rooms', state.roomCode), roomUpdate);
      await batch.commit();
    }
  } catch (err) {
    if (state.room?.status === startingStatus && (state.room?.roundNumber || 0) === startingRound) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `rooms/${state.roomCode}`);
      } catch {
        showBanner('Could not start the round. Please try again.');
      }
    }
  } finally {
    els.startGameBtn.disabled = false;
    els.nextRoundBtn.disabled = false;
  }
}

async function ensureMakerRoundInitialized() {
  if (state.mode !== 'online' || !state.user || !state.roomCode || !state.room) return;
  const room = state.room;
  if (room.status !== 'recording' || room.roundNumber < 1) return;
  if (state.user.uid !== room.soundMakerUid) return;
  if (getCurrentRoundDoc()) return;

  const gameNum = room.gameNumber || 1;
  const roundNum = room.roundNumber;
  const roundDocId = `g${gameNum}_r${roundNum}`;
  if (state.initializingRoundKey === roundDocId) return;
  state.initializingRoundKey = roundDocId;
  state.isInitializingRound = true;

  try {
    const existingRound = await getDoc(doc(db, 'rooms', state.roomCode, 'rounds', roundDocId));
    if (existingRound.exists()) {
      state.isInitializingRound = false;
      syncSecretSubscription();
      return;
    }

    const syncedUsedCategories = state.rounds
      .filter((r) => r.promptCategory)
      .map((r) => r.promptCategory);
    const pack = pickPromptPack([...new Set([...state.usedCategories, ...syncedUsedCategories])]);
    state.usedCategories.push(pack.category);
    const now = Date.now();

    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', state.roomCode, 'rounds', roundDocId), {
      gameNumber: gameNum,
      roundNumber: roundNum,
      soundMakerUid: room.soundMakerUid,
      soundMakerName: room.soundMakerName || 'Sound Maker',
      promptCategory: pack.category,
      promptWords: pack.words,
      audioDataUrl: '',
      audioMimeType: '',
      audioDurationMs: 0,
      revealedWord: '',
      createdAt: now,
      updatedAt: now,
      expiresAt: makeSubdocExpiresAt(now),
    });
    batch.set(doc(db, 'rooms', state.roomCode, 'secrets', roundDocId), {
      gameNumber: gameNum,
      roundNumber: roundNum,
      soundMakerUid: room.soundMakerUid,
      targetWord: pack.targetWord,
      createdAt: now,
      expiresAt: makeSubdocExpiresAt(now),
    });
    await batch.commit();
    state.secretWord = pack.targetWord;
  } catch (err) {
    state.initializingRoundKey = '';
    if (!getCurrentRoundDoc() && state.room?.status === 'recording') {
      try {
        handleFirestoreError(err, OperationType.CREATE, `rooms/${state.roomCode}/rounds/${roundDocId}`);
      } catch {
        showBanner('Could not draw your prompt for this round. Please refresh.');
      }
    }
  } finally {
    state.isInitializingRound = false;
    syncSecretSubscription();
    renderActiveRoom();
  }
}

async function submitRecordedSound() {
  clearBanner();
  if (!state.recordedDataUrl || !state.room) return;
  els.sendSoundBtn.disabled = true;

  const gameNum = state.room.gameNumber || 1;
  const roundNum = state.room.roundNumber;
  const roundDocId = `g${gameNum}_r${roundNum}`;
  const now = Date.now();
  const durationMs = Math.min(5000, Math.max(200, Math.round(state.recordedDurationMs || 1500)));

  if (state.mode === 'demo') {
    const activeR = getCurrentRoundDoc();
    if (activeR) {
      activeR.audioDataUrl = state.recordedDataUrl;
      activeR.audioMimeType = state.recordedMimeType || 'audio/webm';
      activeR.audioDurationMs = durationMs;
      activeR.updatedAt = now;
    }
    state.room = {
      ...state.room,
      status: 'guessing',
      updatedAt: now,
    };
    renderActiveRoom();

    const words = activeR?.promptWords || [];
    const target = state.secretWord;
    const bots = state.players.filter((p) => p.uid !== 'demo_you');
    bots.forEach((bot, idx) => {
      setTimeout(() => {
        if (state.mode !== 'demo' || state.room?.roundNumber !== roundNum || state.room?.status !== 'guessing') {
          return;
        }
        const pickRight = Math.random() < 0.7;
        const word = pickRight ? target : words[Math.floor(Math.random() * words.length)];
        state.guesses.push({
          uid: bot.uid,
          nickname: bot.nickname,
          gameNumber: gameNum,
          roundNumber: roundNum,
          word,
          submittedAt: Date.now(),
        });
        renderActiveRoom();
      }, 900 + idx * 800);
    });
    els.sendSoundBtn.disabled = false;
    return;
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'rooms', state.roomCode, 'rounds', roundDocId), {
      audioDataUrl: state.recordedDataUrl,
      audioMimeType: state.recordedMimeType || 'audio/webm',
      audioDurationMs: durationMs,
      updatedAt: now,
    });
    batch.update(doc(db, 'rooms', state.roomCode), {
      status: 'guessing',
      updatedAt: now,
      expiresAt: makeRoomExpiresAt(now),
    });
    await batch.commit();
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, `rooms/${state.roomCode}/rounds/${roundDocId}`);
    } catch {
      showBanner('Could not upload your sound clip. Please try recording a shorter clip.');
    }
  } finally {
    els.sendSoundBtn.disabled = false;
  }
}

async function submitGuess(word) {
  clearBanner();
  if (!state.room || state.room.status !== 'guessing' || state.isSubmittingGuess) return;
  const uid = getCurrentUid();
  if (!uid || uid === state.room.soundMakerUid) return;

  const gameNum = state.room.gameNumber || 1;
  const roundNum = state.room.roundNumber;
  const alreadyGuessed = state.guesses.some(
    (g) => g.gameNumber === gameNum && g.roundNumber === roundNum && g.uid === uid
  );
  if (alreadyGuessed) return;

  const me = state.players.find((p) => p.uid === uid);
  const nickname = me?.nickname || getNicknameOrDefault() || 'Player';
  const now = Date.now();

  if (state.mode === 'demo') {
    state.pendingGuessWord = '';
    state.guesses.push({
      uid,
      nickname,
      gameNumber: gameNum,
      roundNumber: roundNum,
      word,
      submittedAt: now,
    });
    renderActiveRoom();
    const eligibleCount = state.players.filter((p) => p.uid !== state.room.soundMakerUid).length;
    const confirmedCount = state.guesses.filter(
      (g) => g.gameNumber === gameNum && g.roundNumber === roundNum && g.uid !== state.room.soundMakerUid
    ).length;
    if (eligibleCount > 0 && confirmedCount >= eligibleCount) {
      state.autoRevealTimer = setTimeout(() => {
        if (state.mode === 'demo' && state.room?.roundNumber === roundNum && state.room?.status === 'guessing') {
          revealCurrentRound();
        }
      }, 550);
    }
    return;
  }

  state.isSubmittingGuess = true;
  renderActiveRoom();
  const guessId = `g${gameNum}_r${roundNum}_${uid}`;
  try {
    await setDoc(doc(db, 'rooms', state.roomCode, 'guesses', guessId), {
      uid,
      nickname,
      gameNumber: gameNum,
      roundNumber: roundNum,
      word,
      submittedAt: now,
      expiresAt: makeSubdocExpiresAt(now),
    });
    state.pendingGuessWord = '';
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.CREATE, `rooms/${state.roomCode}/guesses/${guessId}`);
    } catch {
      showBanner('Could not lock in your guess. Please try again.');
    }
  } finally {
    state.isSubmittingGuess = false;
    renderActiveRoom();
  }
}

async function revealCurrentRound() {
  clearBanner();
  if (!state.room || state.room.status !== 'guessing') return;
  const gameNum = state.room.gameNumber || 1;
  const roundNum = state.room.roundNumber;
  const roundDocId = `g${gameNum}_r${roundNum}`;
  let targetWord = state.secretWord;

  if (state.mode === 'online' && !targetWord) {
    try {
      const secretSnap = await getDoc(
        doc(db, 'rooms', state.roomCode, 'secrets', roundDocId)
      );
      if (secretSnap.exists()) {
        targetWord = secretSnap.data().targetWord || '';
        state.secretWord = targetWord;
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.GET, `rooms/${state.roomCode}/secrets/${roundDocId}`);
      } catch {
        showBanner('Could not read the round secret word.');
        return;
      }
    }
  }

  if (!targetWord) {
    els.revealRoundBtn.disabled = false;
    els.revealRoundBtn.textContent = 'Reveal Secret Word';
    showBanner('Secret word is still syncing—try revealing again in a moment.');
    return;
  }

  const now = Date.now();

  if (state.mode === 'demo') {
    const activeR = getCurrentRoundDoc();
    if (activeR) {
      activeR.revealedWord = targetWord;
      activeR.updatedAt = now;
    }
    state.room = {
      ...state.room,
      status: 'reveal',
      updatedAt: now,
    };
    renderActiveRoom();
    return;
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'rooms', state.roomCode, 'rounds', roundDocId), {
      revealedWord: targetWord,
      updatedAt: now,
    });
    batch.update(doc(db, 'rooms', state.roomCode), {
      status: 'reveal',
      updatedAt: now,
      expiresAt: makeRoomExpiresAt(now),
    });
    await batch.commit();
  } catch (err) {
    els.revealRoundBtn.disabled = false;
    els.revealRoundBtn.textContent = 'Reveal Secret Word';
    try {
      handleFirestoreError(err, OperationType.WRITE, `rooms/${state.roomCode}/rounds/${roundDocId}`);
    } catch {
      showBanner('Could not reveal the round. Please try again.');
    }
  }
}

async function resetRoomToLobby() {
  clearBanner();
  if (!state.room) return;
  const nextGame = (state.room.gameNumber || 1) + 1;
  const now = Date.now();
  state.usedCategories = [];
  state.secretWord = '';

  if (state.mode === 'demo') {
    state.room = {
      ...state.room,
      status: 'lobby',
      gameNumber: nextGame,
      roundNumber: 0,
      soundMakerUid: '',
      soundMakerName: '',
      updatedAt: now,
    };
    renderActiveRoom();
    return;
  }

  try {
    await updateDoc(doc(db, 'rooms', state.roomCode), {
      status: 'lobby',
      gameNumber: nextGame,
      roundNumber: 0,
      soundMakerUid: '',
      soundMakerName: '',
      updatedAt: now,
      expiresAt: makeRoomExpiresAt(now),
    });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.UPDATE, `rooms/${state.roomCode}`);
    } catch {
      showBanner('Could not reset room for a new game.');
    }
  }
}

// Local Demo Mode (Offline / Zero-Credentials Fallback)
function startLocalDemo() {
  clearBanner();
  detachRoomListeners();
  resetRecorderState();
  const nickname = getNicknameOrDefault() || 'You';
  els.nicknameInput.value = nickname;
  const now = Date.now();

  state.mode = 'demo';
  state.roomCode = 'DEMO';
  state.usedCategories = [];
  state.rounds = [];
  state.guesses = [];
  state.secretWord = '';
  state.selectedRounds = 3;
  els.roundOptBtns.forEach((b) => {
    b.classList.toggle('is-active', Number(b.dataset.rounds) === 3);
  });

  state.players = [
    {
      uid: 'demo_you',
      nickname,
      avatarColor: pickAvatarColor('demo_you'),
      isHost: true,
      joinedAt: now,
    },
    {
      uid: 'demo_maya',
      nickname: 'Maya (Bot)',
      avatarColor: '#189664',
      isHost: false,
      joinedAt: now + 1,
    },
    {
      uid: 'demo_sam',
      nickname: 'Sam (Bot)',
      avatarColor: '#2563EB',
      isHost: false,
      joinedAt: now + 2,
    },
  ];
  state.room = {
    roomCode: 'DEMO',
    hostUid: 'demo_you',
    status: 'lobby',
    gameNumber: 1,
    roundNumber: 0,
    totalRounds: 3,
    playerUids: ['demo_you', 'demo_maya', 'demo_sam'],
    soundMakerUid: '',
    soundMakerName: '',
    createdAt: now,
    updatedAt: now,
  };

  updateTopbar();
  renderActiveRoom();
}

// Rendering
function renderScoreboard(targetEl, scoreMap, roundDeltaMap = null) {
  targetEl.replaceChildren();
  const sorted = [...state.players].sort(
    (a, b) => (scoreMap.get(b.uid) || 0) - (scoreMap.get(a.uid) || 0)
  );
  const topScore = scoreMap.get(sorted[0]?.uid) || 0;

  sorted.forEach((p, idx) => {
    const pScore = scoreMap.get(p.uid) || 0;
    const li = document.createElement('li');
    li.className = `score-row${idx === 0 && topScore > 0 ? ' is-leader' : ''}`;

    const left = document.createElement('div');
    left.className = 'score-left';

    const rank = document.createElement('span');
    rank.className = 'rank-num';
    rank.textContent = `#${idx + 1}`;

    const dot = document.createElement('span');
    dot.className = 'avatar-dot';
    dot.style.background = p.avatarColor || '#E84A27';
    dot.textContent = (p.nickname || '?').slice(0, 1).toUpperCase();

    const name = document.createElement('span');
    name.className = 'player-name';
    name.textContent = p.nickname;

    left.append(rank, dot, name);

    const right = document.createElement('div');
    right.style.display = 'flex';
    right.style.alignItems = 'center';
    right.style.gap = '8px';

    if (roundDeltaMap && roundDeltaMap.get(p.uid)) {
      const delta = document.createElement('span');
      delta.className = 'points-pill is-plus';
      delta.textContent = `+${roundDeltaMap.get(p.uid)}`;
      right.appendChild(delta);
    }

    const score = document.createElement('span');
    score.className = 'score-val';
    score.textContent = `${pScore}`;
    right.appendChild(score);

    li.append(left, right);
    targetEl.appendChild(li);
  });
}

function renderActiveRoom() {
  const room = state.room;
  const uid = getCurrentUid();
  if (!room || !uid) return;

  const isHost = room.hostUid === uid;
  const isMaker = room.soundMakerUid === uid;
  const gameNum = room.gameNumber || 1;
  const activeRound = getCurrentRoundDoc();
  const roundKey = `${gameNum}_${room.status}_${room.roundNumber}`;

  if (state.lastRenderedRoundKey !== roundKey) {
    stopActiveAudio();
    if (state.autoRevealTimer) {
      clearTimeout(state.autoRevealTimer);
      state.autoRevealTimer = 0;
    }
    state.pendingGuessWord = '';
    state.isSubmittingGuess = false;
    if (room.status === 'recording') {
      resetRecorderState();
    }
    state.lastRenderedRoundKey = roundKey;
  }

  updateTopbar();

  if (room.status === 'lobby') {
    showView('lobby');
    els.lobbyRoomCode.textContent = room.roomCode;
    els.lobbyPlayerCount.textContent = String(state.players.length);
    els.hostShareActions.classList.toggle('hidden', !isHost || state.mode !== 'online');

    els.lobbyPlayerList.replaceChildren();
    state.players.forEach((p) => {
      const li = document.createElement('li');
      li.className = 'player-item';

      const dot = document.createElement('span');
      dot.className = 'avatar-dot';
      dot.style.background = p.avatarColor || '#E84A27';
      dot.textContent = (p.nickname || '?').slice(0, 1).toUpperCase();

      const name = document.createElement('span');
      name.className = 'player-name';
      name.textContent = p.uid === uid ? `${p.nickname} (You)` : p.nickname;

      li.append(dot, name);
      if (p.isHost) {
        const badge = document.createElement('span');
        badge.className = 'badge-tag is-host';
        badge.textContent = 'Host';
        li.appendChild(badge);
      }
      els.lobbyPlayerList.appendChild(li);
    });

    els.hostLobbyControls.classList.toggle('hidden', !isHost);
    els.guestLobbyWaiting.classList.toggle('hidden', isHost);
    return;
  }

  if (room.status === 'recording') {
    showView('recording');
    els.recRoundTag.textContent = `Round ${room.roundNumber} of ${room.totalRounds}`;
    els.recCategoryTag.textContent = activeRound?.promptCategory || 'Loading prompt...';

    els.makerRecordPanel.classList.toggle('hidden', !isMaker);
    els.guesserWaitPanel.classList.toggle('hidden', isMaker);

    const words = activeRound?.promptWords || [];
    if (isMaker) {
      els.recordBtn.disabled = !activeRound;
      els.makerWordList.replaceChildren();
      if (!activeRound) {
        const loading = document.createElement('li');
        loading.className = 'word-row';
        loading.textContent = 'Drawing your secret word...';
        els.makerWordList.appendChild(loading);
      } else {
        words.forEach((word) => {
          const li = document.createElement('li');
          const isSecret = Boolean(state.secretWord && word === state.secretWord);
          li.className = `word-row${isSecret ? ' is-secret' : ''}`;
          const span = document.createElement('span');
          span.textContent = word;
          li.appendChild(span);
          if (isSecret) {
            const pill = document.createElement('span');
            pill.className = 'secret-pill';
            pill.textContent = 'Make this sound';
            li.appendChild(pill);
          }
          els.makerWordList.appendChild(li);
        });
      }
    } else {
      els.waitMakerHeadline.textContent = activeRound
        ? `${room.soundMakerName} is making a sound...`
        : `${room.soundMakerName} is drawing a secret word...`;
      els.waitWordList.replaceChildren();
      words.forEach((word) => {
        const li = document.createElement('li');
        li.className = 'word-row';
        li.textContent = word;
        els.waitWordList.appendChild(li);
      });
    }
    return;
  }

  if (room.status === 'guessing') {
    showView('guessing');
    els.guessRoundTag.textContent = `Round ${room.roundNumber} of ${room.totalRounds}`;
    els.guessCategoryTag.textContent = activeRound?.promptCategory || 'Sound Round';
    els.guessAudioBy.textContent = `Sound by ${room.soundMakerName}`;
    els.guessAudioDuration.textContent = `${((activeRound?.audioDurationMs || 0) / 1000).toFixed(1)}s`;

    const eligibleGuessers = state.players.filter((p) => p.uid !== room.soundMakerUid);
    const eligibleUidSet = new Set(eligibleGuessers.map((p) => p.uid));
    const roundGuesses = state.guesses.filter(
      (g) => g.gameNumber === gameNum && g.roundNumber === room.roundNumber && eligibleUidSet.has(g.uid)
    );
    const totalGuessers = eligibleGuessers.length;
    const allConfirmed = totalGuessers > 0 && roundGuesses.length >= totalGuessers;
    const myGuess = roundGuesses.find((g) => g.uid === uid);

    els.guesserChoiceWrap.classList.toggle('hidden', isMaker);
    els.makerRevealWrap.classList.toggle('hidden', !isMaker);
    els.hostOverrideReveal.classList.toggle('hidden', !isHost || isMaker || !myGuess);

    if (isMaker) {
      els.guessKicker.textContent = 'Your Sound is Live';
      els.guessHeadline.textContent = allConfirmed
        ? 'All answers are in!'
        : 'Friends are guessing now!';
      if (totalGuessers === 0) {
        els.makerGuessTally.textContent = 'No other players in the room yet';
        els.makerWaitSubtext.textContent = 'Tap below whenever you want to reveal.';
      } else if (allConfirmed) {
        els.makerGuessTally.textContent = `All ${totalGuessers} players confirmed!`;
        els.makerWaitSubtext.textContent = 'Revealing the secret word now...';
      } else {
        els.makerGuessTally.textContent = `${roundGuesses.length} of ${totalGuessers} players confirmed`;
        els.makerWaitSubtext.textContent =
          'The answer reveals automatically once all players confirm.';
      }
      els.revealRoundBtn.textContent = allConfirmed ? 'Revealing...' : 'Reveal Early';
      els.revealRoundBtn.disabled = allConfirmed;

      const autoKey = `${gameNum}_${room.roundNumber}`;
      if (allConfirmed && state.autoRevealTriggeredKey !== autoKey) {
        state.autoRevealTriggeredKey = autoKey;
        state.autoRevealTimer = setTimeout(() => {
          if (
            state.room?.status === 'guessing' &&
            (state.room?.gameNumber || 1) === gameNum &&
            state.room?.roundNumber === room.roundNumber
          ) {
            revealCurrentRound();
          }
        }, 550);
      }
    } else {
      els.guessKicker.textContent = 'Listen & Guess';
      els.guessHeadline.textContent = `Which word did ${room.soundMakerName} make?`;

      const words = activeRound?.promptWords || [];
      if (state.pendingGuessWord && !words.includes(state.pendingGuessWord)) {
        state.pendingGuessWord = '';
      }

      els.guessWordList.replaceChildren();
      words.forEach((word, i) => {
        const isLockedChoice = Boolean(myGuess && myGuess.word === word);
        const isDraftChoice = Boolean(!myGuess && state.pendingGuessWord === word);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = `guess-option-${i}`;
        btn.className = `choice-btn${isLockedChoice ? ' is-selected' : isDraftChoice ? ' is-picked' : ''}`;
        btn.disabled = Boolean(myGuess) || state.isSubmittingGuess;
        btn.setAttribute('aria-pressed', String(isLockedChoice || isDraftChoice));

        const label = document.createElement('span');
        label.textContent = word;
        btn.appendChild(label);

        if (isLockedChoice) {
          const lock = document.createElement('span');
          lock.className = 'badge-tag';
          lock.textContent = 'Locked in';
          btn.appendChild(lock);
        } else if (isDraftChoice) {
          const picked = document.createElement('span');
          picked.className = 'badge-tag is-host';
          picked.textContent = 'Selected';
          btn.appendChild(picked);
        }

        btn.addEventListener('click', () => {
          if (myGuess || state.isSubmittingGuess) return;
          state.pendingGuessWord = word;
          renderActiveRoom();
        });
        els.guessWordList.appendChild(btn);
      });

      els.confirmGuessBtn.classList.toggle('hidden', Boolean(myGuess));
      els.confirmGuessBtn.disabled = !state.pendingGuessWord || state.isSubmittingGuess;
      els.confirmGuessBtn.textContent = state.isSubmittingGuess
        ? 'Locking in...'
        : state.pendingGuessWord
          ? `Confirm “${state.pendingGuessWord}”`
          : 'Confirm Answer';

      if (myGuess) {
        els.guessLockStatus.textContent = allConfirmed
          ? 'All players confirmed! Revealing answer...'
          : `Locked in! Waiting for others (${roundGuesses.length} of ${totalGuessers} confirmed).`;
      } else if (state.pendingGuessWord) {
        els.guessLockStatus.textContent =
          'You can change your pick until you tap Confirm.';
      } else {
        els.guessLockStatus.textContent =
          'Listen to the clip above, pick a word, then confirm to lock it in.';
      }
    }
    return;
  }

  if (room.status === 'reveal') {
    showView('reveal');
    const revealedWord = activeRound?.revealedWord || '';
    els.revealRoundTag.textContent = `Round ${room.roundNumber} Reveal`;
    els.revealCategoryTag.textContent = activeRound?.promptCategory || 'Sound Round';
    els.revealSecretWord.textContent = revealedWord || '---';

    const roundGuesses = state.guesses.filter(
      (g) => g.gameNumber === gameNum && g.roundNumber === room.roundNumber
    );
    const deltaMap = new Map();
    let correctCount = 0;

    els.revealGuessList.replaceChildren();
    if (roundGuesses.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'guess-result-item';
      empty.textContent = 'No guesses were submitted this round.';
      els.revealGuessList.appendChild(empty);
    } else {
      roundGuesses.forEach((g) => {
        const isCorrect = Boolean(revealedWord && g.word === revealedWord);
        if (isCorrect) {
          correctCount += 1;
          deltaMap.set(g.uid, CORRECT_GUESS_POINTS);
        }
        const li = document.createElement('li');
        li.className = `guess-result-item${isCorrect ? ' is-correct' : ''}`;

        const who = document.createElement('div');
        who.className = 'guess-who';
        const strong = document.createElement('strong');
        strong.textContent = g.nickname;
        const sub = document.createElement('span');
        sub.textContent = `Guessed “${g.word}”`;
        who.append(strong, sub);

        const pts = document.createElement('span');
        pts.className = `points-pill ${isCorrect ? 'is-plus' : 'is-zero'}`;
        pts.textContent = isCorrect ? `+${CORRECT_GUESS_POINTS}` : '+0';

        li.append(who, pts);
        els.revealGuessList.appendChild(li);
      });
    }

    if (correctCount > 0 && room.soundMakerUid) {
      deltaMap.set(room.soundMakerUid, correctCount * SOUND_MAKER_BONUS_PER_CORRECT);
    }

    const scoreMap = computeScoresForCurrentGame();
    renderScoreboard(els.revealScoreboard, scoreMap, deltaMap);

    const isLastRound = room.roundNumber >= room.totalRounds;
    els.nextRoundBtn.classList.remove('hidden');
    els.nextRoundBtn.disabled = false;
    els.nextRoundBtn.textContent = isLastRound ? 'See Final Podium' : 'Next Round';
    return;
  }

  if (room.status === 'finished') {
    showView('finished');
    const scoreMap = computeScoresForCurrentGame();
    const sorted = [...state.players].sort(
      (a, b) => (scoreMap.get(b.uid) || 0) - (scoreMap.get(a.uid) || 0)
    );
    const topScore = scoreMap.get(sorted[0]?.uid) || 0;
    const winners = sorted.filter((p) => (scoreMap.get(p.uid) || 0) === topScore);
    if (winners.length === 1) {
      els.winnerHeadline.textContent = `${winners[0].nickname} wins!`;
    } else if (winners.length > 1) {
      els.winnerHeadline.textContent = `Tie: ${winners.map((w) => w.nickname).join(' & ')}!`;
    } else {
      els.winnerHeadline.textContent = 'Game Complete!';
    }
    els.winnerSubtext.textContent = `Final top score: ${topScore} pts across ${room.totalRounds} rounds.`;
    renderScoreboard(els.finalScoreboard, scoreMap);
    els.playAgainBtn.classList.toggle('hidden', !isHost);
  }
}

// Event Wiring
els.hostRoomBtn.addEventListener('click', hostOnlineRoom);

els.joinRoomForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  joinOnlineRoom(els.joinCodeInput.value);
});

els.joinCodeInput.addEventListener('input', () => {
  els.joinCodeInput.value = els.joinCodeInput.value
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4);
});

els.startDemoBtn.addEventListener('click', startLocalDemo);
els.leaveRoomBtn.addEventListener('click', leaveRoom);

els.roundOptBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.selectedRounds = Number(btn.dataset.rounds) || 5;
    els.roundOptBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
  });
});

function buildRoomInviteUrl() {
  return `${window.location.origin}/games/soundoff/?room=${state.roomCode}`;
}

function buildRoomInvitePrompt() {
  const inviteUrl = buildRoomInviteUrl();
  return `Come play SoundOff with me on JoshyGames! Join room ${state.roomCode}: ${inviteUrl}`;
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) {
    throw new Error('Clipboard copy failed');
  }
}

function flashButtonLabel(btn, tempText, restoreText) {
  const labelNode = btn.querySelector('span') || btn;
  labelNode.textContent = tempText;
  setTimeout(() => {
    labelNode.textContent = restoreText;
  }, 1800);
}

async function handleShareRoom(triggerBtn, restoreLabel) {
  if (!state.roomCode) return;
  const inviteUrl = buildRoomInviteUrl();
  const invitePrompt = buildRoomInvitePrompt();

  if (navigator.share) {
    try {
      await navigator.share({
        title: `SoundOff Room ${state.roomCode}`,
        text: `Come play SoundOff with me on JoshyGames! Room code: ${state.roomCode}`,
        url: inviteUrl,
      });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  try {
    await copyTextToClipboard(invitePrompt);
    flashButtonLabel(triggerBtn, 'Invite Copied!', restoreLabel);
  } catch {
    showBanner(`Share this invite with friends: ${invitePrompt}`, { isError: false });
  }
}

els.shareRoomBtn.addEventListener('click', () => {
  handleShareRoom(els.shareRoomBtn, 'Share Room');
});

els.topbarShareBtn.addEventListener('click', () => {
  handleShareRoom(els.topbarShareBtn, 'Share');
});

els.copyInviteBtn.addEventListener('click', async () => {
  if (!state.roomCode) return;
  const inviteUrl = buildRoomInviteUrl();
  try {
    await copyTextToClipboard(inviteUrl);
    flashButtonLabel(els.copyInviteBtn, 'Link Copied!', 'Copy Link');
  } catch {
    showBanner(`Share this link with friends: ${inviteUrl}`, { isError: false });
  }
});

els.copyPromptBtn.addEventListener('click', async () => {
  if (!state.roomCode) return;
  const invitePrompt = buildRoomInvitePrompt();
  try {
    await copyTextToClipboard(invitePrompt);
    flashButtonLabel(els.copyPromptBtn, 'Invite Copied!', 'Copy Invite Text');
  } catch {
    showBanner(`Share this invite with friends: ${invitePrompt}`, { isError: false });
  }
});

els.startGameBtn.addEventListener('click', startOrAdvanceRound);

els.recordBtn.addEventListener('click', () => {
  if (state.isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
});

els.previewPlayBtn.addEventListener('click', () => {
  playDataUrl(state.recordedDataUrl);
});

els.rerecordBtn.addEventListener('click', () => {
  resetRecorderState();
});

els.sendSoundBtn.addEventListener('click', submitRecordedSound);

els.synthFallbackBtn.addEventListener('click', () => {
  state.recordedDataUrl = createSyntheticWavDataUrl(state.secretWord || 'soundoff');
  state.recordedMimeType = 'audio/wav';
  state.recordedDurationMs = 1600;
  els.micFallbackBox.classList.add('hidden');
  showRecordedReadyUI(1600);
});

els.guessAudioBtn.addEventListener('click', () => {
  const activeRound = getCurrentRoundDoc();
  if (activeRound?.audioDataUrl) {
    playDataUrl(activeRound.audioDataUrl, { trackGuessBar: true });
  }
});

els.confirmGuessBtn.addEventListener('click', () => {
  if (state.pendingGuessWord) {
    submitGuess(state.pendingGuessWord);
  }
});

els.revealRoundBtn.addEventListener('click', revealCurrentRound);
els.hostRevealBtn.addEventListener('click', revealCurrentRound);

els.revealReplayBtn.addEventListener('click', () => {
  const activeRound = getCurrentRoundDoc();
  if (activeRound?.audioDataUrl) {
    playDataUrl(activeRound.audioDataUrl);
  }
});

els.nextRoundBtn.addEventListener('click', startOrAdvanceRound);
els.playAgainBtn.addEventListener('click', resetRoomToLobby);

els.clearInviteBtn.addEventListener('click', () => {
  state.inviteRoomCode = '';
  state.autoRejoinAttempted = false;
  setRoomQueryParam('');
  applyEntryInviteMode('');
  clearBanner();
});

els.nicknameInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && state.inviteRoomCode) {
    ev.preventDefault();
    joinOnlineRoom(state.inviteRoomCode);
  }
});

initFromQueryParams();
clearWaveformCanvas();
showView('entry');

// Auth state listener (cleans up all Firestore subscriptions on sign-out)
if (isFirebaseConfigured && auth) {
  onAuthStateChanged(auth, (user) => {
    state.user = user;
    if (user && !els.nicknameInput.value.trim() && user.displayName) {
      els.nicknameInput.value = sanitizeNickname(user.displayName.split(' ')[0]);
    }
    if (user && state.inviteRoomCode && state.mode === 'idle' && !state.autoRejoinAttempted) {
      tryAutoRejoinInvitedRoom(state.inviteRoomCode, user);
    }
    if (!user && state.mode === 'online') {
      detachRoomListeners();
      leaveRoom();
    }
  });
}
