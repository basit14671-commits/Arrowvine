(function () {
  'use strict';

  const Rules = window.ArrowVineRules;
  const bridge = window.bridge || null;
  const CONFIG = Object.freeze({
    animation: { slideMs: 350, bumpMs: 360, toastMs: 1500, heartMs: 360, confettiMs: 1900, escapeParticleMs: 1200, winOverlayDelayMs: 650 },
    music: 'Morning_Garden_Stroll-background music.mp3',
    hitRadius: 0.58,
    sound: {
      click: 'interface sound/interface audio/click_001.ogg',
      move: 'Casino audio/Audio/card-slide-3.ogg',
      blocked: 'interface sound/interface audio/error_002.ogg',
      win: 'interface sound/interface audio/confirmation_001.ogg',
      lose: 'interface sound/interface audio/error_004.ogg'
    }
  });
  const STAGE_SIZE = Object.freeze({ width: 1440, height: 900 });
  const BOARD_AREA = Object.freeze({ left: 230, top: 105, width: 980, height: 720 });
  const SAVE_KEY = 'arrowvine_save_v2';
  const DIFFICULTIES = Rules.difficultyNames;
  const NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard', extraHard: 'Extra Hard' };
  const DIRS = Rules.Direction;
  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const stage = document.getElementById('stage');
  const screens = {
    menu: document.getElementById('menu-screen'),
    difficulty: document.getElementById('difficulty-screen'),
    game: document.getElementById('game-screen'),
    thanks: document.getElementById('thanks-screen')
  };
  const elements = {
    level: document.getElementById('level-value'), difficulty: document.getElementById('difficulty-value'),
    hearts: document.getElementById('hearts'), arrows: document.getElementById('arrows-value'),
    soundButton: document.getElementById('sound-button'), tutorial: document.getElementById('tutorial'), toast: document.getElementById('toast'),
    complete: document.getElementById('complete-overlay'), failed: document.getElementById('failed-overlay'),
    nextButton: document.getElementById('next-button'),
    hintButton: document.getElementById('hint-button'),
    vanisherButton: document.getElementById('vanisher-button'),
    hintAdTag: document.getElementById('hint-ad-tag'),
    vanisherAdTag: document.getElementById('vanisher-ad-tag')
  };
  const scratchPoint = { x: 0, y: 0 };
  let arrowPaths = new Map();
  let progress = defaultSave();
  let state = null;
  let pendingReward = null;
  let hintedArrowId = null;
  let vanisherArmed = false;
  let winSave = Promise.resolve();
  let activeScreen = 'menu';
  let stageScale = 1;
  let stageOffsetX = 0;
  let stageOffsetY = 0;
  let layout = { cell: 0, left: 0, top: 0, width: 0, height: 0 };
  let slideAnimations = [];
  let bumpAnimations = [];
  let blockedArrowIds = new Set();
  let particles = [];
  let heartPop = null;
  let toastUntil = 0;
  let overlayReady = false;
  let soundEnabled = true;
  let platformAudioEnabled = true;
  let platformPauseRequested = false;
  let gamePaused = false;
  let pausedAt = 0;
  let bridgeReady = false;
  let winStarted = 0;
  let backgroundMusic = null;
  let musicStarted = false;
  let musicRequest = null;
  const audioPlayers = new Map();

  function defaultSave() {
    return {
      levels: { easy: 1, medium: 1, hard: 1, extraHard: 1 }, soundOn: true
    };
  }

  function validInteger(value, minimum, maximum, fallback) {
    return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
  }

  function loadSave(savedValue) {
    try {
      const data = typeof savedValue === 'string' ? JSON.parse(savedValue) : savedValue;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        console.warn('Arrowvine received invalid saved progress; using defaults.');
        return defaultSave();
      }
      const levels = {};
      DIFFICULTIES.forEach(name => { levels[name] = validInteger(data.levels && data.levels[name], 1, 31, 1); });
      return {
        levels,
        soundOn: typeof data.soundOn === 'boolean' ? data.soundOn : true
      };
    } catch (error) {
      console.warn('Arrowvine could not parse saved progress; using defaults.', error);
      return defaultSave();
    }
  }

  async function saveProgress() {
    if (state) progress.soundOn = state.soundOn;
    if (!bridgeReady) {
      console.warn('Arrowvine progress could not be saved because Playgama Bridge is unavailable.');
      if (activeScreen === 'game') showToast('Progress could not be saved');
      return false;
    }
    try {
      await bridge.storage.set([SAVE_KEY], [JSON.stringify(progress)]);
      return true;
    } catch (error) {
      console.warn('Playgama Bridge storage could not save progress.', error);
      if (activeScreen === 'game') showToast('Progress could not be saved');
      return false;
    }
  }

  async function initializeBridge() {
    if (!bridge) {
      console.warn('Playgama Bridge is unavailable; progress will not persist.');
      return;
    }
    try {
      await bridge.initialize();
      bridgeReady = true;
    } catch (error) {
      console.warn('Playgama Bridge could not initialize; progress will not persist.', error);
      return;
    }

    platformAudioEnabled = bridge.platform.isAudioEnabled !== false;
    platformPauseRequested = bridge.advertisement.interstitialState === 'opened';
    bridge.platform.on(bridge.EVENT_NAME.AUDIO_STATE_CHANGED, setPlatformAudioEnabled);
    bridge.platform.on(bridge.EVENT_NAME.PAUSE_STATE_CHANGED, setPlatformPaused);
    bridge.advertisement.on(bridge.EVENT_NAME.REWARDED_STATE_CHANGED, handleRewardedState);
    updatePausedState();

    try {
      const savedValues = await bridge.storage.get([SAVE_KEY]);
      if (!Array.isArray(savedValues)) throw new Error('Bridge storage returned an invalid response.');
      if (savedValues[0] !== null && savedValues[0] !== undefined) {
        progress = loadSave(savedValues[0]);
      }
      else progress = defaultSave();
    } catch (error) {
      console.warn('Playgama Bridge storage could not load progress; using defaults.', error);
      progress = defaultSave();
    }
  }

  function setPlatformAudioEnabled(isEnabled) {
    platformAudioEnabled = Boolean(isEnabled);
    soundEnabled = (state ? state.soundOn : progress.soundOn) && platformAudioEnabled;
    if (!soundEnabled) stopAudio();
    else if (musicStarted) playBackgroundMusic();
  }

  function setPlatformPaused(isPaused) {
    platformPauseRequested = Boolean(isPaused);
    updatePausedState();
  }

  function updatePausedState() {
    const shouldPause = platformPauseRequested || document.hidden;
    if (shouldPause === gamePaused) return;
    gamePaused = shouldPause;
    const now = performance.now();
    if (gamePaused) {
      pausedAt = now;
      stopAudio();
      return;
    }
    const pausedDuration = now - pausedAt;
    slideAnimations.forEach(animation => { animation.started += pausedDuration; });
    bumpAnimations.forEach(animation => { animation.started += pausedDuration; });
    particles.forEach(particle => { particle.started += pausedDuration; });
    if (heartPop) heartPop.started += pausedDuration;
    if (toastUntil) toastUntil += pausedDuration;
    if (winStarted) winStarted += pausedDuration;
    if (musicStarted) playBackgroundMusic();
  }

  function stopAudio() {
    audioPlayers.forEach(player => player.pause());
    if (backgroundMusic) backgroundMusic.pause();
  }

  function playBackgroundMusic() {
    if (!soundEnabled || gamePaused || document.hidden) return;
    if (!backgroundMusic) {
      backgroundMusic = new Audio(encodeURI(CONFIG.music));
      backgroundMusic.loop = true;
      backgroundMusic.volume = 0.14;
      backgroundMusic.preload = 'auto';
    }
    if (!backgroundMusic.paused || musicRequest) return;
    musicRequest = backgroundMusic.play()
      .then(() => { musicStarted = true; })
      .catch(error => {
        if (error.name !== 'AbortError') console.warn('Arrowvine background music could not be played.', error);
      })
      .finally(() => { musicRequest = null; });
  }

  function sendPlatformMessage(message, params) {
    if (!bridgeReady) return;
    try {
      const request = bridge.platform.sendMessage(message, params);
      if (request && typeof request.catch === 'function') {
        request.catch(error => console.warn(`Playgama Bridge could not send "${message}".`, error));
      }
    } catch (error) {
      console.warn(`Playgama Bridge could not send "${message}".`, error);
    }
  }

  function sendLevelMessage(message) {
    if (!state) return;
    sendPlatformMessage(message, { world: state.difficulty, level: String(state.levelNumber) });
  }

  function requestInterstitial() {
    if (!bridgeReady || !bridge.advertisement.isInterstitialSupported) return;
    try {
      const request = bridge.advertisement.showInterstitial('level_completed');
      if (request && typeof request.catch === 'function') {
        request.catch(error => console.warn('Playgama Bridge could not show an interstitial.', error));
      }
    } catch (error) {
      console.warn('Playgama Bridge could not show an interstitial.', error);
    }
  }

  function rewardedAdsAvailable() {
    return bridgeReady && bridge.advertisement.isRewardedSupported;
  }

  function syncPowerupButtons() {
    const enabled = Boolean(state && state.status === 'playing' && !pendingReward);
    elements.hintButton.disabled = !enabled;
    elements.vanisherButton.disabled = !enabled;
    elements.vanisherButton.setAttribute('aria-pressed', String(vanisherArmed));
    const adsAvailable = rewardedAdsAvailable();
    const adLabel = adsAvailable ? 'AD' : 'FREE';
    elements.hintAdTag.textContent = adLabel;
    elements.vanisherAdTag.textContent = adLabel;
    elements.hintButton.setAttribute('aria-label', adsAvailable ? 'Watch an ad for a hint' : 'Get a hint');
    elements.vanisherButton.setAttribute('aria-label', adsAvailable ? 'Watch an ad for the arrow vanisher' : 'Use the arrow vanisher');
    elements.vanisherButton.classList.toggle('armed', vanisherArmed);
  }

  function requestPowerup(placement) {
    if (!state || state.status !== 'playing' || pendingReward) return;
    if (!rewardedAdsAvailable()) {
      grantPowerup(placement);
      return;
    }

    pendingReward = placement;
    syncPowerupButtons();
    try {
      const request = bridge.advertisement.showRewarded(placement);
      if (request && typeof request.catch === 'function') {
        request.catch(error => {
          if (pendingReward !== placement) return;
          const adState = bridge.advertisement.rewardedState;
          if (adState === 'rewarded') {
            handleRewardedState(adState);
            return;
          }
          console.warn(`Playgama Bridge rewarded placement "${placement}" rejected while in state "${adState}".`, error);
          if (adState === 'closed' || adState === 'failed') handleRewardedState(adState);
        });
      }
    } catch (error) {
      pendingReward = null;
      syncPowerupButtons();
      console.warn(`Playgama Bridge could not show rewarded placement "${placement}".`, error);
      showToast('Rewarded ad could not be shown');
    }
  }

  function handleRewardedState(adState) {
    if (!pendingReward) return;
    if (adState === 'rewarded') {
      const placement = pendingReward;
      pendingReward = null;
      syncPowerupButtons();
      grantPowerup(placement);
    } else if (adState === 'closed' || adState === 'failed') {
      pendingReward = null;
      syncPowerupButtons();
      showToast(adState === 'closed' ? 'Ad closed; no power-up earned' : 'Rewarded ad failed');
    }
  }

  function grantPowerup(placement) {
    if (!state || state.status !== 'playing') return;
    if (placement === 'hint') {
      const arrow = Rules.findHintArrow(state);
      if (!arrow) {
        showToast('No clear arrow to hint');
        return;
      }
      hintedArrowId = arrow.id;
      showToast('Try the glowing arrow');
    } else if (placement === 'arrow_vanisher') {
      vanisherArmed = true;
      showToast('Tap any arrow to make it vanish');
    }
    syncPowerupButtons();
  }

  function createState(difficulty, levelNumber, data) {
    const level = Rules.generateLevel(difficulty, levelNumber);
    return {
      difficulty, levelNumber: level.levelNumber, level, alive: level.arrows.slice(),
      hearts: Rules.CONFIG.startingHearts, soundOn: data.soundOn, status: 'playing'
    };
  }

  function setScreen(name) {
    activeScreen = name;
    Object.entries(screens).forEach(([screenName, element]) => { element.hidden = screenName !== name; });
    if (name === 'game') resizeCanvas();
  }

  function fitStage() {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    stageScale = Math.min(viewportWidth / STAGE_SIZE.width, viewportHeight / STAGE_SIZE.height);
    stageOffsetX = (viewportWidth - STAGE_SIZE.width * stageScale) / 2;
    stageOffsetY = (viewportHeight - STAGE_SIZE.height * stageScale) / 2;
    stage.style.left = `${stageOffsetX}px`;
    stage.style.top = `${stageOffsetY}px`;
    stage.style.transform = `scale(${stageScale})`;
    document.body.classList.toggle('is-landscape', viewportWidth / viewportHeight > 1.1);
    if (activeScreen === 'game') resizeCanvas();
  }

  function startDifficulty(name) {
    if (!DIFFICULTIES.includes(name)) return;
    state = createState(name, Math.min(30, progress.levels[name]), progress);
    resetAnimations();
    elements.complete.hidden = true;
    elements.failed.hidden = true;
    setScreen('game');
    syncHud();
    setTutorial();
    sendLevelMessage('level_started');
  }

  function resetAnimations() {
    slideAnimations = [];
    bumpAnimations = [];
    blockedArrowIds = new Set();
    particles = [];
    heartPop = null;
    overlayReady = false;
    hintedArrowId = null;
    vanisherArmed = false;
    syncPowerupButtons();
  }

  function syncHud() {
    if (!state) return;
    elements.level.textContent = String(state.levelNumber);
    elements.difficulty.textContent = NAMES[state.difficulty].toUpperCase();
    elements.arrows.textContent = String(state.alive.length);
    elements.soundButton.setAttribute('aria-pressed', String(state.soundOn));
    elements.soundButton.setAttribute('aria-label', state.soundOn ? 'Turn sound off' : 'Turn sound on');
    elements.soundButton.title = state.soundOn ? 'Sound on' : 'Sound off';
    elements.soundButton.textContent = state.soundOn ? '♫' : '♪';
    soundEnabled = state.soundOn && platformAudioEnabled;
    syncHearts();
    syncPowerupButtons();
  }

  function syncHearts() {
    elements.hearts.replaceChildren();
    for (let index = 0; index < Rules.CONFIG.startingHearts; index += 1) {
      const heart = document.createElement('span');
      heart.className = `heart${index >= state.hearts ? ' empty' : ''}`;
      heart.textContent = '♥';
      heart.setAttribute('aria-hidden', 'true');
      elements.hearts.append(heart);
    }
    elements.hearts.setAttribute('aria-label', `${state.hearts} of ${Rules.CONFIG.startingHearts} hearts`);
  }

  function setTutorial() {
    if (state.levelNumber === 1) elements.tutorial.textContent = 'Tap an arrow to slide it out';
    else if (state.levelNumber === 2) elements.tutorial.textContent = 'Blocked arrows cost a heart';
    else elements.tutorial.textContent = '';
    elements.tutorial.hidden = !elements.tutorial.textContent;
  }

  function resizeCanvas() {
    if (!state || activeScreen !== 'game') return;
    const cellSize = Math.floor(Math.min(BOARD_AREA.width / state.level.cols, BOARD_AREA.height / state.level.rows));
    const boardWidth = cellSize * state.level.cols;
    const boardHeight = cellSize * state.level.rows;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = `${boardWidth}px`;
    canvas.style.height = `${boardHeight}px`;
    canvas.style.left = `${(BOARD_AREA.width - boardWidth) / 2 - 2}px`;
    canvas.style.top = `${(BOARD_AREA.height - boardHeight) / 2 - 2}px`;
    canvas.width = Math.max(1, Math.round(boardWidth * dpr));
    canvas.height = Math.max(1, Math.round(boardHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout.width = boardWidth;
    layout.height = boardHeight;
    layout.cell = cellSize;
    layout.left = 0;
    layout.top = 0;
    cacheArrowPaths();
    rebuildSlidePaths();
  }

  function pointForCell(cell, offsetX, offsetY) {
    scratchPoint.x = layout.left + (cell.x + 0.5) * layout.cell + offsetX;
    scratchPoint.y = layout.top + (cell.y + 0.5) * layout.cell + offsetY;
    return scratchPoint;
  }

  function cssColor(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function drawBackground() {
    ctx.clearRect(0, 0, layout.width, layout.height);
    ctx.fillStyle = cssColor('--dot');
    ctx.globalAlpha = 0.34;
    const radius = Math.max(1, layout.cell * 0.026);
    for (let row = 0; row <= state.level.rows; row += 1) {
      for (let column = 0; column <= state.level.cols; column += 1) {
        ctx.beginPath();
        ctx.arc(layout.left + column * layout.cell, layout.top + row * layout.cell, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawWalls() {
    ctx.fillStyle = cssColor('--wall');
    state.level.walls.forEach(key => {
      const [x, y] = key.split(',').map(Number);
      const inset = layout.cell * 0.15;
      ctx.fillRect(layout.left + x * layout.cell + inset, layout.top + y * layout.cell + inset, layout.cell - inset * 2, layout.cell - inset * 2);
    });
  }

  function drawArrow(arrow, time) {
    const bump = findAnimation(bumpAnimations, arrow.id);
    const shake = bump ? Math.sin((time - bump.started) * 0.13) * layout.cell * 0.13 * (1 - bump.progress) : 0;
    const toward = bump ? bump.progress * layout.cell * 0.16 : 0;
    const offsetX = shake + (bump ? arrow.direction.dx * toward : 0);
    const offsetY = bump ? arrow.direction.dy * toward : 0;
    const color = cssColor(blockedArrowIds.has(arrow.id) ? '--danger' : hintedArrowId === arrow.id ? '--accent' : '--arrow');
    const geometry = arrowPaths.get(arrow.id);
    if (!geometry) return;
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.strokeStyle = color;
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    drawSnake(ctx, geometry.points, geometry.cumulative, geometry.bodyLength, 0, ctx.strokeStyle, Math.max(6, layout.cell * 0.14), layout.cell);
    ctx.restore();
  }

  function arrowDirection(arrow) {
    return typeof arrow.direction === 'string' ? DIRS[arrow.direction.toLowerCase()] : arrow.direction;
  }

  function buildArrowPath(arrow, width, height, cellSize, originX, originY) {
    const direction = arrowDirection(arrow);
    const points = arrow.cells.map(cell => ({
      x: originX + (cell.x + 0.5) * cellSize,
      y: originY + (cell.y + 0.5) * cellSize
    }));
    const headCell = arrow.cells[arrow.cells.length - 1];
    let x = headCell.x;
    let y = headCell.y;
    let steps = 0;
    while (x >= 0 && x < width && y >= 0 && y < height) {
      x += direction.dx;
      y += direction.dy;
      steps += 1;
    }
    const head = points[points.length - 1];
    for (let step = 1; step <= steps + 1; step += 1) {
      points.push({ x: head.x + direction.dx * cellSize * step, y: head.y + direction.dy * cellSize * step });
    }
    return points;
  }

  function cumulativeLengths(points) {
    const cumulative = [0];
    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];
      cumulative.push(cumulative[index - 1] + Math.hypot(current.x - previous.x, current.y - previous.y));
    }
    return cumulative;
  }

  function pointAt(points, cumulative, distance) {
    const position = Math.min(Math.max(distance, 0), cumulative[cumulative.length - 1]);
    let segment = 0;
    while (segment < cumulative.length - 2 && cumulative[segment + 1] < position) segment += 1;
    const start = points[segment];
    const end = points[segment + 1];
    const length = cumulative[segment + 1] - cumulative[segment] || 1;
    const amount = (position - cumulative[segment]) / length;
    const ux = (end.x - start.x) / length;
    const uy = (end.y - start.y) / length;
    return { x: start.x + (end.x - start.x) * amount, y: start.y + (end.y - start.y) * amount, ux, uy };
  }

  function drawSnake(context, points, cumulative, bodyLength, distance, color, lineWidth, cellSize) {
    const total = cumulative[cumulative.length - 1];
    const startDistance = Math.max(0, distance);
    const endDistance = Math.min(total, distance + bodyLength);
    if (endDistance - startDistance < 1) return;
    const start = pointAt(points, cumulative, startDistance);
    const end = pointAt(points, cumulative, endDistance);
    context.beginPath();
    context.moveTo(start.x, start.y);
    for (let index = 0; index < points.length; index += 1) {
      if (cumulative[index] > startDistance && cumulative[index] < endDistance) context.lineTo(points[index].x, points[index].y);
    }
    context.lineTo(end.x, end.y);
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.stroke();
    const headLength = cellSize * 0.45;
    const headHalfWidth = cellSize * 0.24;
    const perpendicularX = -end.uy;
    const perpendicularY = end.ux;
    context.beginPath();
    context.moveTo(end.x + end.ux * headLength, end.y + end.uy * headLength);
    context.lineTo(end.x + perpendicularX * headHalfWidth, end.y + perpendicularY * headHalfWidth);
    context.lineTo(end.x - perpendicularX * headHalfWidth, end.y - perpendicularY * headHalfWidth);
    context.closePath();
    context.fillStyle = color;
    context.fill();
  }

  function geometryForArrow(arrow) {
    const points = buildArrowPath(arrow, state.level.cols, state.level.rows, layout.cell, layout.left, layout.top);
    const cumulative = cumulativeLengths(points);
    return { points, cumulative, bodyLength: cumulative[arrow.cells.length - 1], total: cumulative[cumulative.length - 1] };
  }

  function cacheArrowPaths() {
    arrowPaths = new Map();
    state.alive.forEach(arrow => arrowPaths.set(arrow.id, geometryForArrow(arrow)));
  }

  function rebuildSlidePaths() {
    slideAnimations.forEach(animation => Object.assign(animation, geometryForArrow(animation.arrow)));
  }

  function animateSlide(arrow, durationMs, onDone) {
    const geometry = geometryForArrow(arrow);
    const animation = {
      id: arrow.id, arrow, ...geometry, started: performance.now(), duration: durationMs,
      onDone: onDone || null
    };
    slideAnimations.push(animation);
    return animation;
  }

  function findAnimation(list, id) { return list.find(item => item.id === id) || null; }

  function drawSlides(time) {
    slideAnimations.forEach(animation => {
      const progress = Math.min(1, (time - animation.started) / animation.duration);
      const start = animation.points[0];
      const end = animation.points[animation.points.length - 1];
      const gradient = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
      const hueShift = time * 0.34;
      for (let stop = 0; stop <= 6; stop += 1) {
        gradient.addColorStop(stop / 6, `hsl(${(hueShift + stop * 60) % 360} 100% 58%)`);
      }
      ctx.save();
      ctx.shadowColor = 'rgba(255, 255, 255, 0.72)';
      ctx.shadowBlur = layout.cell * 0.16;
      drawSnake(ctx, animation.points, animation.cumulative, animation.bodyLength, progress * progress * animation.total, gradient, Math.max(6, layout.cell * 0.14), layout.cell);
      ctx.restore();
    });
  }

  function drawParticles(time) {
    for (let index = particles.length - 1; index >= 0; index -= 1) {
      const particle = particles[index];
      const elapsed = time - particle.started;
      const progress = Math.min(1, elapsed / particle.life);
      if (progress >= 1) { particles.splice(index, 1); continue; }
      const x = particle.x + particle.vx * elapsed;
      const y = particle.y + particle.vy * elapsed + elapsed * elapsed * 0.00005;
      ctx.globalAlpha = 1 - progress;
      ctx.fillStyle = particle.color;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(particle.spin * elapsed);
      ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * 0.65);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function draw(time) {
    if (!state || activeScreen !== 'game') return;
    drawBackground();
    drawWalls();
    state.alive.forEach(arrow => drawArrow(arrow, time));
    drawSlides(time);
    drawParticles(time);
    drawHeartPop(time);
  }

  function drawHeartPop(time) {
    if (!heartPop) return;
    const progress = (time - heartPop.started) / CONFIG.animation.heartMs;
    if (progress >= 1) { heartPop = null; return; }
    const scale = 1 + Math.sin(progress * Math.PI) * 0.62;
    const heart = elements.hearts.children[heartPop.index];
    if (heart) heart.style.transform = `scale(${scale})`;
  }

  function updateAnimations(time) {
    for (let index = bumpAnimations.length - 1; index >= 0; index -= 1) {
      const animation = bumpAnimations[index];
      const progress = Math.min(1, (time - animation.started) / animation.duration);
      animation.progress = Math.sin(progress * Math.PI);
      if (progress >= 1) bumpAnimations.splice(index, 1);
    }
    for (let index = slideAnimations.length - 1; index >= 0; index -= 1) {
      if (time - slideAnimations[index].started < slideAnimations[index].duration) continue;
      const [finished] = slideAnimations.splice(index, 1);
      spawnEscapeBurst(finished.arrow, time);
      if (finished.onDone) finished.onDone();
    }
    if (toastUntil && time >= toastUntil) { elements.toast.hidden = true; toastUntil = 0; }
    if (state && state.status === 'won' && slideAnimations.length === 0 && time - winStarted >= CONFIG.animation.winOverlayDelayMs && !overlayReady) showWinCard();
    if (state && state.status === 'lost' && elements.failed.hidden) {
      elements.failed.hidden = false;
      sendLevelMessage('level_failed');
      requestInterstitial();
    }
  }

  async function showWinCard() {
    overlayReady = true;
    await winSave;
    if (!state || state.status !== 'won' || activeScreen !== 'game') return;
    elements.complete.hidden = false;
    elements.nextButton.firstChild.textContent = state.levelNumber >= Rules.CONFIG.levelsPerDifficulty ? 'Choose next difficulty ' : 'Next level ';
    requestInterstitial();
  }

  function frame(time) {
    if (!gamePaused && !document.hidden) {
      updateAnimations(time);
      draw(time);
    }
    requestAnimationFrame(frame);
  }

  function showToast(message) {
    elements.toast.textContent = message;
    elements.toast.hidden = false;
    toastUntil = performance.now() + CONFIG.animation.toastMs;
  }

  function screenToStage(clientX, clientY) {
    return { x: (clientX - stageOffsetX) / stageScale, y: (clientY - stageOffsetY) / stageScale };
  }

  function pointerDown(event) {
    if (!state || state.status !== 'playing' || gamePaused || document.hidden) return;
    event.preventDefault();
    const stagePoint = screenToStage(event.clientX, event.clientY);
    const canvasRect = canvas.getBoundingClientRect();
    const canvasLeft = (canvasRect.left - stageOffsetX) / stageScale;
    const canvasTop = (canvasRect.top - stageOffsetY) / stageScale;
    const arrow = nearestArrow(stagePoint.x - canvasLeft, stagePoint.y - canvasTop);
    if (!arrow) return;
    elements.tutorial.hidden = true;
    playSound('click');
    if (vanisherArmed) {
      const result = Rules.vanishArrow(state, arrow.id);
      if (!result.events.length) return;
      vanisherArmed = false;
      hintedArrowId = null;
      state = result.state;
      processEvents(result.events);
      syncHud();
      return;
    }
    const result = Rules.applyTap(state, arrow.id);
    if (!result.events.length) return;
    if (result.events.some(item => item.type === 'removed' && item.arrow.id === hintedArrowId)) hintedArrowId = null;
    state = result.state;
    processEvents(result.events);
    syncHud();
  }

  function nearestArrow(x, y) {
    let nearest = null;
    let closest = layout.cell * CONFIG.hitRadius;
    for (const arrow of state.alive) {
      for (let index = 0; index < arrow.cells.length; index += 1) {
        const point = pointForCell(arrow.cells[index], 0, 0);
        const distance = Math.hypot(point.x - x, point.y - y);
        if (distance < closest) { closest = distance; nearest = arrow; }
      }
    }
    return nearest;
  }

  function processEvents(events) {
    const now = performance.now();
    events.forEach(event => {
      if (event.type === 'removed') {
        animateSlide(event.arrow, CONFIG.animation.slideMs);
        playSound('move');
      } else if (event.type === 'blocked') {
        blockedArrowIds.add(event.arrow.id);
        bumpAnimations.push({ id: event.arrow.id, started: now, duration: CONFIG.animation.bumpMs, progress: 0 });
        heartPop = { index: state.hearts, started: now };
        playSound('blocked');
        if (navigator.vibrate) navigator.vibrate(45);
      } else if (event.type === 'won') {
        winSave = recordWin();
        sendLevelMessage('level_completed');
        winStarted = now;
        spawnConfetti(now);
        playSound('win');
      } else if (event.type === 'lost') {
        playSound('lose');
      }
    });
  }

  async function recordWin() {
    const next = Math.min(Rules.CONFIG.levelsPerDifficulty + 1, state.levelNumber + 1);
    progress.levels[state.difficulty] = Math.max(progress.levels[state.difficulty], next);
    await saveProgress();
  }

  function spawnConfetti(time) {
    particles = [];
    const centerX = layout.width / 2;
    const centerY = layout.height * 0.42;
    for (let index = 0; index < 68; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.04 + Math.random() * 0.22;
      particles.push({
        x: centerX, y: centerY, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.08,
        spin: (Math.random() - 0.5) * 0.012, size: 4 + Math.random() * 6, started: time,
        life: CONFIG.animation.confettiMs, color: cssColor('--ui')
      });
    }
  }

  function spawnEscapeBurst(arrow, time) {
    const direction = arrowDirection(arrow);
    const headCell = arrow.cells[arrow.cells.length - 1];
    const inset = layout.cell * 0.18;
    const x = direction.dx > 0 ? layout.width - inset : direction.dx < 0 ? inset : (headCell.x + 0.5) * layout.cell;
    const y = direction.dy > 0 ? layout.height - inset : direction.dy < 0 ? inset : (headCell.y + 0.5) * layout.cell;
    for (let index = 0; index < 24; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.05 + Math.random() * 0.14;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.015,
        spin: (Math.random() - 0.5) * 0.025, size: 4 + Math.random() * 5,
        started: time, life: CONFIG.animation.escapeParticleMs,
        color: `hsl(${Math.floor(Math.random() * 360)} 96% 58%)`
      });
    }
  }

  function nextLevel() {
    if (state.levelNumber >= Rules.CONFIG.levelsPerDifficulty) {
      resetAnimations();
      elements.complete.hidden = true;
      setScreen('difficulty');
      return;
    }
    state = createState(state.difficulty, state.levelNumber + 1, state);
    sendLevelMessage('level_started');
    resetAnimations();
    elements.complete.hidden = true;
    elements.failed.hidden = true;
    resizeCanvas();
    syncHud();
    setTutorial();
  }

  function retryLevel() {
    state = createState(state.difficulty, state.levelNumber, state);
    sendLevelMessage('level_started');
    resetAnimations();
    elements.failed.hidden = true;
    resizeCanvas();
    syncHud();
    setTutorial();
  }

  function playSound(name) {
    if (!soundEnabled || gamePaused || document.hidden || !CONFIG.sound[name]) return;
    playBackgroundMusic();
    try {
      let player = audioPlayers.get(name);
      if (!player) {
        player = new Audio(encodeURI(CONFIG.sound[name]));
        player.preload = 'auto';
        audioPlayers.set(name, player);
      }
      player.currentTime = 0;
      player.play().catch(() => {});
    } catch (error) {
      audioPlayers.delete(name);
    }
  }

  function runDebugTests() {
    const rows = [];
    for (const name of DIFFICULTIES) {
      for (let sample = 0; sample < 50; sample += 1) {
        const levelNumber = (sample % Rules.CONFIG.levelsPerDifficulty) + 1;
        const started = performance.now();
        const level = Rules.generateLevel(name, levelNumber);
        const elapsed = performance.now() - started;
        const solvable = Rules.isSolvable(level);
        rows.push({ difficulty: name, level: levelNumber, fillPercent: Number((level.fillRatio * 100).toFixed(1)), arrows: level.arrows.length, blockedPercent: Number((level.blockedRatio * 100).toFixed(1)), generationMs: Number(elapsed.toFixed(2)), solvable });
        if (!solvable) console.error('Unsolvable generated level', name, levelNumber);
      }
    }
    console.table(rows);
    console.info(`Generated ${rows.length} samples; solvable: ${rows.every(row => row.solvable)}`);
    return rows;
  }

  function bindButtons() {
    document.getElementById('play-button').addEventListener('click', () => { playSound('click'); setScreen('difficulty'); });
    document.getElementById('exit-button').addEventListener('click', () => { playSound('click'); setScreen('thanks'); });
    document.getElementById('difficulty-back').addEventListener('click', () => { playSound('click'); setScreen('menu'); });
    document.getElementById('menu-button').addEventListener('click', () => { playSound('click'); setScreen('menu'); });
    document.getElementById('game-menu-button').addEventListener('click', () => { playSound('click'); requestInterstitial(); setScreen('menu'); });
    document.querySelectorAll('.difficulty-button').forEach(button => button.addEventListener('click', () => { playSound('click'); startDifficulty(button.dataset.difficulty); }));
    elements.soundButton.addEventListener('click', () => {
      state = { ...state, soundOn: !state.soundOn };
      syncHud();
      if (soundEnabled) playBackgroundMusic();
      else stopAudio();
      saveProgress();
    });
    elements.hintButton.addEventListener('click', () => requestPowerup('hint'));
    elements.vanisherButton.addEventListener('click', () => requestPowerup('arrow_vanisher'));
    elements.nextButton.addEventListener('click', nextLevel);
    document.getElementById('retry-button').addEventListener('click', retryLevel);
    canvas.addEventListener('pointerdown', pointerDown);
    window.addEventListener('resize', fitStage);
    window.addEventListener('orientationchange', fitStage);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', fitStage);
    window.addEventListener('pagehide', stopAudio);
    document.addEventListener('visibilitychange', updatePausedState);
  }

  async function start() {
    await initializeBridge();
    soundEnabled = progress.soundOn && platformAudioEnabled;
    bindButtons();
    setScreen('menu');
    stage.hidden = false;
    fitStage();
    window.runArrowvineDebugTests = runDebugTests;
    requestAnimationFrame(frame);
    requestAnimationFrame(() => sendPlatformMessage('game_ready'));
  }

  start();
}());