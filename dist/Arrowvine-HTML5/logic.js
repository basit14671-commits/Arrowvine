(function () {
  'use strict';

  const CONFIG = Object.freeze({
    startingHearts: 3,
    levelsPerDifficulty: 30,
    generationAttempts: 50,
    failedPlacements: 200,
    difficulties: Object.freeze({
      easy: Object.freeze({ cols: 10, rows: 12, fill: 0.70, minLength: 3, maxLength: 8, trapMin: 0.15, trapMax: 0.25, minWalls: 0, maxWalls: 0 }),
      medium: Object.freeze({ cols: 12, rows: 15, fill: 0.80, minLength: 4, maxLength: 12, trapMin: 0.30, trapMax: 0.40, minWalls: 0, maxWalls: 0 }),
      hard: Object.freeze({ cols: 14, rows: 18, fill: 0.88, minLength: 5, maxLength: 16, trapMin: 0.45, trapMax: 0.55, minWalls: 3, maxWalls: 6 }),
      extraHard: Object.freeze({ cols: 16, rows: 22, fill: 0.92, minLength: 6, maxLength: 22, trapMin: 0.55, trapMax: 0.65, minWalls: 6, maxWalls: 10 })
    })
  });

  const Direction = Object.freeze({
    up: Object.freeze({ name: 'up', dx: 0, dy: -1 }),
    down: Object.freeze({ name: 'down', dx: 0, dy: 1 }),
    left: Object.freeze({ name: 'left', dx: -1, dy: 0 }),
    right: Object.freeze({ name: 'right', dx: 1, dy: 0 })
  });
  const directions = [Direction.up, Direction.down, Direction.left, Direction.right];
  const difficultyNames = Object.keys(CONFIG.difficulties);

  function mulberry32(seed) {
    let value = seed >>> 0;
    return function random() {
      value += 0x6D2B79F5;
      let next = value;
      next = Math.imul(next ^ (next >>> 15), next | 1);
      next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
      return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function getDifficulty(key, levelNumber) {
    const name = CONFIG.difficulties[key] ? key : 'easy';
    const base = CONFIG.difficulties[name];
    const level = Math.max(1, Math.min(CONFIG.levelsPerDifficulty, Math.floor(levelNumber) || 1));
    const progress = (level - 1) / (CONFIG.levelsPerDifficulty - 1);
    return {
      name, levelNumber: level, cols: base.cols, rows: base.rows,
      fill: Math.min(0.97, base.fill + progress * 0.06),
      minLength: base.minLength,
      maxLength: Math.min(base.maxLength, base.minLength + 1 + Math.floor((level - 1) / 5)),
      trapMin: base.trapMin, trapMax: base.trapMax,
      minWalls: base.minWalls, maxWalls: base.maxWalls
    };
  }

  function cellKey(x, y) { return `${x},${y}`; }

  function randomInteger(random, minimum, maximum) {
    return minimum + Math.floor(random() * (maximum - minimum + 1));
  }

  function shuffleDirections(random) {
    const result = directions.slice();
    for (let index = result.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [result[index], result[swap]] = [result[swap], result[index]];
    }
    return result;
  }

  function directionForStep(previous, last) {
    return directions.find(direction => previous.x + direction.dx === last.x && previous.y + direction.dy === last.y);
  }

  function buildCellIndex(arrows) {
    const index = new Map();
    arrows.forEach(arrow => arrow.cells.forEach(cell => index.set(cellKey(cell.x, cell.y), arrow.id)));
    return index;
  }

  function rayBlocker(arrow, cellIndex, width, height, walls) {
    let x = arrow.cells[arrow.cells.length - 1].x + arrow.direction.dx;
    let y = arrow.cells[arrow.cells.length - 1].y + arrow.direction.dy;
    while (x >= 0 && x < width && y >= 0 && y < height) {
      if (walls.has(cellKey(x, y))) return 'wall';
      if (cellIndex.has(cellKey(x, y))) {
        const blockerId = cellIndex.get(cellKey(x, y));
        if (blockerId !== arrow.id) return blockerId;
      }
      x += arrow.direction.dx;
      y += arrow.direction.dy;
    }
    return null;
  }

  function findBlocker(arrow, aliveArrows, width, height, walls) {
    return rayBlocker(arrow, buildCellIndex(aliveArrows), width, height, walls);
  }

  function removeArrow(aliveArrows, arrowId) {
    return aliveArrows.filter(arrow => arrow.id !== arrowId);
  }

  function isSolvable(level) {
    const alive = level.arrows.slice();
    while (alive.length) {
      const cellIndex = buildCellIndex(alive);
      const freeIndex = alive.findIndex(arrow => rayBlocker(arrow, cellIndex, level.width, level.height, level.walls) === null);
      if (freeIndex < 0) return false;
      alive.splice(freeIndex, 1);
    }
    return true;
  }

  function countBlocked(level) {
    const cellIndex = buildCellIndex(level.arrows);
    return level.arrows.reduce((count, arrow) => count + (rayBlocker(arrow, cellIndex, level.width, level.height, level.walls) === null ? 0 : 1), 0);
  }

  function hasAnyOpenRay(width, height, walls) {
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        if (walls.has(cellKey(x, y))) continue;
        for (const direction of directions) {
          let rayX = x + direction.dx;
          let rayY = y + direction.dy;
          while (rayX >= 0 && rayX < width && rayY >= 0 && rayY < height && !walls.has(cellKey(rayX, rayY))) {
            rayX += direction.dx;
            rayY += direction.dy;
          }
          if (rayX < 0 || rayX >= width || rayY < 0 || rayY >= height) return true;
        }
      }
    }
    return false;
  }

  function randomWalls(spec, random) {
    const walls = new Set();
    const target = randomInteger(random, spec.minWalls, spec.maxWalls);
    for (let attempt = 0; walls.size < target && attempt < target * 30; attempt += 1) {
      const x = randomInteger(random, 1, spec.cols - 2);
      const y = randomInteger(random, 1, spec.rows - 2);
      const key = cellKey(x, y);
      if (walls.has(key)) continue;
      walls.add(key);
      if (!hasAnyOpenRay(spec.cols, spec.rows, walls)) walls.delete(key);
    }
    return walls;
  }

  function rayIsClear(arrow, width, height, occupied, walls) {
    let x = arrow.cells[arrow.cells.length - 1].x + arrow.direction.dx;
    let y = arrow.cells[arrow.cells.length - 1].y + arrow.direction.dy;
    while (x >= 0 && x < width && y >= 0 && y < height) {
      const key = cellKey(x, y);
      if (occupied.has(key) || walls.has(key)) return false;
      x += arrow.direction.dx;
      y += arrow.direction.dy;
    }
    return true;
  }

  function randomFreeCell(spec, occupied, random) {
    const total = spec.cols * spec.rows;
    for (let attempt = 0; attempt < 48; attempt += 1) {
      const cellNumber = Math.floor(random() * total);
      const x = cellNumber % spec.cols;
      const y = Math.floor(cellNumber / spec.cols);
      if (!occupied.has(cellKey(x, y))) return { x, y };
    }
    for (let cellNumber = 0; cellNumber < total; cellNumber += 1) {
      const x = cellNumber % spec.cols;
      const y = Math.floor(cellNumber / spec.cols);
      if (!occupied.has(cellKey(x, y))) return { x, y };
    }
    return null;
  }

  function makeArrow(id, spec, occupied, walls, random) {
    const start = randomFreeCell(spec, occupied, random);
    if (!start) return null;
    const length = randomInteger(random, spec.minLength, spec.maxLength);
    const cells = [start];
    const visited = new Set([cellKey(start.x, start.y)]);
    while (cells.length < length) {
      const current = cells[cells.length - 1];
      const nextDirection = shuffleDirections(random).find(direction => {
        const x = current.x + direction.dx;
        const y = current.y + direction.dy;
        const key = cellKey(x, y);
        return x >= 0 && x < spec.cols && y >= 0 && y < spec.rows && !occupied.has(key) && !walls.has(key) && !visited.has(key);
      });
      if (!nextDirection) return null;
      const nextCell = { x: current.x + nextDirection.dx, y: current.y + nextDirection.dy };
      cells.push(nextCell);
      visited.add(cellKey(nextCell.x, nextCell.y));
    }
    const direction = directionForStep(cells[cells.length - 2], cells[cells.length - 1]);
    const arrow = { id, cells, direction };
    return rayIsClear(arrow, spec.cols, spec.rows, occupied, walls) ? arrow : null;
  }

  function buildLevel(spec, random) {
    const walls = randomWalls(spec, random);
    const occupied = new Set(walls);
    const arrows = [];
    const targetCells = Math.floor(spec.cols * spec.rows * spec.fill);
    let occupiedArrowCells = 0;
    let failed = 0;
    while (occupiedArrowCells < targetCells && failed < CONFIG.failedPlacements) {
      const arrow = makeArrow(arrows.length, spec, occupied, walls, random);
      if (!arrow) { failed += 1; continue; }
      arrows.push(arrow);
      arrow.cells.forEach(cell => occupied.add(cellKey(cell.x, cell.y)));
      occupiedArrowCells += arrow.cells.length;
      failed = 0;
    }
    return makeLevelData(spec, arrows, walls, occupiedArrowCells);
  }

  function makeLevelData(spec, arrows, walls, occupiedArrowCells) {
    const level = {
      difficulty: spec.name,
      levelNumber: spec.levelNumber,
      width: spec.cols,
      height: spec.rows,
      cols: spec.cols,
      rows: spec.rows,
      fillTarget: spec.fill,
      arrows,
      walls,
      fillRatio: occupiedArrowCells / (spec.cols * spec.rows)
    };
    level.blockedCount = countBlocked(level);
    level.blockedRatio = arrows.length ? level.blockedCount / arrows.length : 0;
    return level;
  }

  function isValidLevel(level) {
    const occupied = new Set(level.walls);
    const ids = new Set();
    for (const arrow of level.arrows) {
      if (ids.has(arrow.id) || !arrow.direction || arrow.cells.length < 2) return false;
      ids.add(arrow.id);
      for (let index = 0; index < arrow.cells.length; index += 1) {
        const cell = arrow.cells[index];
        const key = cellKey(cell.x, cell.y);
        if (cell.x < 0 || cell.x >= level.width || cell.y < 0 || cell.y >= level.height || occupied.has(key)) return false;
        occupied.add(key);
      }
      const expected = directionForStep(arrow.cells[arrow.cells.length - 2], arrow.cells[arrow.cells.length - 1]);
      if (!expected || expected.dx !== arrow.direction.dx || expected.dy !== arrow.direction.dy) return false;
    }
    return true;
  }

  function easyFallback(levelNumber) {
    const spec = getDifficulty('easy', levelNumber);
    const arrows = [1, 5, 9].map((row, id) => ({
      id,
      cells: [{ x: 1, y: row }, { x: 2, y: row }, { x: 3, y: row }],
      direction: Direction.right
    }));
    return makeLevelData(spec, arrows, new Set(), arrows.length * 3);
  }

  function generateLevel(difficultyName, levelNumber) {
    const name = CONFIG.difficulties[difficultyName] ? difficultyName : 'easy';
    const spec = getDifficulty(name, levelNumber);
    let lastValid = null;
    for (let attempt = 0; attempt < CONFIG.generationAttempts; attempt += 1) {
      const seedText = attempt === 0 ? `${name}-${spec.levelNumber}` : `${name}-${spec.levelNumber}-${attempt}`;
      const level = buildLevel(spec, mulberry32(hashString(seedText)));
      if (!isValidLevel(level) || !isSolvable(level)) continue;
      lastValid = level;
      if (level.blockedRatio < spec.trapMin || level.blockedRatio > spec.trapMax) continue;
      return level;
    }
    return lastValid || easyFallback(spec.levelNumber);
  }

  function applyTap(state, arrowId) {
    if (state.status !== 'playing') return { state, events: [] };
    const arrow = state.alive.find(item => item.id === arrowId);
    if (!arrow) return { state, events: [] };
    const blocker = findBlocker(arrow, state.alive, state.level.width, state.level.height, state.level.walls);
    if (blocker !== null) {
      const hearts = Math.max(0, state.hearts - 1);
      const status = hearts === 0 ? 'lost' : 'playing';
      return { state: { ...state, hearts, status }, events: [{ type: 'blocked', arrow, blocker }, ...(status === 'lost' ? [{ type: 'lost' }] : [])] };
    }
    const alive = removeArrow(state.alive, arrowId);
    const won = alive.length === 0;
    const nextState = { ...state, alive, status: won ? 'won' : 'playing' };
    const events = [{ type: 'removed', arrow }];
    if (won) events.push({ type: 'won' });
    return { state: nextState, events };
  }

  function findHintArrow(state) {
    if (state.status !== 'playing') return null;
    return state.alive.find(arrow => findBlocker(arrow, state.alive, state.level.width, state.level.height, state.level.walls) === null) || null;
  }

  function vanishArrow(state, arrowId) {
    if (state.status !== 'playing') return { state, events: [] };
    const arrow = state.alive.find(item => item.id === arrowId);
    if (!arrow) return { state, events: [] };
    const alive = removeArrow(state.alive, arrowId);
    const won = alive.length === 0;
    const nextState = { ...state, alive, status: won ? 'won' : 'playing' };
    const events = [{ type: 'removed', arrow }];
    if (won) events.push({ type: 'won' });
    return { state: nextState, events };
  }

  window.ArrowVineRules = Object.freeze({
    CONFIG, Direction, difficultyNames, getDifficulty, mulberry32, hashString,
    findBlocker, removeArrow, isSolvable, countBlocked, generateLevel, isValidLevel, applyTap,
    findHintArrow, vanishArrow
  });
}());