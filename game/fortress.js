(() => {
  const shell = document.querySelector(".arena-shell");
  if (!shell) return;

  const params = new URLSearchParams(window.location.search);
  const mode = params.get("mode") === "multi" ? "multi" : "local";
  const requestedRole = params.get("role");
  const role =
    requestedRole === "host"
      ? "host"
      : requestedRole === "spectator"
        ? "spectator"
        : "client";
  const assetVersion = params.get("v") || "20260530bd";
  const world = { width: 5200, height: 1080 };
  const gravity = 300;
  const powerMin = 30;
  const powerMax = 170;
  const defaultPower = 145;
  const powerStep = 5;
  const projectileBaseSpeed = 260;
  const projectilePowerScale = 6.25;
  const moveBudgetMax = 130;
  const moveCost = 10;
  const defaultWeapon = "standard";
  const weaponOrder = ["standard", "impact", "burst", "split", "drill"];
  const supplyKinds = {
    repair: { label: "수리", color: "#55e68f" },
    shield: { label: "보호막", color: "#69dcff" },
    power: { label: "강화탄", color: "#ffd166" },
  };
  const weapons = {
    standard: {
      key: "Z",
      name: "표준탄",
      desc: "균형",
      speed: 1,
      radius: 52,
      damage: 34,
      carve: 1,
      color: "#111827",
    },
    impact: {
      key: "X",
      name: "강타탄",
      desc: "직격",
      speed: 0.95,
      radius: 42,
      damage: 50,
      carve: 0.82,
      color: "#ff5f6d",
    },
    burst: {
      key: "C",
      name: "광역탄",
      desc: "범위",
      speed: 0.92,
      radius: 78,
      damage: 26,
      carve: 1.05,
      color: "#69dcff",
    },
    split: {
      key: "V",
      name: "분열탄",
      desc: "3분열",
      speed: 1.02,
      radius: 36,
      damage: 22,
      carve: 0.68,
      color: "#b987ff",
      splitAt: 0.72,
      childRadius: 30,
      childDamage: 17,
      childCarve: 0.56,
    },
    drill: {
      key: "B",
      name: "굴착탄",
      desc: "지형",
      speed: 1.05,
      radius: 48,
      damage: 30,
      carve: 1.55,
      color: "#8b5a2b",
    },
  };
  const vehiclePalettes = [
    {
      body: "#38d6b0",
      bodyDark: "#18866f",
      trim: "#d9fff5",
      tread: "#182a32",
      accent: "#ffe066",
      glow: "rgba(56, 214, 176, 0.36)",
    },
    {
      body: "#ffb84a",
      bodyDark: "#b96a24",
      trim: "#fff1c2",
      tread: "#32242a",
      accent: "#ff6b6b",
      glow: "rgba(255, 184, 74, 0.36)",
    },
  ];

  document.title = mode === "multi" ? "포트리스 멀티" : "포트리스 혼자하기";
  shell.className = "fortress-shell";
  shell.innerHTML = `
    <canvas id="fortressCanvas" class="fortress-canvas" aria-label="포트리스 전장"></canvas>
    <section class="hud fortress-panel" id="fortressPanel" aria-label="포트리스 조작">
      <div class="fortress-brand">
        <div>
          <h1>${mode === "multi" ? "포트리스 멀티" : "포트리스 혼자하기"}</h1>
          <p id="fortressStatus">준비 중</p>
        </div>
        <button
          id="fortressToggle"
          class="hud-toggle"
          type="button"
          aria-label="조작 패널 접기"
          aria-expanded="true"
        >
          <span></span>
          <span></span>
          <span></span>
        </button>
      </div>
      <div class="fortress-readout">
        <span>내 역할<strong id="fortressRole">-</strong></span>
        <span>턴<strong id="fortressTurn">P1</strong></span>
        <span>바람<strong id="fortressWind">0</strong></span>
        <span>포각<strong id="fortressAngle">45도</strong></span>
        <span>파워<strong id="fortressPower">145</strong></span>
        <span>이동<strong id="fortressMove">100</strong></span>
        <span>탄종<strong id="fortressWeapon">표준탄</strong></span>
      </div>
      <div class="fortress-buttons">
        <button type="button" id="moveLeftButton">이동(←)</button>
        <button type="button" id="angleUp">포각(↑)</button>
        <button type="button" id="moveRightButton">이동(→)</button>
        <button type="button" id="powerDown">파워-(A)</button>
        <button type="button" id="fireButton">발사(Space)</button>
        <button type="button" id="powerUp">파워+(D)</button>
        <button type="button" id="angleDown">포각(↓)</button>
        <button type="button" id="restartButton">재시작(R)</button>
      </div>
      <div class="fortress-items">
        <button type="button" id="repairButton">수리(1)</button>
        <button type="button" id="shieldButton">보호막(2)</button>
        <button type="button" id="powerShotButton">강화탄(3)</button>
      </div>
      <div class="fortress-weapons" aria-label="탄종 선택">
        <button type="button" id="weaponStandard" data-weapon="standard">Z 표준탄</button>
        <button type="button" id="weaponImpact" data-weapon="impact">X 강타탄</button>
        <button type="button" id="weaponBurst" data-weapon="burst">C 광역탄</button>
        <button type="button" id="weaponSplit" data-weapon="split">V 분열탄</button>
        <button type="button" id="weaponDrill" data-weapon="drill">B 굴착탄</button>
      </div>
    </section>
    <section class="hud fortress-message" aria-label="플레이어 상태">
      <h2>플레이어</h2>
      <p id="playerOneStatus"></p>
      <p id="playerTwoStatus"></p>
    </section>
    <section class="hud fortress-help" aria-label="조작법">
      ←/→: 이동 · ↑/↓: 포각 · A/D: 파워 · Space: 발사 · Z/X/C/V/B: 탄종 · 1/2/3: 아이템
    </section>
    <section
      class="hud net-info collapsed"
      id="netInfoPanel"
      aria-label="network connection info"
    >
      <button
        id="netInfoToggle"
        class="net-info-toggle"
        type="button"
        aria-label="접속 정보 열기"
        aria-expanded="false"
        title="접속 정보"
      >
        i
      </button>
      <div class="net-info-body">
        <h2>접속 정보</h2>
        <dl>
          <dt>게임</dt>
          <dd id="netInfoGame">-</dd>
          <dt>현재 화면</dt>
          <dd id="netInfoPage">-</dd>
          <dt>서버 연결</dt>
          <dd id="netInfoServer">-</dd>
          <dt>초대 링크</dt>
          <dd id="netInfoShare">-</dd>
        </dl>
        <p id="netInfoWarning"></p>
        <button id="netInfoCopy" type="button">초대 링크 복사</button>
      </div>
    </section>
  `;

  const canvas = document.getElementById("fortressCanvas");
  const ctx = canvas.getContext("2d");
  const ui = {
    status: document.getElementById("fortressStatus"),
    role: document.getElementById("fortressRole"),
    turn: document.getElementById("fortressTurn"),
    wind: document.getElementById("fortressWind"),
    angle: document.getElementById("fortressAngle"),
    power: document.getElementById("fortressPower"),
    move: document.getElementById("fortressMove"),
    weapon: document.getElementById("fortressWeapon"),
    panel: document.getElementById("fortressPanel"),
    toggle: document.getElementById("fortressToggle"),
    p1: document.getElementById("playerOneStatus"),
    p2: document.getElementById("playerTwoStatus"),
    moveLeft: document.getElementById("moveLeftButton"),
    moveRight: document.getElementById("moveRightButton"),
    repair: document.getElementById("repairButton"),
    shield: document.getElementById("shieldButton"),
    powerShot: document.getElementById("powerShotButton"),
    weaponButtons: Array.from(document.querySelectorAll("[data-weapon]")),
    controls: [
      "moveLeftButton",
      "moveRightButton",
      "angleDown",
      "angleUp",
      "powerDown",
      "powerUp",
      "fireButton",
      "repairButton",
      "shieldButton",
      "powerShotButton",
      "weaponStandard",
      "weaponImpact",
      "weaponBurst",
      "weaponSplit",
      "weaponDrill",
    ].map((id) => document.getElementById(id)),
  };
  const netInfo = {
    panel: document.getElementById("netInfoPanel"),
    toggle: document.getElementById("netInfoToggle"),
    copy: document.getElementById("netInfoCopy"),
    game: document.getElementById("netInfoGame"),
    page: document.getElementById("netInfoPage"),
    server: document.getElementById("netInfoServer"),
    share: document.getElementById("netInfoShare"),
    warning: document.getElementById("netInfoWarning"),
  };

  let socket = null;
  let mySlot = mode === "multi" ? -1 : 0;
  let lastFrame = performance.now();
  let nextSupplyId = 1;
  let state = createInitialState();
  let latestShareUrl = "";
  let netInfoCopyTimer = 0;
  const camera = { x: 0, y: 0, scale: 1 };

  function weaponConfig(key) {
    return weapons[key] || weapons[defaultWeapon];
  }

  function normalizePlayer(player) {
    player.moveLeft = Number.isFinite(Number(player.moveLeft))
      ? Number(player.moveLeft)
      : moveBudgetMax;
    player.weapon = weapons[player.weapon] ? player.weapon : defaultWeapon;
    player.items = player.items || { repair: 1, shield: 1, power: 1 };
    player.fallDamage = Number(player.fallDamage || 0);
    player.fallFlash = Number(player.fallFlash || 0);
    return player;
  }

  function normalizeState(nextState) {
    nextState.players.forEach(normalizePlayer);
    if (!Array.isArray(nextState.impactMarks)) nextState.impactMarks = [];
    if (!Array.isArray(nextState.supplyCrates)) nextState.supplyCrates = [];
    if (!Array.isArray(nextState.projectiles)) {
      nextState.projectiles = nextState.projectile
        ? [nextState.projectile]
        : [];
    }
    nextState.projectile = nextState.projectiles[0] || null;
    nextState.turnLocked = Boolean(nextState.turnLocked);
    return nextState;
  }

  function hasProjectiles() {
    return (state.projectiles || []).length > 0 || !!state.projectile;
  }

  function createInitialState() {
    const players = [
      createPlayer("P1", "#53e2a8", 420, 45, 8, 82),
      createPlayer("P2", "#ffbc54", 4780, 135, 98, 172),
    ];
    const terrain = buildTerrain();
    placePlayers(players, terrain);
    nextSupplyId = 1;
    return normalizeState({
      world,
      terrain,
      players,
      turn: 0,
      turnCount: 1,
      wind: randomWind(),
      projectile: null,
      projectiles: [],
      explosion: null,
      impactMarks: [],
      supplyCrates: [createSupplyCrate(terrain, true, players)],
      gameOver: false,
      ready: true,
      status: "P1 턴. 이동, 포각, 파워를 조절하세요.",
    });
  }

  function createPlayer(name, color, x, angle, minAngle, maxAngle) {
    return {
      name,
      color,
      x,
      y: 0,
      angle,
      minAngle,
      maxAngle,
      power: defaultPower,
      moveLeft: moveBudgetMax,
      weapon: defaultWeapon,
      health: 100,
      shield: false,
      fallDamage: 0,
      fallFlash: 0,
      activeItem: "",
      items: { repair: 1, shield: 1, power: 1 },
      connected: true,
    };
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function randomWind() {
    return Math.round((Math.random() * 2 - 1) * 70);
  }

  function buildTerrain() {
    const terrain = [];
    for (let x = 0; x <= world.width; x += 1) {
      const y =
        770 +
        Math.sin(x / 135) * 62 +
        Math.sin(x / 57) * 28 +
        Math.sin(x / 310) * 48 +
        Math.sin(x / 730) * 76;
      terrain.push(clamp(Math.round(y), 560, world.height - 85));
    }
    for (let pass = 0; pass < 4; pass += 1) {
      for (let x = 1; x < terrain.length - 1; x += 1) {
        terrain[x] = Math.round(
          (terrain[x - 1] + terrain[x] * 2 + terrain[x + 1]) / 4,
        );
      }
    }
    return terrain;
  }

  function terrainAt(terrain, x) {
    return terrain[clamp(Math.round(x), 0, world.width)] || world.height;
  }

  function placePlayers(players, terrain) {
    players.forEach((player) => {
      player.y = terrainAt(terrain, player.x) - 18;
    });
  }

  function placeSupplyCrates(terrain, crates) {
    (crates || []).forEach((crate) => {
      crate.y = terrainAt(terrain, crate.x) - 27;
    });
  }

  function createSupplyCrate(terrain, centered = false, players = []) {
    const kind = weightedSupplyKind();
    let x = centered
      ? world.width / 2
      : 360 + Math.random() * (world.width - 720);
    for (
      let attempt = 0;
      !centered && attempt < 40 && players.length;
      attempt += 1
    ) {
      x = 360 + Math.random() * (world.width - 720);
      if (players.every((player) => Math.abs(player.x - x) > 170)) break;
    }
    return {
      id: nextSupplyId++,
      x,
      y: terrainAt(terrain, x) - 27,
      kind,
    };
  }

  function weightedSupplyKind() {
    const roll = Math.random();
    if (roll < 0.46) return "repair";
    if (roll < 0.74) return "shield";
    return "power";
  }

  function currentPlayer() {
    return state.players[state.turn];
  }

  function canControl() {
    return (
      state.ready &&
      !state.gameOver &&
      !hasProjectiles() &&
      !state.turnDelayAt &&
      !state.turnLocked &&
      (mode === "local" || mySlot === state.turn)
    );
  }

  function resetLocalGame() {
    state = createInitialState();
  }

  function action(type, payload = {}) {
    if (type === "reset") {
      if (mode === "multi") sendAction({ action: "reset" });
      else resetLocalGame();
      syncUi();
      return;
    }
    if (!canControl()) return;
    if (mode === "multi") {
      sendAction({ action: type, ...payload });
      return;
    }
    runLocalAction(type, payload);
    syncUi();
  }

  function runLocalAction(type, payload) {
    if (type === "move") movePlayer(payload.delta);
    if (type === "angle") adjustAngle(payload.delta);
    if (type === "power") adjustPower(payload.delta);
    if (type === "weapon") selectWeapon(payload.weapon);
    if (type === "fire") fire();
    if (type === "item") useItem(payload.item);
  }

  function movePlayer(delta) {
    const player = currentPlayer();
    const other = state.players[state.turn === 0 ? 1 : 0];
    if ((player.moveLeft || 0) < moveCost) {
      state.status = `${player.name} 이동 게이지가 부족합니다.`;
      return;
    }
    const nextX = clamp(player.x + delta, 50, world.width - 50);
    if (Math.abs(nextX - other.x) < 72) return;
    player.x = nextX;
    player.y = terrainAt(state.terrain, player.x) - 18;
    player.moveLeft = Math.max(0, (player.moveLeft || 0) - moveCost);
    collectSupplyCrates(player);
  }

  function adjustAngle(delta) {
    const player = currentPlayer();
    player.angle = clamp(
      player.angle + delta,
      player.minAngle,
      player.maxAngle,
    );
  }

  function adjustPower(delta) {
    const player = currentPlayer();
    player.power = clamp(player.power + delta, powerMin, powerMax);
  }

  function projectileSpeed(player, weapon) {
    return (
      (projectileBaseSpeed +
        Number(player.power || defaultPower) * projectilePowerScale) *
      Number(weapon?.speed || 1)
    );
  }

  function selectWeapon(weapon) {
    if (!weapons[weapon]) return;
    const player = currentPlayer();
    player.weapon = weapon;
    state.status = `${player.name} ${weaponConfig(weapon).name} 선택.`;
  }

  function useItem(item) {
    const player = currentPlayer();
    if (!player.items[item]) return;

    if (item === "repair") {
      player.items.repair -= 1;
      player.health = Math.min(100, player.health + 25);
      state.status = `${player.name} 체력 25 회복.`;
      finishTurnSoon();
      return;
    }

    if (item === "shield") {
      player.items.shield -= 1;
      player.shield = true;
      state.status = `${player.name} 보호막 사용.`;
      finishTurnSoon();
      return;
    }

    player.activeItem = player.activeItem === "power" ? "" : "power";
    state.status = player.activeItem
      ? `${player.name} 강화탄 장전.`
      : `${player.name} 강화탄 취소.`;
  }

  function collectSupplyCrates(player) {
    let collected = null;
    state.supplyCrates = (state.supplyCrates || []).filter((crate) => {
      if (
        !collected &&
        Math.hypot(player.x - crate.x, player.y - crate.y) < 42
      ) {
        collected = crate;
        return false;
      }
      return true;
    });
    if (!collected) return;
    const kind = supplyKinds[collected.kind] ? collected.kind : "repair";
    player.items[kind] = (player.items[kind] || 0) + 1;
    state.status = `${player.name} 보급상자 획득: ${supplyKinds[kind].label} +1`;
  }

  function fire() {
    const player = currentPlayer();
    const weaponKey = weapons[player.weapon] ? player.weapon : defaultWeapon;
    const weapon = weaponConfig(weaponKey);
    const radians = (player.angle * Math.PI) / 180;
    const speed = projectileSpeed(player, weapon);
    const powerShot = player.activeItem === "power" && player.items.power > 0;
    if (powerShot) player.items.power -= 1;
    player.activeItem = "";
    state.projectiles = [
      createProjectile({
        owner: state.turn,
        x: player.x + Math.cos(radians) * 31,
        y: player.y - 21 - Math.sin(radians) * 31,
        vx: Math.cos(radians) * speed,
        vy: -Math.sin(radians) * speed,
        weapon: weaponKey,
        powered: powerShot,
      }),
    ];
    state.projectile = state.projectiles[0];
    state.status = `${player.name} ${weapon.name} 발사.`;
  }

  function createProjectile({
    owner,
    x,
    y,
    vx,
    vy,
    weapon,
    powered = false,
    splitDone = false,
    radius,
    damage,
    carve,
    age = 0,
  }) {
    const config = weaponConfig(weapon);
    const boost = powered ? 1.22 : 1;
    return {
      owner,
      x,
      y,
      vx,
      vy,
      weapon,
      color: config.color,
      radius: radius || Math.round(config.radius * boost),
      damage: damage || Math.round(config.damage * boost),
      carve: carve || config.carve * (powered ? 1.14 : 1),
      splitAt: config.splitAt || 0,
      splitDone,
      age,
      trail: [[x, y]],
    };
  }

  function finishTurnSoon() {
    state.turnDelayAt = performance.now() + 650;
  }

  function nextTurn() {
    currentPlayer().activeItem = "";
    state.turn = state.turn === 0 ? 1 : 0;
    state.turnCount = (state.turnCount || 1) + 1;
    currentPlayer().moveLeft = moveBudgetMax;
    state.wind = randomWind();
    if (
      state.turnCount % 2 === 0 &&
      (state.supplyCrates || []).length < 3 &&
      Math.random() <= 0.58
    ) {
      state.supplyCrates.push(
        createSupplyCrate(state.terrain, false, state.players),
      );
    }
    state.turnDelayAt = 0;
    state.status = `${currentPlayer().name} 턴. 이동, 포각, 파워를 조절하세요.`;
  }

  function updateLocal(dt) {
    if (mode !== "local") return;
    if (state.turnDelayAt && performance.now() >= state.turnDelayAt) {
      nextTurn();
    }
    updateProjectiles(dt);
    state.players.forEach((player) => {
      player.fallFlash = Math.max(0, (player.fallFlash || 0) - dt);
    });
    if (state.explosion) {
      state.explosion.age += dt;
      if (state.explosion.age > 0.55) state.explosion = null;
    }
  }

  function updateProjectiles(dt) {
    const active = [];
    let exploded = false;
    for (const shot of state.projectiles || []) {
      shot.age += dt;
      shot.trail = [...(shot.trail || []), [shot.x, shot.y]].slice(-22);
      shot.vx += state.wind * 0.22 * dt;
      shot.vy += gravity * dt;
      shot.x += shot.vx * dt;
      shot.y += shot.vy * dt;

      if (shouldSplitProjectile(shot)) {
        active.push(...splitProjectile(shot));
        continue;
      }

      if (projectileHitPlayer(shot)) {
        exploded = true;
        continue;
      }

      if (shot.x < 0 || shot.x > world.width || shot.y > world.height) {
        explodeProjectile(
          shot,
          clamp(shot.x, 0, world.width),
          clamp(shot.y, 0, world.height),
        );
        exploded = true;
        continue;
      }

      if (shot.y >= terrainAt(state.terrain, shot.x)) {
        explodeProjectile(shot, shot.x, shot.y);
        exploded = true;
        continue;
      }

      active.push(shot);
    }
    state.projectiles = state.gameOver ? [] : active;
    state.projectile = state.projectiles[0] || null;
    if (exploded && !state.gameOver && state.projectiles.length === 0) {
      finishTurnSoon();
    }
  }

  function shouldSplitProjectile(shot) {
    return shot.splitAt && !shot.splitDone && shot.age >= shot.splitAt;
  }

  function splitProjectile(shot) {
    const speed = Math.hypot(shot.vx, shot.vy) * 0.92;
    const angle = Math.atan2(shot.vy, shot.vx);
    const config = weaponConfig("split");
    state.status = "분열탄이 갈라졌습니다.";
    return [-0.18, 0, 0.18].map((offset) =>
      createProjectile({
        owner: shot.owner,
        x: shot.x,
        y: shot.y,
        vx: Math.cos(angle + offset) * speed,
        vy: Math.sin(angle + offset) * speed,
        weapon: "split",
        splitDone: true,
        radius: config.childRadius,
        damage: config.childDamage,
        carve: config.childCarve,
        age: shot.age,
      }),
    );
  }

  function projectileHitPlayer(shot) {
    for (let index = 0; index < state.players.length; index += 1) {
      const player = state.players[index];
      if (index === shot.owner && shot.age < 0.18) continue;
      if (Math.hypot(shot.x - player.x, shot.y - player.y) <= 24) {
        explodeProjectile(shot, shot.x, shot.y);
        return true;
      }
    }
    return false;
  }

  function explodeProjectile(shot, x, y) {
    const previousY = state.players.map((player) => player.y);
    state.explosion = { x, y, radius: shot.radius, age: 0 };
    addImpactMark(x, y, shot.radius, shot.weapon);
    carveTerrain(x, y, shot.radius, shot.carve || 1);
    applyExplosionDamage(x, y, shot.radius, shot.damage);
    placePlayers(state.players, state.terrain);
    applyFallDamage(previousY);
    placeSupplyCrates(state.terrain, state.supplyCrates);
  }

  function addImpactMark(x, y, radius, weapon) {
    const config = weaponConfig(weapon);
    state.impactMarks = [
      ...(state.impactMarks || []),
      {
        x,
        y,
        radius,
        weapon: weapons[weapon] ? weapon : defaultWeapon,
        color: config.color,
      },
    ].slice(-18);
  }

  function carveTerrain(cx, cy, radius, carve = 1) {
    const start = clamp(Math.floor(cx - radius), 0, world.width);
    const end = clamp(Math.ceil(cx + radius), 0, world.width);
    for (let x = start; x <= end; x += 1) {
      const dx = x - cx;
      const depth =
        Math.sqrt(Math.max(0, radius * radius - dx * dx)) * 0.72 * carve;
      state.terrain[x] = clamp(
        Math.max(state.terrain[x], Math.round(cy + depth)),
        0,
        world.height - 30,
      );
    }
  }

  function applyExplosionDamage(cx, cy, radius, maxDamage) {
    const hits = [];
    state.players.forEach((player) => {
      const distance = Math.hypot(player.x - cx, player.y - cy);
      if (distance > radius + 24) return;
      let damage = Math.round(
        maxDamage * (1 - Math.min(distance, radius) / radius),
      );
      damage = Math.max(8, damage);
      if (player.shield) {
        damage = Math.ceil(damage * 0.45);
        player.shield = false;
      }
      player.health = Math.max(0, player.health - damage);
      hits.push(`${player.name} -${damage}`);
    });
    state.status = hits.length ? hits.join(", ") : "빗나감.";

    const loser = state.players.find((player) => player.health <= 0);
    if (loser) {
      state.gameOver = true;
      const winner = state.players.find((player) => player !== loser);
      state.status = `${winner.name} 승리. R 키로 다시 시작.`;
    }
  }

  function applyFallDamage(previousY) {
    if (state.gameOver) return;
    const hits = [];
    state.players.forEach((player, index) => {
      const fall = player.y - previousY[index];
      if (fall < 42 || player.health <= 0) {
        player.fallDamage = 0;
        return;
      }
      let damage = Math.min(28, Math.max(4, Math.round((fall - 32) / 6)));
      if (player.shield) {
        damage = Math.ceil(damage * 0.45);
        player.shield = false;
      }
      player.health = Math.max(0, player.health - damage);
      player.fallDamage = damage;
      player.fallFlash = 1.05;
      hits.push(`${player.name} 낙하 -${damage}`);
    });
    if (hits.length) {
      state.status = state.status
        ? `${state.status} · ${hits.join(", ")}`
        : hits.join(", ");
    }
    const loser = state.players.find((player) => player.health <= 0);
    if (loser) {
      state.gameOver = true;
      const winner = state.players.find((player) => player !== loser);
      state.status = `${winner.name} 승리. R 키로 다시 시작.`;
    }
  }

  const {
    escapeHtml,
    safeUrl,
    isLoopbackHost,
    copyText,
    renderNetInfoValue,
    buildGameWsUrl,
    buildGameShareUrl,
    buildConnectionWarnings,
  } = window.GoodEtcGame;

  function flashNetInfoCopy(message, isError = false) {
    if (!netInfo.copy) return;
    window.clearTimeout(netInfoCopyTimer);
    netInfo.copy.textContent = message;
    netInfo.copy.classList.toggle("error", isError);
    netInfoCopyTimer = window.setTimeout(() => {
      netInfo.copy.textContent = "초대 링크 복사";
      netInfo.copy.classList.remove("error");
    }, 1600);
  }

  function buildFortressShareUrl(socketUrl) {
    return buildGameShareUrl(socketUrl, {
      game: "fortress",
      mode: "multi",
      role: "client",
      version: assetVersion,
      fallbackRoom: params.get("room") || "",
    });
  }

  function connectionWarnings(socketUrl) {
    return buildConnectionWarnings(socketUrl);
  }

  function setNetInfoCollapsed(isCollapsed) {
    if (!netInfo.panel || !netInfo.toggle) return;
    netInfo.panel.classList.toggle("collapsed", isCollapsed);
    netInfo.toggle.setAttribute("aria-expanded", String(!isCollapsed));
  }

  function updateNetInfo(socketUrl = "") {
    if (!netInfo.panel) return;
    const targetUrl =
      mode === "multi" ? socketUrl || getFortressSocketUrl() : "";
    latestShareUrl = targetUrl ? buildFortressShareUrl(targetUrl) : "";
    const roleLabel =
      role === "host" ? "호스트" : role === "spectator" ? "관전" : "입장";
    netInfo.game.textContent =
      mode === "multi" ? `포트리스 멀티 / ${roleLabel}` : "포트리스 혼자하기";
    renderNetInfoValue(
      netInfo.page,
      "현재 내 화면 주소",
      "지금 열린 화면입니다. 다른 PC 초대에는 아래 초대 링크를 사용하세요.",
      window.location.href,
    );
    renderNetInfoValue(
      netInfo.server,
      "게임 서버 연결",
      "실시간 포트리스 상태를 주고받는 WebSocket 대상입니다.",
      targetUrl || "-",
    );
    renderNetInfoValue(
      netInfo.share,
      "참가자 초대 링크",
      "다른 참가자에게 보내면 같은 방으로 들어올 수 있습니다.",
      latestShareUrl || "-",
    );
    netInfo.warning.textContent = targetUrl
      ? connectionWarnings(targetUrl)
      : "";
  }

  function getFortressSocketUrl() {
    return buildGameWsUrl(params, "/fortress", { role });
  }

  async function connectMulti() {
    const url = getFortressSocketUrl();
    updateNetInfo(url);
    state.ready = false;
    state.status = "멀티 서버에 자동 연결 중입니다...";
    syncUi();
    if (
      window.GoodEtcGame?.wakeCloudOrigin &&
      url.startsWith("wss://") &&
      /onrender\.com|fly\.dev|railway\.app/i.test(url)
    ) {
      state.status = "클라우드 서버 깨우는 중... (최대 30초)";
      syncUi();
      const wake = await window.GoodEtcGame.wakeCloudOrigin(url);
      if (!wake.ok) {
        state.status = `서버 응답 대기 실패 (${wake.error}) — 새로고침 후 다시 시도하세요.`;
        syncUi();
        return;
      }
    }
    socket = new WebSocket(url);
    state.status =
      role === "host"
        ? "포트리스 방을 여는 중입니다."
        : role === "spectator"
          ? "포트리스 방에 관전자로 입장 중입니다."
          : "포트리스 방에 입장 중입니다.";

    socket.addEventListener("open", () => {
      setPanelCollapsed(true);
      state.status =
        role === "host"
          ? "상대를 기다리는 중입니다."
          : role === "spectator"
            ? "관전자로 연결되었습니다."
            : "서버에 연결되었습니다.";
    });

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "fortress_welcome") {
        mySlot = Number(message.slot);
        return;
      }
      if (message.type === "fortress_state") {
        state = normalizeState(message);
        if (Number.isInteger(message.slot)) mySlot = message.slot;
        syncUi();
      }
    });

    socket.addEventListener("close", () => {
      state.ready = false;
      setPanelCollapsed(false);
      state.status = isLoopbackHost(safeUrl(url)?.hostname)
        ? "연결이 끊겼습니다. localhost/127.x는 이 PC에서만 유효하므로 호스트 LAN IP 또는 wss:// 주소를 사용하세요."
        : "연결이 끊겼습니다. 서버 주소, 활성 포트, 방화벽을 확인하세요.";
      syncUi();
    });

    socket.addEventListener("error", () => {
      state.ready = false;
      state.status = isLoopbackHost(safeUrl(url)?.hostname)
        ? "연결 실패. localhost/127.x는 이 PC에서만 유효하므로 호스트 LAN IP 또는 wss:// 주소를 사용하세요."
        : "연결 실패. 서버 주소, 활성 포트, 방화벽을 확인하세요.";
      syncUi();
    });
  }

  function sendAction(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "fortress_action", ...payload }));
  }

  function syncUi() {
    const player = currentPlayer();
    const turnName = player?.name || "-";
    ui.role.textContent =
      mode === "local"
        ? "로컬"
        : mySlot === 0
          ? "P1"
          : mySlot === 1
            ? "P2"
            : "관전";
    ui.status.textContent =
      mode === "multi" && mySlot < 0
        ? "관전 중입니다. 빈 자리가 생기면 오래된 관전자부터 자동 참여합니다. " +
          (state.status || "")
        : state.status || "";
    ui.turn.textContent = turnName;
    ui.wind.textContent =
      state.wind > 0 ? `+${state.wind}` : String(state.wind);
    ui.angle.textContent = `${Math.round(player?.angle || 0)}도`;
    ui.power.textContent = Math.round(player?.power || 0);
    ui.move.textContent = Math.round(player?.moveLeft || 0);
    ui.weapon.textContent = weaponConfig(player?.weapon).name;
    ui.p1.textContent = statusText(state.players[0]);
    ui.p2.textContent = statusText(state.players[1]);
    ui.repair.textContent = `수리(1) x${player?.items?.repair || 0}`;
    ui.shield.textContent = `보호막(2) x${player?.items?.shield || 0}`;
    ui.powerShot.textContent = `강화탄(3) x${player?.items?.power || 0}`;
    ui.powerShot.classList.toggle("active", player?.activeItem === "power");
    ui.controls.forEach((button) => {
      button.disabled = !canControl();
    });
    ui.moveLeft.disabled = !canControl() || (player?.moveLeft || 0) < moveCost;
    ui.moveRight.disabled = !canControl() || (player?.moveLeft || 0) < moveCost;
    ui.repair.disabled = !canControl() || (player?.items?.repair || 0) <= 0;
    ui.shield.disabled = !canControl() || (player?.items?.shield || 0) <= 0;
    ui.powerShot.disabled = !canControl() || (player?.items?.power || 0) <= 0;
    ui.weaponButtons.forEach((button) => {
      button.classList.toggle(
        "active",
        button.dataset.weapon === player?.weapon,
      );
      button.disabled = !canControl();
    });
    document.getElementById("restartButton").disabled =
      mode === "multi" && mySlot < 0;
  }

  function statusText(player) {
    if (!player) return "-";
    const connected = mode === "multi" && !player.connected ? " 대기" : "";
    const shield = player.shield ? " 보호막" : "";
    return `${player.name}: ${Math.max(0, player.health)} HP · 이동 ${Math.round(player.moveLeft || 0)} · ${weaponConfig(player.weapon).name}${shield}${connected}`;
  }

  function setPanelCollapsed(isCollapsed) {
    ui.panel.classList.toggle("collapsed", isCollapsed);
    ui.toggle.setAttribute("aria-expanded", String(!isCollapsed));
    ui.toggle.setAttribute(
      "aria-label",
      isCollapsed ? "조작 패널 펼치기" : "조작 패널 접기",
    );
  }

  function resizeCanvas() {
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
    const width = Math.floor(window.innerWidth * dpr);
    const height = Math.floor(window.innerHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getView() {
    const scale = camera.scale || 1;
    return {
      scale,
      x: -camera.x * scale,
      y: -camera.y * scale,
    };
  }

  function viewTarget() {
    const projectile = (state.projectiles || [])[0] || state.projectile;
    if (projectile) {
      return {
        x: clamp(
          projectile.x + Number(projectile.vx || 0) * 0.18,
          0,
          world.width,
        ),
        y: clamp(
          projectile.y + Number(projectile.vy || 0) * 0.1,
          80,
          world.height,
        ),
      };
    }
    if (state.explosion) return { x: state.explosion.x, y: state.explosion.y };
    return currentPlayer() || { x: world.width / 2, y: world.height / 2 };
  }

  function aimCameraTarget() {
    return null;
  }

  function updateCamera() {
    const target = viewTarget();
    camera.scale =
      window.innerWidth <= 560 ? 0.56 : window.innerWidth <= 900 ? 0.72 : 0.88;
    const viewWidth = window.innerWidth / camera.scale;
    const viewHeight = window.innerHeight / camera.scale;
    const consoleReservePx = window.innerWidth <= 680 ? 148 : 112;
    const desiredScreenX = window.innerWidth / 2;
    const desiredScreenY = Math.max(
      window.innerHeight * 0.42,
      (window.innerHeight - consoleReservePx) * 0.54,
    );
    const minX = 0;
    const maxX = Math.max(minX, world.width - viewWidth);
    const maxY = Math.max(
      0,
      world.height - viewHeight + consoleReservePx / camera.scale,
    );
    const targetX = clamp(
      (target.x || world.width / 2) - desiredScreenX / camera.scale,
      minX,
      maxX,
    );
    const targetY = clamp(
      (target.y || world.height / 2) - desiredScreenY / camera.scale,
      0,
      maxY,
    );
    const followRate = hasProjectiles() ? 0.27 : 0.14;
    camera.x += (targetX - camera.x) * followRate;
    camera.y += (targetY - camera.y) * followRate;
  }

  function toScreen(x, y) {
    const view = getView();
    return { x: view.x + x * view.scale, y: view.y + y * view.scale };
  }

  function drawSky() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const now = performance.now() * 0.001;
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "#14376d");
    sky.addColorStop(0.32, "#2f73b8");
    sky.addColorStop(0.68, "#7ac5e8");
    sky.addColorStop(0.92, "#f7d9b0");
    sky.addColorStop(1, "#ffebd0");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Subtle atmospheric horizon bloom
    const view = getView();
    const sun = toScreen(1760, 155);
    const sunGlow = ctx.createRadialGradient(
      sun.x,
      sun.y,
      12 * view.scale,
      sun.x,
      sun.y,
      260 * view.scale,
    );
    sunGlow.addColorStop(0, "rgba(255, 248, 210, 0.88)");
    sunGlow.addColorStop(0.24, "rgba(255, 224, 146, 0.36)");
    sunGlow.addColorStop(0.6, "rgba(255, 198, 130, 0.12)");
    sunGlow.addColorStop(1, "rgba(255, 198, 130, 0)");
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, 260 * view.scale, 0, Math.PI * 2);
    ctx.fill();

    // Soft rotating sunbeams
    ctx.save();
    ctx.translate(sun.x, sun.y);
    ctx.rotate(now * 0.03);
    for (let i = 0; i < 8; i += 1) {
      ctx.rotate(Math.PI / 4);
      const rayGrad = ctx.createLinearGradient(0, 0, 0, 210 * view.scale);
      rayGrad.addColorStop(0, "rgba(255, 244, 196, 0.14)");
      rayGrad.addColorStop(1, "rgba(255, 244, 196, 0)");
      ctx.fillStyle = rayGrad;
      ctx.beginPath();
      ctx.moveTo(-10 * view.scale, 0);
      ctx.lineTo(10 * view.scale, 0);
      ctx.lineTo(36 * view.scale, 210 * view.scale);
      ctx.lineTo(-36 * view.scale, 210 * view.scale);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.fillStyle = "#fff9dc";
    ctx.beginPath();
    ctx.arc(sun.x, sun.y, 34 * view.scale, 0, Math.PI * 2);
    ctx.fill();

    // Distant parallax alpine ridges with atmospheric perspective
    drawMountainLayer(
      535,
      "#4f7b99",
      "#8cb5ca",
      [
        [0, 10],
        [180, -82],
        [390, -24],
        [650, -124],
        [920, -34],
        [1240, -136],
        [1580, -28],
        [1900, -108],
        [world.width, -20],
      ],
      true,
    );
    drawMountainLayer(
      605,
      "#2d5c6d",
      "#558890",
      [
        [0, -22],
        [240, -104],
        [520, -36],
        [780, -126],
        [1080, -42],
        [1390, -102],
        [1690, -34],
        [1970, -92],
        [world.width, -46],
      ],
      false,
    );

    drawCloud(240, 155, 1.25);
    drawCloud(620, 105, 0.78);
    drawCloud(1120, 112, 1.08);
    drawCloud(1580, 220, 0.9);
    drawCloud(1980, 145, 1.12);
    drawFloatingIslands();
    drawWindStreamers();
    drawWindIndicator();
  }

  function drawMountainLayer(baseY, darkColor, lightColor, points, snowCap) {
    const view = getView();
    const topScreen = toScreen(0, baseY - 140);
    const botScreen = toScreen(0, world.height);
    const grad = ctx.createLinearGradient(0, topScreen.y, 0, botScreen.y);
    grad.addColorStop(0, lightColor);
    grad.addColorStop(0.55, darkColor);
    grad.addColorStop(1, "rgba(22, 48, 56, 0.92)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    points.forEach(([x, offset], index) => {
      const point = toScreen(x, baseY + offset);
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    const right = toScreen(world.width, world.height);
    const left = toScreen(0, world.height);
    ctx.lineTo(right.x, right.y);
    ctx.lineTo(left.x, left.y);
    ctx.closePath();
    ctx.fill();

    if (snowCap) {
      ctx.save();
      ctx.strokeStyle = "rgba(255, 250, 236, 0.36)";
      ctx.lineWidth = Math.max(1.5, 3 * view.scale);
      ctx.beginPath();
      points.forEach(([x, offset], index) => {
        const point = toScreen(x, baseY + offset);
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawCloud(x, y, size) {
    const view = getView();
    const wind = Number(state.wind || 0);
    const drift =
      ((performance.now() / 1000) * (wind * 0.08 + 4)) % world.width;
    const worldX = (x + drift + world.width) % world.width || x;
    const base = toScreen(worldX, y);
    const s = size * view.scale;
    // Soft underside shadow
    ctx.fillStyle = "rgba(130, 174, 210, 0.28)";
    ctx.beginPath();
    ctx.arc(base.x + 2 * s, base.y + 5 * s, 25 * s, 0, Math.PI * 2);
    ctx.arc(base.x + 34 * s, base.y - 3 * s, 31 * s, 0, Math.PI * 2);
    ctx.arc(base.x + 69 * s, base.y + 5 * s, 23 * s, 0, Math.PI * 2);
    ctx.fill();
    // Sunlit cloud body
    const cloudGrad = ctx.createLinearGradient(
      base.x,
      base.y - 34 * s,
      base.x,
      base.y + 24 * s,
    );
    cloudGrad.addColorStop(0, "rgba(255, 252, 242, 0.94)");
    cloudGrad.addColorStop(1, "rgba(218, 238, 252, 0.72)");
    ctx.fillStyle = cloudGrad;
    ctx.beginPath();
    ctx.arc(base.x, base.y, 24 * s, 0, Math.PI * 2);
    ctx.arc(base.x + 32 * s, base.y - 9 * s, 30 * s, 0, Math.PI * 2);
    ctx.arc(base.x + 67 * s, base.y, 22 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawFloatingIslands() {
    const view = getView();
    const islands = [
      { x: 420, y: 320, w: 118, h: 22, c: "#7aa567" },
      { x: 1460, y: 292, w: 154, h: 28, c: "#6d9b68" },
      { x: 2180, y: 350, w: 112, h: 20, c: "#81ad72" },
    ];
    islands.forEach((island, index) => {
      const point = toScreen(
        island.x,
        island.y + Math.sin(performance.now() / 900 + index) * 4,
      );
      if (
        point.x < -160 ||
        point.x > window.innerWidth + 160 ||
        point.y < -80 ||
        point.y > window.innerHeight + 80
      )
        return;
      ctx.save();
      ctx.fillStyle = "rgba(18,52,36,.22)";
      ctx.beginPath();
      ctx.ellipse(
        point.x,
        point.y + island.h * view.scale,
        island.w * 0.6 * view.scale,
        island.h * 0.6 * view.scale,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.fillStyle = island.c;
      ctx.beginPath();
      ctx.ellipse(
        point.x,
        point.y,
        island.w * 0.5 * view.scale,
        island.h * view.scale,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.fillStyle = "rgba(78,64,44,.72)";
      ctx.beginPath();
      ctx.moveTo(
        point.x - island.w * 0.28 * view.scale,
        point.y + 8 * view.scale,
      );
      ctx.lineTo(point.x, point.y + (42 + index * 6) * view.scale);
      ctx.lineTo(
        point.x + island.w * 0.22 * view.scale,
        point.y + 8 * view.scale,
      );
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    });
  }

  function drawWindStreamers() {
    const wind = Number(state.wind || 0);
    if (!wind) return;
    const view = getView();
    const direction = wind > 0 ? 1 : -1;
    const strength = clamp(Math.abs(wind) / 70, 0.16, 1);
    const drift = (performance.now() / 18) * direction * strength;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1, 2.2 * view.scale);
    ctx.strokeStyle =
      wind > 0
        ? `rgba(255,207,92,${0.18 + strength * 0.24})`
        : `rgba(105,220,255,${0.18 + strength * 0.24})`;
    for (let index = 0; index < 18; index += 1) {
      const baseX = 80 + ((index * 173 + drift) % world.width);
      const worldX = baseX < 0 ? baseX + world.width : baseX;
      const worldY = 92 + (index % 6) * 48;
      const start = toScreen(
        worldX,
        worldY + Math.sin(index + performance.now() / 700) * 9,
      );
      if (
        start.x < -180 ||
        start.x > window.innerWidth + 180 ||
        start.y < -70 ||
        start.y > window.innerHeight + 90
      )
        continue;
      const length = (58 + strength * 58) * view.scale;
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.bezierCurveTo(
        start.x + direction * length * 0.32,
        start.y - 8 * view.scale,
        start.x + direction * length * 0.62,
        start.y + 8 * view.scale,
        start.x + direction * length,
        start.y,
      );
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(start.x + direction * length, start.y);
      ctx.lineTo(
        start.x + direction * (length - 10 * view.scale),
        start.y - 5 * view.scale,
      );
      ctx.lineTo(
        start.x + direction * (length - 10 * view.scale),
        start.y + 5 * view.scale,
      );
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawWindIndicator() {
    const view = getView();
    const wind = Number(state.wind || 0);
    const center = toScreen(world.width / 2, 54);
    const width = 146 * view.scale;
    const height = 34 * view.scale;
    const x = center.x - width / 2;
    const y = center.y - height / 2;
    ctx.save();
    ctx.fillStyle = "rgba(12, 37, 54, 0.58)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
    ctx.lineWidth = Math.max(1, 2 * view.scale);
    ctx.beginPath();
    drawRoundRect(x, y, width, height, 8 * view.scale);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f4fbff";
    ctx.font = `${Math.max(11, 13 * view.scale)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`WIND ${wind > 0 ? "+" : ""}${wind}`, center.x, center.y);
    if (wind) {
      const direction = wind > 0 ? 1 : -1;
      const arrowX = center.x + direction * 58 * view.scale;
      ctx.fillStyle = wind > 0 ? "#ffcf5c" : "#69dcff";
      ctx.beginPath();
      ctx.moveTo(arrowX + direction * 9 * view.scale, center.y);
      ctx.lineTo(
        arrowX - direction * 4 * view.scale,
        center.y - 7 * view.scale,
      );
      ctx.lineTo(
        arrowX - direction * 4 * view.scale,
        center.y + 7 * view.scale,
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawTerrain() {
    const view = getView();
    // Main earth + bedrock body
    ctx.beginPath();
    const first = toScreen(0, state.terrain[0]);
    ctx.moveTo(first.x, first.y);
    for (let x = 0; x <= world.width; x += 3) {
      const point = toScreen(x, state.terrain[x]);
      ctx.lineTo(point.x, point.y);
    }
    const bottomY = Math.max(
      toScreen(world.width, world.height).y,
      window.innerHeight + 120,
    );
    const bottomRight = {
      x: toScreen(world.width, world.height).x,
      y: bottomY,
    };
    const bottomLeft = { x: toScreen(0, world.height).x, y: bottomY };
    ctx.lineTo(bottomRight.x, bottomRight.y);
    ctx.lineTo(bottomLeft.x, bottomLeft.y);
    ctx.closePath();
    const gradient = ctx.createLinearGradient(
      0,
      view.y + 340 * view.scale,
      0,
      view.y + world.height * view.scale,
    );
    gradient.addColorStop(0, "#4f7c3c");
    gradient.addColorStop(0.14, "#6f533a");
    gradient.addColorStop(0.45, "#4c3b2f");
    gradient.addColorStop(0.78, "#2b2833");
    gradient.addColorStop(1, "#141824");
    ctx.fillStyle = gradient;
    ctx.fill();

    // Rich subterranean rock strata bands
    [22, 54, 96, 148].forEach((offset, index) => {
      ctx.strokeStyle = [
        "rgba(182, 134, 82, 0.36)",
        "rgba(116, 86, 62, 0.34)",
        "rgba(46, 52, 72, 0.42)",
        "rgba(20, 26, 42, 0.45)",
      ][index];
      ctx.lineWidth = Math.max(1.5, (4.5 - index * 0.6) * view.scale);
      ctx.beginPath();
      for (let x = 0; x <= world.width; x += 12) {
        const wave = Math.sin(x * 0.018 + index * 1.9) * 5;
        const point = toScreen(
          x,
          Math.min(world.height, state.terrain[x] + offset + wave),
        );
        if (x === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.stroke();
    });

    // Lush emerald turf shadow lip
    ctx.strokeStyle = "#265326";
    ctx.lineWidth = Math.max(4, 11 * view.scale);
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let x = 0; x <= world.width; x += 4) {
      const point = toScreen(x, state.terrain[x] + 5);
      if (x === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();

    // Bright sunlit grass ridge
    const grassGrad = ctx.createLinearGradient(0, 0, window.innerWidth, 0);
    grassGrad.addColorStop(0, "#64d85b");
    grassGrad.addColorStop(0.5, "#8ef06e");
    grassGrad.addColorStop(1, "#57c85a");
    ctx.strokeStyle = grassGrad;
    ctx.lineWidth = Math.max(2.5, 6.5 * view.scale);
    ctx.beginPath();
    for (let x = 0; x <= world.width; x += 4) {
      const point = toScreen(x, state.terrain[x]);
      if (x === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
    ctx.lineCap = "butt";

    // Embedded geological pebbles & mineral flecks
    for (let x = 36; x < world.width; x += 68) {
      const seed = Math.sin(x * 12.9898) * 43758.5453;
      const frac = seed - Math.floor(seed);
      if (frac < 0.3) continue;
      const y = terrainAt(state.terrain, x) + 18 + (x % 38);
      const point = toScreen(x, y);
      ctx.fillStyle =
        frac > 0.72 ? "rgba(255, 224, 148, 0.22)" : "rgba(18, 22, 32, 0.34)";
      ctx.beginPath();
      ctx.ellipse(
        point.x,
        point.y,
        Math.max(2, (3 + frac * 4) * view.scale),
        Math.max(1.5, (2 + frac * 2) * view.scale),
        frac * 1.4,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    drawTerrainSurfaceDetails(view);
  }

  function drawTerrainSurfaceDetails(view) {
    for (let x = 42; x < world.width; x += 34) {
      const seed = Math.sin(x * 19.913) * 9384.23;
      const value = seed - Math.floor(seed);
      const ground = terrainAt(state.terrain, x);
      const point = toScreen(x, ground);
      if (
        point.x < -30 ||
        point.x > window.innerWidth + 30 ||
        point.y < -30 ||
        point.y > window.innerHeight + 80
      )
        continue;
      if (value > 0.72) {
        ctx.strokeStyle = "rgba(210,255,178,.55)";
        ctx.lineWidth = Math.max(1, 1.6 * view.scale);
        ctx.beginPath();
        ctx.moveTo(point.x, point.y + 2 * view.scale);
        ctx.lineTo(point.x - 5 * view.scale, point.y - 12 * view.scale);
        ctx.moveTo(point.x + 2 * view.scale, point.y + 2 * view.scale);
        ctx.lineTo(point.x + 6 * view.scale, point.y - 10 * view.scale);
        ctx.stroke();
      } else if (value < 0.16) {
        ctx.fillStyle = "rgba(43,35,31,.42)";
        ctx.beginPath();
        ctx.ellipse(
          point.x,
          point.y + 7 * view.scale,
          7 * view.scale,
          3.2 * view.scale,
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }
  }

  function drawImpactMarks() {
    const marks = state.impactMarks || [];
    if (!marks.length) return;
    const scale = getView().scale;
    marks.slice(-18).forEach((mark, index) => {
      const groundY = terrainAt(state.terrain, mark.x);
      const point = toScreen(mark.x, Math.min(mark.y, groundY) + 3);
      const ageFade = 0.38 + (index / Math.max(1, marks.length)) * 0.34;
      const radius = Math.max(10, mark.radius * 0.48 * scale);
      ctx.save();
      ctx.globalAlpha = ageFade;
      ctx.fillStyle = "rgba(9, 12, 14, 0.68)";
      ctx.beginPath();
      ctx.ellipse(point.x, point.y, radius, radius * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = mark.color || "rgba(255, 188, 84, 0.7)";
      ctx.lineWidth = Math.max(1, 2 * scale);
      ctx.beginPath();
      ctx.ellipse(
        point.x,
        point.y - 1 * scale,
        radius * 1.08,
        radius * 0.32,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      ctx.fillStyle = "rgba(255, 232, 142, 0.25)";
      for (let pebble = 0; pebble < 5; pebble += 1) {
        const angle = pebble * 1.41 + mark.x * 0.01;
        ctx.beginPath();
        ctx.arc(
          point.x + Math.cos(angle) * radius * 0.78,
          point.y + Math.sin(angle) * radius * 0.18,
          Math.max(1, 2.2 * scale),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.restore();
    });
  }

  function drawSupplyCrates() {
    const crates = state.supplyCrates || [];
    if (!crates.length) return;
    const scale = getView().scale;
    crates.forEach((crate) => {
      const point = toScreen(crate.x, crate.y);
      const supply = supplyKinds[crate.kind] || supplyKinds.repair;
      ctx.save();
      ctx.translate(point.x, point.y);
      ctx.shadowColor = supply.color;
      ctx.shadowBlur = 14 * scale;
      ctx.fillStyle = "rgba(0,0,0,.26)";
      ctx.beginPath();
      ctx.ellipse(0, 18 * scale, 24 * scale, 7 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      const size = 31 * scale;
      const gradient = ctx.createLinearGradient(-size, -size, size, size);
      gradient.addColorStop(0, "#fff3c4");
      gradient.addColorStop(0.22, supply.color);
      gradient.addColorStop(1, "#233044");
      ctx.fillStyle = gradient;
      ctx.strokeStyle = "rgba(8,17,25,.72)";
      ctx.lineWidth = Math.max(1, 2 * scale);
      ctx.beginPath();
      drawRoundRect(-size / 2, -size / 2, size, size, 5 * scale);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,.55)";
      ctx.lineWidth = Math.max(1, 2 * scale);
      ctx.beginPath();
      ctx.moveTo(-size / 2, -2 * scale);
      ctx.lineTo(size / 2, -2 * scale);
      ctx.moveTo(0, -size / 2);
      ctx.lineTo(0, size / 2);
      ctx.stroke();
      ctx.fillStyle = "#07111f";
      ctx.font = `900 ${Math.max(9, 11 * scale)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(supply.label[0], 0, 2 * scale);
      ctx.restore();
    });
  }

  function simulateAimTrajectory(player, options = {}) {
    if (!player || !state.terrain?.length) {
      return { points: [], branches: [], impact: null };
    }
    const config = weaponConfig(player.weapon);
    const dt = options.dt || 0.06;
    const maxSteps = options.maxSteps || 90;
    const includeSplit = options.includeSplit !== false;
    const radians = (player.angle * Math.PI) / 180;
    const speed = projectileSpeed(player, config);
    let x = player.x + Math.cos(radians) * 31;
    let y = player.y - 21 - Math.sin(radians) * 31;
    let vx = Math.cos(radians) * speed;
    let vy = -Math.sin(radians) * speed;
    const points = [];
    const branches = [];
    let impact = null;
    let splitPreviewed = false;

    for (let step = 0; step < maxSteps; step += 1) {
      const age = step * dt;
      points.push({ x, y, vx, vy, age });
      if (
        includeSplit &&
        config.splitAt &&
        !splitPreviewed &&
        age >= config.splitAt
      ) {
        branches.push(...simulateAimSplitBranches(x, y, vx, vy));
        splitPreviewed = true;
      }
      vx += Number(state.wind || 0) * 0.22 * dt;
      vy += gravity * dt;
      x += vx * dt;
      y += vy * dt;
      if (x < 0 || x > world.width || y > world.height) {
        impact = {
          x: clamp(x, 0, world.width),
          y: clamp(y, 0, world.height),
          kind: "out",
        };
        break;
      }
      const ground = terrainAt(state.terrain, x);
      if (y >= ground) {
        impact = { x, y: ground, kind: "terrain" };
        points.push({ x, y: ground, vx, vy, age: age + dt });
        break;
      }
    }

    if (!impact && points.length) {
      const last = points[points.length - 1];
      impact = { x: last.x, y: last.y, kind: "air" };
    }
    return { points, branches, impact };
  }

  function simulateAimSplitBranches(x, y, vx, vy) {
    const baseAngle = Math.atan2(vy, vx);
    const speed = Math.hypot(vx, vy) * 0.86;
    return [-0.24, 0, 0.24].map((offset) =>
      simulateAimBranch(
        x,
        y,
        Math.cos(baseAngle + offset) * speed,
        Math.sin(baseAngle + offset) * speed,
      ),
    );
  }

  function simulateAimBranch(x, y, vx, vy) {
    const dt = 0.055;
    const points = [];
    for (let step = 0; step < 28; step += 1) {
      points.push({ x, y, vx, vy, age: step * dt });
      vx += Number(state.wind || 0) * 0.22 * dt;
      vy += gravity * dt;
      x += vx * dt;
      y += vy * dt;
      if (x < 0 || x > world.width || y > world.height) break;
      if (y >= terrainAt(state.terrain, x)) {
        points.push({
          x,
          y: terrainAt(state.terrain, x),
          vx,
          vy,
          age: step * dt,
        });
        break;
      }
    }
    return { points };
  }

  function colorWithAlpha(color, alpha) {
    const match = /^#?([0-9a-f]{6})$/i.exec(color || "");
    if (!match) return color || `rgba(255,255,255,${alpha})`;
    const value = match[1];
    const red = parseInt(value.slice(0, 2), 16);
    const green = parseInt(value.slice(2, 4), 16);
    const blue = parseInt(value.slice(4, 6), 16);
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
  }

  function drawAimPath(points, color, scale, branch = false) {
    if (!points.length) return;
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = colorWithAlpha(color, branch ? 0.34 : 0.58);
    ctx.lineWidth = Math.max(1.2, (branch ? 2 : 2.6) * scale);
    ctx.setLineDash(branch ? [4 * scale, 8 * scale] : [8 * scale, 9 * scale]);
    ctx.beginPath();
    points.forEach((point, index) => {
      const screen = toScreen(point.x, point.y);
      if (index === 0) ctx.moveTo(screen.x, screen.y);
      else ctx.lineTo(screen.x, screen.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    points.forEach((point, index) => {
      if (index % (branch ? 5 : 4) !== 0) return;
      const screen = toScreen(point.x, point.y);
      const alpha = branch
        ? 0.28
        : 0.42 + (index / Math.max(18, points.length)) * 0.26;
      ctx.fillStyle = colorWithAlpha(color, alpha);
      ctx.beginPath();
      ctx.arc(
        screen.x,
        screen.y,
        Math.max(2, (branch ? 2.2 : 3.4) * scale),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    });
    ctx.restore();
  }

  function drawAimWindTicks(points, scale) {
    const wind = Number(state.wind || 0);
    if (!wind || points.length < 8) return;
    const direction = wind > 0 ? 1 : -1;
    ctx.save();
    ctx.strokeStyle =
      wind > 0 ? "rgba(255,207,92,.66)" : "rgba(105,220,255,.66)";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    for (let index = 8; index < points.length; index += 12) {
      const point = toScreen(points[index].x, points[index].y);
      const width = (13 + Math.min(16, Math.abs(wind) * 0.16)) * scale;
      ctx.beginPath();
      ctx.moveTo(point.x - direction * width * 0.55, point.y - 10 * scale);
      ctx.lineTo(point.x + direction * width * 0.4, point.y - 10 * scale);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(point.x + direction * width * 0.55, point.y - 10 * scale);
      ctx.lineTo(point.x + direction * width * 0.24, point.y - 15 * scale);
      ctx.lineTo(point.x + direction * width * 0.24, point.y - 5 * scale);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function aimLandingThreat(impact, player) {
    if (!impact || !player) return null;
    const radius =
      weaponConfig(player.weapon).radius *
      (player.activeItem === "power" ? 1.22 : 1);
    const target = state.players.find(
      (candidate, index) =>
        index !== state.turn && candidate && candidate.health > 0,
    );
    if (!target) return null;
    const distance = Math.hypot(target.x - impact.x, target.y - impact.y);
    if (distance <= radius + 28) return "direct";
    if (distance <= radius + 96) return "near";
    return null;
  }

  function drawAimLandingMarker(preview, player, scale) {
    const impact = preview.impact;
    if (!impact) return;
    const weapon = weaponConfig(player.weapon);
    const point = toScreen(impact.x, impact.y);
    const radius =
      weapon.radius * (player.activeItem === "power" ? 1.22 : 1) * scale;
    const threat = aimLandingThreat(impact, player);
    const color =
      threat === "direct"
        ? "#ff5f6d"
        : threat === "near"
          ? "#ffd166"
          : weapon.color;
    ctx.save();
    ctx.shadowColor = colorWithAlpha(color, 0.5);
    ctx.shadowBlur = 18 * scale;
    ctx.strokeStyle = colorWithAlpha(color, 0.7);
    ctx.lineWidth = Math.max(1.5, 2.4 * scale);
    ctx.setLineDash([9 * scale, 8 * scale]);
    ctx.beginPath();
    ctx.arc(
      point.x,
      point.y,
      Math.max(20 * scale, radius * 0.56),
      0,
      Math.PI * 2,
    );
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,.72)";
    ctx.lineWidth = Math.max(1, 1.4 * scale);
    ctx.beginPath();
    ctx.moveTo(point.x - 13 * scale, point.y);
    ctx.lineTo(point.x + 13 * scale, point.y);
    ctx.moveTo(point.x, point.y - 13 * scale);
    ctx.lineTo(point.x, point.y + 13 * scale);
    ctx.stroke();
    ctx.fillStyle = "rgba(7,17,31,.72)";
    ctx.beginPath();
    drawRoundRect(
      point.x - 45 * scale,
      point.y - 45 * scale,
      90 * scale,
      22 * scale,
      7 * scale,
    );
    ctx.fill();
    ctx.fillStyle = "#f7fbff";
    ctx.font = `800 ${Math.max(10, 12 * scale)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      threat === "direct" ? "직격권" : threat === "near" ? "근접" : "예상 착탄",
      point.x,
      point.y - 34 * scale,
    );
    ctx.restore();
  }

  function drawAimGuide() {
    const player = currentPlayer();
    if (!player || !state.ready || hasProjectiles() || state.gameOver) return;
    const preview = simulateAimTrajectory(player, {
      maxSteps: 36,
      dt: 0.052,
      includeSplit: true,
    });
    if (!preview.points.length) return;
    const view = getView();
    const color = weaponConfig(player.weapon).color;
    drawAimPath(preview.points, color, view.scale);
    if (preview.branches?.length) {
      preview.branches.forEach((b) =>
        drawAimPath(b.points, color, view.scale, true),
      );
    }
    drawAimWindTicks(preview.points, view.scale);
    if (preview.impact && preview.impact.kind === "terrain") {
      drawAimLandingMarker(preview, player, view.scale);
    }
  }

  function drawPlayer(player, index) {
    const view = getView();
    const point = toScreen(player.x, player.y);
    const scale = view.scale;
    const palette = vehiclePalettes[index % vehiclePalettes.length];
    const isActive = index === state.turn && !state.gameOver;
    const radians = (player.angle * Math.PI) / 180;
    ctx.save();
    ctx.translate(point.x, point.y);
    const bob =
      isActive && !state.projectile
        ? Math.sin(performance.now() / 170) * scale
        : 0;
    ctx.translate(0, bob);
    ctx.globalAlpha = player.connected === false ? 0.45 : 1;

    ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
    ctx.beginPath();
    ctx.ellipse(0, 3 * scale, 38 * scale, 10 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    if (isActive) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.007);
      const aura = ctx.createRadialGradient(
        0,
        -22 * scale,
        8 * scale,
        0,
        -22 * scale,
        (52 + pulse * 8) * scale,
      );
      aura.addColorStop(0, "rgba(255, 224, 130, 0.28)");
      aura.addColorStop(0.65, palette.glow);
      aura.addColorStop(1, "rgba(255, 224, 130, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -22 * scale, (52 + pulse * 8) * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2.4 * scale;
      ctx.setLineDash([8 * scale, 6 * scale]);
      ctx.beginPath();
      ctx.arc(0, -22 * scale, 46 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Bouncing turn indicator chevron
      const arrowY = (-80 - pulse * 6) * scale;
      ctx.fillStyle = palette.accent;
      ctx.shadowColor = palette.accent;
      ctx.shadowBlur = 10 * scale;
      ctx.beginPath();
      ctx.moveTo(0, arrowY + 14 * scale);
      ctx.lineTo(-9 * scale, arrowY);
      ctx.lineTo(9 * scale, arrowY);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Armored tread housing with specular rim
    const treadGrad = ctx.createLinearGradient(0, -16 * scale, 0, 5 * scale);
    treadGrad.addColorStop(0, "#3b4758");
    treadGrad.addColorStop(0.45, palette.tread);
    treadGrad.addColorStop(1, "#0d121a");
    ctx.fillStyle = treadGrad;
    ctx.strokeStyle = "rgba(226, 240, 255, 0.36)";
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    drawRoundRect(
      -35 * scale,
      -15 * scale,
      70 * scale,
      19 * scale,
      9.5 * scale,
    );
    ctx.fill();
    ctx.stroke();

    for (let wheel = -24; wheel <= 24; wheel += 16) {
      ctx.fillStyle = "#526577";
      ctx.beginPath();
      ctx.arc(wheel * scale, -5 * scale, 6.2 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#121a24";
      ctx.beginPath();
      ctx.arc(wheel * scale, -5 * scale, 3 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.beginPath();
      ctx.arc((wheel - 1.5) * scale, -6.5 * scale, 1.3 * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    // Main sloped armored chassis
    const bodyGradient = ctx.createLinearGradient(
      -28 * scale,
      -38 * scale,
      28 * scale,
      -8 * scale,
    );
    bodyGradient.addColorStop(0, "#ffffff");
    bodyGradient.addColorStop(0.14, palette.trim);
    bodyGradient.addColorStop(0.42, palette.body);
    bodyGradient.addColorStop(1, palette.bodyDark);
    ctx.fillStyle = bodyGradient;
    ctx.strokeStyle =
      index === mySlot ? "rgba(255,255,255,0.92)" : "rgba(10, 18, 28, 0.72)";
    ctx.lineWidth = (index === mySlot ? 2.6 : 2) * scale;
    ctx.beginPath();
    drawRoundRect(-29 * scale, -33 * scale, 58 * scale, 24 * scale, 8 * scale);
    ctx.fill();
    ctx.stroke();

    // Specular armor plate trim line
    ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
    ctx.beginPath();
    drawRoundRect(-23 * scale, -30 * scale, 46 * scale, 5 * scale, 2.5 * scale);
    ctx.fill();

    // Domed turret cupola
    const turretGrad = ctx.createLinearGradient(0, -48 * scale, 0, -28 * scale);
    turretGrad.addColorStop(0, palette.trim);
    turretGrad.addColorStop(0.4, palette.body);
    turretGrad.addColorStop(1, palette.bodyDark);
    ctx.fillStyle = turretGrad;
    ctx.beginPath();
    drawRoundRect(-16 * scale, -47 * scale, 32 * scale, 20 * scale, 9 * scale);
    ctx.fill();
    ctx.stroke();

    // Ribbed artillery cannon with muzzle brake
    const cosA = Math.cos(radians);
    const sinA = Math.sin(radians);
    ctx.strokeStyle = "#111a24";
    ctx.lineWidth = 10.5 * scale;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cosA * 4 * scale, -37 * scale - sinA * 4 * scale);
    ctx.lineTo(cosA * 57 * scale, -37 * scale - sinA * 57 * scale);
    ctx.stroke();
    ctx.strokeStyle = palette.trim;
    ctx.lineWidth = 5 * scale;
    ctx.beginPath();
    ctx.moveTo(cosA * 8 * scale, -37 * scale - sinA * 8 * scale);
    ctx.lineTo(cosA * 53 * scale, -37 * scale - sinA * 53 * scale);
    ctx.stroke();
    ctx.lineCap = "butt";

    const muzzleX = cosA * 59 * scale;
    const muzzleY = -37 * scale - sinA * 59 * scale;
    ctx.fillStyle = "#1c2635";
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 1.6 * scale;
    ctx.beginPath();
    ctx.arc(muzzleX, muzzleY, 5.5 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing cockpit/headlight optics
    ctx.fillStyle = palette.accent;
    ctx.shadowColor = palette.accent;
    ctx.shadowBlur = 8 * scale;
    ctx.beginPath();
    ctx.arc(-11 * scale, -22 * scale, 3.2 * scale, 0, Math.PI * 2);
    ctx.arc(11 * scale, -22 * scale, 3.2 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    if (player.activeItem === "power") {
      ctx.strokeStyle = "rgba(255, 224, 102, 0.92)";
      ctx.shadowColor = "#ffd166";
      ctx.shadowBlur = 12 * scale;
      ctx.lineWidth = 3 * scale;
      ctx.beginPath();
      ctx.arc(0, -22 * scale, 43 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    if (player.shield) {
      const shieldGrad = ctx.createRadialGradient(
        -8 * scale,
        -30 * scale,
        6 * scale,
        0,
        -22 * scale,
        45 * scale,
      );
      shieldGrad.addColorStop(0, "rgba(180, 244, 255, 0.14)");
      shieldGrad.addColorStop(0.8, "rgba(86, 212, 255, 0.24)");
      shieldGrad.addColorStop(1, "rgba(105, 220, 255, 0.58)");
      ctx.fillStyle = shieldGrad;
      ctx.strokeStyle = "rgba(140, 236, 255, 0.92)";
      ctx.lineWidth = 2.6 * scale;
      ctx.beginPath();
      ctx.arc(0, -22 * scale, 45 * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    drawPlayerHealth(player, scale);

    ctx.fillStyle = "#eef6ff";
    ctx.font = `800 ${Math.max(11, 14 * scale)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(player.name, 0, -86 * scale);
    if ((player.fallFlash || 0) > 0 && (player.fallDamage || 0) > 0) {
      const alpha = clamp(player.fallFlash / 1.05, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#ffd166";
      ctx.font = `900 ${Math.max(12, 16 * scale)}px system-ui, sans-serif`;
      ctx.fillText(
        `낙하 -${player.fallDamage}`,
        0,
        (-108 - (1 - alpha) * 24) * scale,
      );
      ctx.globalAlpha = player.connected === false ? 0.45 : 1;
    }
    ctx.restore();
  }

  function drawPlayerHealth(player, scale) {
    const width = 58 * scale;
    const height = 7 * scale;
    const x = -width / 2;
    const y = -69 * scale;
    const ratio = clamp(player.health / 100, 0, 1);
    ctx.fillStyle = "rgba(8, 17, 25, 0.84)";
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle =
      ratio > 0.55 ? "#55e68f" : ratio > 0.28 ? "#ffd166" : "#ff5f6d";
    ctx.fillRect(
      x + scale,
      y + scale,
      (width - 2 * scale) * ratio,
      height - 2 * scale,
    );
    ctx.strokeStyle = "rgba(255, 255, 255, 0.62)";
    ctx.lineWidth = Math.max(1, scale);
    ctx.strokeRect(x, y, width, height);
  }

  function drawRoundRect(x, y, width, height, radius) {
    if (ctx.roundRect) {
      ctx.roundRect(x, y, width, height, radius);
      return;
    }
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  }

  function drawProjectile() {
    (state.projectiles || []).forEach(drawProjectileShot);
  }

  function drawProjectileShot(shot) {
    const point = toScreen(shot.x, shot.y);
    const scale = getView().scale;
    const strong = shot.radius > 52 || shot.weapon === "impact";
    const trail = shot.trail || [];
    if (trail.length > 1) {
      ctx.save();
      ctx.lineCap = "round";
      trail.forEach(([x, y], index) => {
        if (index === 0) return;
        const start = toScreen(trail[index - 1][0], trail[index - 1][1]);
        const end = toScreen(x, y);
        const alpha = 0.08 + (index / trail.length) * 0.28;
        ctx.strokeStyle = strong
          ? `rgba(255, 95, 109, ${alpha})`
          : `rgba(245, 251, 255, ${alpha})`;
        ctx.lineWidth = Math.max(2, (2 + (index / trail.length) * 5) * scale);
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        if (index % 4 === 0) {
          ctx.fillStyle = `rgba(215, 226, 235, ${alpha * 0.7})`;
          ctx.beginPath();
          ctx.arc(
            start.x,
            start.y,
            Math.max(1, (1.8 + index * 0.08) * scale),
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      });
      ctx.restore();
    }
    if (Number.isFinite(shot.vx) && Number.isFinite(shot.vy)) {
      ctx.strokeStyle = strong
        ? "rgba(255, 95, 109, 0.36)"
        : "rgba(17, 24, 39, 0.24)";
      ctx.lineWidth = Math.max(2, 4 * scale);
      ctx.beginPath();
      ctx.moveTo(point.x, point.y);
      ctx.lineTo(
        point.x - shot.vx * 0.035 * scale,
        point.y - shot.vy * 0.035 * scale,
      );
      ctx.stroke();
    }
    ctx.fillStyle = shot.color || weaponConfig(shot.weapon).color;
    ctx.beginPath();
    ctx.arc(point.x, point.y, (strong ? 8 : 6) * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.beginPath();
    ctx.arc(
      point.x - 2 * scale,
      point.y - 2 * scale,
      2 * scale,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  function drawExplosion() {
    if (!state.explosion) return;
    const point = toScreen(state.explosion.x, state.explosion.y);
    const scale = getView().scale;
    const alpha = Math.max(0, 1 - state.explosion.age / 0.55);
    ctx.fillStyle = `rgba(255, 95, 109, ${0.24 * alpha})`;
    ctx.beginPath();
    ctx.arc(point.x, point.y, state.explosion.radius * scale, 0, Math.PI * 2);
    ctx.fill();
    [0.48, 0.78, 1.04].forEach((size, index) => {
      ctx.strokeStyle = [
        `rgba(255, 245, 156, ${alpha})`,
        `rgba(255, 188, 84, ${0.78 * alpha})`,
        `rgba(255, 95, 109, ${0.58 * alpha})`,
      ][index];
      ctx.lineWidth = Math.max(1, (5 - index) * scale);
      ctx.beginPath();
      ctx.arc(
        point.x,
        point.y,
        state.explosion.radius * size * scale,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    });
    for (let index = 0; index < 16; index += 1) {
      const angle = (Math.PI * 2 * index) / 16 + state.explosion.age * 4;
      const distance =
        state.explosion.radius * (0.22 + state.explosion.age) * scale;
      ctx.fillStyle =
        index % 2
          ? `rgba(255, 214, 102, ${alpha})`
          : `rgba(255, 255, 255, ${0.75 * alpha})`;
      ctx.beginPath();
      ctx.arc(
        point.x + Math.cos(angle) * distance,
        point.y + Math.sin(angle) * distance,
        Math.max(1, 3.2 * scale * alpha),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  function drawFortressMinimap() {
    if (!state.terrain?.length) return;
    const compact = window.innerWidth <= 680;
    const maxW = compact ? 142 : 226;
    const maxH = compact ? 64 : 104;
    const mapScale = Math.min(maxW / world.width, maxH / world.height);
    const width = world.width * mapScale;
    const height = world.height * mapScale;
    const x = Math.max(12, window.innerWidth - width - 14);
    const y = compact ? 104 : 66;
    ctx.save();
    ctx.fillStyle = "rgba(8, 16, 29, 0.84)";
    ctx.strokeStyle = "rgba(186, 224, 255, 0.34)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect?.(x, y, width, height, 10);
    if (!ctx.roundRect) ctx.rect(x, y, width, height);
    ctx.fill();
    ctx.stroke();

    const sky = ctx.createLinearGradient(x, y, x, y + height);
    sky.addColorStop(0, "rgba(92,184,255,.16)");
    sky.addColorStop(1, "rgba(50,95,43,.24)");
    ctx.fillStyle = sky;
    ctx.fillRect(x + 3, y + 3, width - 6, height - 6);

    ctx.fillStyle = "rgba(114,200,79,.72)";
    ctx.beginPath();
    ctx.moveTo(x, y + height);
    for (let worldX = 0; worldX <= world.width; worldX += 12) {
      ctx.lineTo(
        x + worldX * mapScale,
        y + (state.terrain[worldX] || world.height) * mapScale,
      );
    }
    ctx.lineTo(x + width, y + height);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(40,73,37,.82)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let worldX = 0; worldX <= world.width; worldX += 18) {
      const pointX = x + worldX * mapScale;
      const pointY = y + (state.terrain[worldX] || world.height) * mapScale;
      if (worldX === 0) ctx.moveTo(pointX, pointY);
      else ctx.lineTo(pointX, pointY);
    }
    ctx.stroke();

    (state.impactMarks || []).slice(-12).forEach((mark) => {
      ctx.strokeStyle = mark.color || "rgba(255,188,84,.78)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(
        x + mark.x * mapScale,
        y + mark.y * mapScale,
        Math.max(2.5, mark.radius * mapScale * 0.38),
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    });

    drawFortressAimMinimap(x, y, mapScale);

    (state.supplyCrates || []).forEach((crate) => {
      const supply = supplyKinds[crate.kind] || supplyKinds.repair;
      ctx.fillStyle = supply.color;
      ctx.strokeStyle = "rgba(7,17,31,.72)";
      ctx.lineWidth = 1;
      const markerX = x + crate.x * mapScale;
      const markerY = y + crate.y * mapScale;
      ctx.beginPath();
      ctx.rect(markerX - 3, markerY - 3, 6, 6);
      ctx.fill();
      ctx.stroke();
    });

    state.players.forEach((player, index) => {
      ctx.fillStyle =
        player.health <= 0
          ? "rgba(255,255,255,.32)"
          : index === state.turn
            ? "#ffcf5c"
            : vehiclePalettes[index % vehiclePalettes.length].trim;
      ctx.beginPath();
      ctx.arc(
        x + player.x * mapScale,
        y + player.y * mapScale,
        index === state.turn ? 4.2 : 3.2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    });

    (state.projectiles || []).forEach((shot) => {
      ctx.fillStyle = shot.color || "#111827";
      ctx.beginPath();
      ctx.arc(
        x + shot.x * mapScale,
        y + shot.y * mapScale,
        2.8,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    });

    if (state.explosion) {
      ctx.strokeStyle = "rgba(255,95,109,.86)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(
        x + state.explosion.x * mapScale,
        y + state.explosion.y * mapScale,
        Math.max(4, state.explosion.radius * mapScale),
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    }

    const viewWidth = window.innerWidth / (camera.scale || 1);
    const viewHeight = window.innerHeight / (camera.scale || 1);
    ctx.strokeStyle = "rgba(255,255,255,.82)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      x + Math.max(0, camera.x) * mapScale,
      y + Math.max(0, camera.y) * mapScale,
      Math.min(width, viewWidth * mapScale),
      Math.min(height, viewHeight * mapScale),
    );

    ctx.fillStyle = "#eef6ff";
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText("전술맵", x + 8, y + 15);
    ctx.restore();
  }

  function drawFortressAimMinimap(x, y, mapScale) {
    const player = currentPlayer();
    if (!player || !state.ready || hasProjectiles() || state.gameOver) return;
    const preview = simulateAimTrajectory(player, {
      maxSteps: 12,
      dt: 0.055,
      includeSplit: false,
    });
    if (!preview.points.length) return;
    const color = weaponConfig(player.weapon).color;
    ctx.save();
    ctx.strokeStyle = colorWithAlpha(color, 0.68);
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    preview.points.forEach((point, index) => {
      if (index % 2) return;
      const pointX = x + point.x * mapScale;
      const pointY = y + point.y * mapScale;
      if (index === 0) ctx.moveTo(pointX, pointY);
      else ctx.lineTo(pointX, pointY);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  const fortressFx = window.GoodEtcFx ? window.GoodEtcFx.createEngine() : null;
  let lastFortressExplosionKey = "";
  let lastFortressProjectileCount = 0;
  let lastFortressGameOver = false;
  let fortressTopbar = null;
  let fortressConsole = null;

  function syncFortressFx(dt) {
    if (!fortressFx) return;
    fortressFx.update(dt);
    const projectiles = state.projectiles || [];
    if (
      projectiles.length > lastFortressProjectileCount &&
      projectiles.length > 0
    ) {
      const p0 = projectiles[0];
      const wSpec = weaponConfig(p0.weapon);
      fortressFx.muzzle(
        p0.x,
        p0.y,
        Math.atan2(p0.vy || -1, p0.vx || 1),
        wSpec.color,
      );
      window.GoodEtcFx.audio.play("rocket", 0.9);
    }
    lastFortressProjectileCount = projectiles.length;

    projectiles.forEach((proj) => {
      if (Math.random() < 0.72) {
        const wSpec = weaponConfig(proj.weapon);
        fortressFx.smoke(proj.x, proj.y, "rgba(240, 246, 255, 0.45)", 1);
        fortressFx.spark(proj.x, proj.y, wSpec.color || "#ffd166", 1);
      }
    });

    if (state.explosion) {
      const key = `${Math.round(state.explosion.x)}_${Math.round(state.explosion.y)}_${Math.round(state.explosion.radius)}`;
      if (key !== lastFortressExplosionKey && state.explosion.age < 0.16) {
        lastFortressExplosionKey = key;
        const wSpec = weaponConfig(state.explosion.weapon);
        fortressFx.explode(state.explosion.x, state.explosion.y, {
          radius: state.explosion.radius || 54,
          color: wSpec.color || "#ff7a45",
          gravity: 340,
          sound: true,
        });
        fortressFx.hitstop(0.04);
      }
    }

    if (state.gameOver && !lastFortressGameOver) {
      lastFortressGameOver = true;
      const winner = state.players.find((p) => p.health > 0);
      if (winner) {
        fortressFx.confetti(winner.x, winner.y - 36, 48);
        window.GoodEtcFx.audio.play("victory");
        window.GoodEtcFx.showBanner(`${winner.name} 승리!`, {
          subtext: "재시작 버튼 또는 R 키로 새 라운드 시작",
          accent: "#ffd166",
          duration: 3200,
        });
      }
    } else if (!state.gameOver) {
      lastFortressGameOver = false;
    }
  }

  function updateFortressTopbarAndConsole() {
    const p1 = state.players[0];
    const p2 = state.players[1];
    const active = currentPlayer();
    if (fortressTopbar) {
      fortressTopbar.setStat("fStatTurn", active ? active.name : "-");
      const windVal = Math.round(state.wind || 0);
      fortressTopbar.setStat(
        "fStatWind",
        windVal === 0
          ? "0"
          : windVal > 0
            ? `→ ${windVal}`
            : `← ${Math.abs(windVal)}`,
      );
      fortressTopbar.setStat(
        "fStatP1",
        p1 ? `${Math.max(0, Math.round(p1.health))}` : "-",
      );
      fortressTopbar.setStat(
        "fStatP2",
        p2 ? `${Math.max(0, Math.round(p2.health))}` : "-",
      );
    }
    if (fortressConsole && active) {
      const ratio = clamp(
        ((active.power - powerMin) / (powerMax - powerMin)) * 100,
        0,
        100,
      );
      const fill = fortressConsole.querySelector("#fPowerFill");
      const label = fortressConsole.querySelector("#fPowerLabel");
      if (fill) fill.style.width = `${ratio}%`;
      if (label) {
        const moveVal = Math.max(0, Math.round(Number(active.moveLeft ?? 0)));
        label.textContent =
          window.innerWidth <= 680
            ? `각 ${Math.round(active.angle)}° · 파워 ${Math.round(active.power)}`
            : `각도 ${Math.round(active.angle)}° · 파워 ${Math.round(active.power)} · 이동 ${moveVal}`;
      }
      fortressConsole.querySelectorAll("[data-f-weapon]").forEach((btn) => {
        btn.classList.toggle(
          "is-active",
          btn.dataset.fWeapon === active.weapon,
        );
      });
      const items = active.items || {};
      const repairBtn = fortressConsole.querySelector("[data-f-item='repair']");
      const shieldBtn = fortressConsole.querySelector("[data-f-item='shield']");
      const powerBtn = fortressConsole.querySelector("[data-f-item='power']");
      if (repairBtn) repairBtn.textContent = `수리(${items.repair ?? 0})`;
      if (shieldBtn) shieldBtn.textContent = `보호(${items.shield ?? 0})`;
      if (powerBtn) powerBtn.textContent = `강화(${items.power ?? 0})`;
    }
  }

  function draw() {
    resizeCanvas();
    updateCamera();
    drawSky();
    const fxOffset = fortressFx ? fortressFx.getCameraOffset() : { x: 0, y: 0 };
    const shake = state.explosion
      ? Math.pow(Math.max(0, 1 - state.explosion.age / 0.55), 2) * 5
      : 0;
    ctx.save();
    if (shake || fxOffset.x || fxOffset.y) {
      ctx.translate(
        Math.sin(performance.now() / 18) * shake + fxOffset.x,
        Math.cos(performance.now() / 21) * shake + fxOffset.y,
      );
    }
    drawTerrain();
    drawImpactMarks();
    drawSupplyCrates();
    drawAimGuide();
    state.players.forEach(drawPlayer);
    drawProjectile();
    drawExplosion();
    if (fortressFx) {
      const view = getView();
      ctx.save();
      ctx.translate(view.x, view.y);
      ctx.scale(view.scale, view.scale);
      fortressFx.renderWorld(ctx);
      ctx.restore();
    }
    ctx.restore();
    drawFortressMinimap();
    updateFortressTopbarAndConsole();
  }

  function frame(now) {
    const dt = Math.min(0.04, (now - lastFrame) / 1000);
    lastFrame = now;
    syncFortressFx(dt);
    if (!fortressFx || !fortressFx.isHitstopped()) {
      updateLocal(dt);
    }
    if (mode === "local") syncUi();
    draw();
    requestAnimationFrame(frame);
  }

  document.getElementById("moveLeftButton").onclick = () =>
    action("move", { delta: -14 });
  document.getElementById("moveRightButton").onclick = () =>
    action("move", { delta: 14 });
  document.getElementById("angleDown").onclick = () =>
    action("angle", { delta: -2 });
  document.getElementById("angleUp").onclick = () =>
    action("angle", { delta: 2 });
  document.getElementById("powerDown").onclick = () =>
    action("power", { delta: -powerStep });
  document.getElementById("powerUp").onclick = () =>
    action("power", { delta: powerStep });
  document.getElementById("fireButton").onclick = () => action("fire");
  document.getElementById("restartButton").onclick = () => action("reset");
  ui.toggle.onclick = () =>
    setPanelCollapsed(!ui.panel.classList.contains("collapsed"));
  netInfo.toggle.onclick = () =>
    setNetInfoCollapsed(!netInfo.panel.classList.contains("collapsed"));
  netInfo.copy.onclick = () => {
    if (!latestShareUrl) return;
    copyText(latestShareUrl)
      .then(() => flashNetInfoCopy("초대 링크가 복사되었습니다."))
      .catch((error) => flashNetInfoCopy("복사 실패: " + error.message, true));
  };
  ui.repair.onclick = () => action("item", { item: "repair" });
  ui.shield.onclick = () => action("item", { item: "shield" });
  ui.powerShot.onclick = () => action("item", { item: "power" });
  ui.weaponButtons.forEach((button) => {
    button.onclick = () => action("weapon", { weapon: button.dataset.weapon });
  });

  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (
      [
        "arrowleft",
        "arrowright",
        "arrowup",
        "arrowdown",
        " ",
        "z",
        "x",
        "c",
        "v",
        "b",
      ].includes(key)
    ) {
      event.preventDefault();
    }
    if (key === "arrowleft") action("move", { delta: -14 });
    if (key === "arrowright") action("move", { delta: 14 });
    if (key === "arrowup") action("angle", { delta: 2 });
    if (key === "arrowdown") action("angle", { delta: -2 });
    if (key === "a") action("power", { delta: -powerStep });
    if (key === "d") action("power", { delta: powerStep });
    if (key === " ") action("fire");
    const weapon = weaponOrder.find(
      (weaponKey) => weapons[weaponKey].key.toLowerCase() === key,
    );
    if (weapon) action("weapon", { weapon });
    if (key === "1") action("item", { item: "repair" });
    if (key === "2") action("item", { item: "shield" });
    if (key === "3") action("item", { item: "power" });
    if (key === "r") action("reset");
  });

  // Mount Arcade 2.0 Topbar, Exclusive Drawers, Bottom Console & Drag-to-Aim
  if (window.GoodEtcHud) {
    shell.classList.add("has-topbar");
    ui.panel.classList.add("hud-drawer");
    netInfo.panel.classList.add("hud-drawer");

    fortressTopbar = window.GoodEtcHud.mountTopbar(shell, {
      title: mode === "multi" ? "포트리스 멀티" : "포트리스",
      accent: "#ffb84a",
      landscapeHint: true,
      stats: [
        { id: "fStatTurn", label: "턴", value: "P1" },
        { id: "fStatWind", label: "바람", value: "0" },
        { id: "fStatP1", label: "P1", value: "100" },
        { id: "fStatP2", label: "P2", value: "100" },
      ],
      actions: [
        { id: "fPanelBtn", icon: "⚙", title: "상세 상태/조작" },
        { id: "fNetBtn", icon: "i", title: "접속 및 초대 정보" },
      ],
    });

    const drawers = window.GoodEtcHud.createDrawerManager();
    drawers.register("panel", {
      button: fortressTopbar.getAction("fPanelBtn"),
      setOpen: (open) => {
        ui.panel.classList.toggle("is-open", open);
        ui.panel.classList.toggle("collapsed", !open);
      },
    });
    drawers.register("net", {
      button: fortressTopbar.getAction("fNetBtn"),
      setOpen: (open) => {
        netInfo.panel.classList.toggle("is-open", open);
        netInfo.panel.classList.toggle("collapsed", !open);
      },
    });

    fortressConsole = document.createElement("section");
    fortressConsole.className = "fortress-console";
    fortressConsole.setAttribute("aria-label", "포트리스 하단 조작 바");
    fortressConsole.innerHTML = `
      <div class="fortress-console-top">
        <div class="fortress-console-group">
          <button type="button" data-f-act="left" aria-label="왼쪽 이동">◀</button>
          <button type="button" data-f-act="right" aria-label="오른쪽 이동">▶</button>
          <button type="button" data-f-act="angUp" aria-label="포각 올리기">각+</button>
          <button type="button" data-f-act="angDown" aria-label="포각 내리기">각-</button>
        </div>
        <div class="fortress-power-bar" id="fPowerBar" title="클릭/드래그로 파워 조절">
          <div class="fortress-power-fill" id="fPowerFill"></div>
          <span class="fortress-power-label" id="fPowerLabel">파워 145</span>
        </div>
        <div class="fortress-console-group">
          <button type="button" class="is-fire" data-f-act="fire">발사 🔥</button>
          <button type="button" data-f-act="reset" title="재시작(R)">↺</button>
        </div>
      </div>
      <div class="fortress-console-bottom">
        <div class="fortress-console-group">
          <button type="button" data-f-weapon="standard">표준</button>
          <button type="button" data-f-weapon="impact">강타</button>
          <button type="button" data-f-weapon="burst">광역</button>
          <button type="button" data-f-weapon="split">분열</button>
          <button type="button" data-f-weapon="drill">굴착</button>
        </div>
        <div class="fortress-console-group">
          <button type="button" data-f-item="repair">수리</button>
          <button type="button" data-f-item="shield">보호</button>
          <button type="button" data-f-item="power">강화</button>
        </div>
      </div>
    `;
    shell.appendChild(fortressConsole);

    const holdRepeater = (btn, fn) => {
      let timer = 0;
      const stop = () => {
        window.clearInterval(timer);
        timer = 0;
      };
      btn.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        fn();
        stop();
        timer = window.setInterval(fn, 110);
      });
      btn.addEventListener("pointerup", stop);
      btn.addEventListener("pointercancel", stop);
      btn.addEventListener("pointerleave", stop);
    };

    holdRepeater(fortressConsole.querySelector('[data-f-act="left"]'), () =>
      action("move", { delta: -14 }),
    );
    holdRepeater(fortressConsole.querySelector('[data-f-act="right"]'), () =>
      action("move", { delta: 14 }),
    );
    holdRepeater(fortressConsole.querySelector('[data-f-act="angUp"]'), () =>
      action("angle", { delta: 2 }),
    );
    holdRepeater(fortressConsole.querySelector('[data-f-act="angDown"]'), () =>
      action("angle", { delta: -2 }),
    );
    fortressConsole
      .querySelector('[data-f-act="fire"]')
      .addEventListener("click", () => action("fire"));
    fortressConsole
      .querySelector('[data-f-act="reset"]')
      .addEventListener("click", () => action("reset"));
    fortressConsole.querySelectorAll("[data-f-weapon]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.GoodEtcFx?.audio.play("click", 0.7);
        action("weapon", { weapon: btn.dataset.fWeapon });
      });
    });
    fortressConsole.querySelectorAll("[data-f-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.GoodEtcFx?.audio.play("pickup", 0.85);
        action("item", { item: btn.dataset.fItem });
      });
    });

    const powerBar = fortressConsole.querySelector("#fPowerBar");
    let powerDragging = false;
    const setPowerFromPointer = (ev) => {
      const active = currentPlayer();
      if (!active || !powerBar) return;
      const rect = powerBar.getBoundingClientRect();
      const ratio = clamp(
        (ev.clientX - rect.left) / Math.max(1, rect.width),
        0,
        1,
      );
      const targetPower = Math.round(powerMin + ratio * (powerMax - powerMin));
      const delta = targetPower - Math.round(active.power);
      if (Math.abs(delta) >= 2) action("power", { delta });
    };
    powerBar.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      powerDragging = true;
      powerBar.setPointerCapture?.(ev.pointerId);
      setPowerFromPointer(ev);
    });
    powerBar.addEventListener("pointermove", (ev) => {
      if (powerDragging) setPowerFromPointer(ev);
    });
    const endPower = () => {
      powerDragging = false;
    };
    powerBar.addEventListener("pointerup", endPower);
    powerBar.addEventListener("pointercancel", endPower);

    // Direct canvas drag-to-aim (vertical = angle, horizontal = power)
    let aimDrag = null;
    canvas.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      aimDrag = { x: ev.clientX, y: ev.clientY, accumX: 0, accumY: 0 };
      canvas.setPointerCapture?.(ev.pointerId);
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (!aimDrag) return;
      aimDrag.accumX += ev.clientX - aimDrag.x;
      aimDrag.accumY += aimDrag.y - ev.clientY;
      aimDrag.x = ev.clientX;
      aimDrag.y = ev.clientY;
      if (Math.abs(aimDrag.accumY) >= 8) {
        const step = Math.trunc(aimDrag.accumY / 8) * 2;
        aimDrag.accumY %= 8;
        action("angle", { delta: step });
      }
      if (Math.abs(aimDrag.accumX) >= 12) {
        const step = Math.trunc(aimDrag.accumX / 12) * powerStep;
        aimDrag.accumX %= 12;
        action("power", { delta: step });
      }
    });
    const stopAimDrag = () => {
      aimDrag = null;
    };
    canvas.addEventListener("pointerup", stopAimDrag);
    canvas.addEventListener("pointercancel", stopAimDrag);
  }

  if (mode === "multi") connectMulti();
  updateNetInfo();
  syncUi();
  requestAnimationFrame(frame);
})();
