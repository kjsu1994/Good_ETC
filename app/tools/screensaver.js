/* =========================================================================
   Good ETC Studio OS — Multi-Scene 3D Screensaver
   Scenes:
     1) papertrails — Papertrails 3D Pop-up Village (MIT by xikhar)
     2) boilerRoom  — The Boiler Room 3D Gaussian Splat (MIT by Isaac Mason)
   - Zero-Double-WebGL: swaps single iframe on scene change
   - Hot-pause on tab switch (GPU 0% + 0.1s instant resume) & full about:blank
     unload on tab close
   - Adaptive Auto-Hide Glass HUD (3.2s), Clock/Weather Overlay, Fullscreen
     Immersion (ESC return), and Idle Auto-Start Watcher
   ========================================================================= */
(function () {
  "use strict";

  const App = window.GoodEtcApp;
  const Icons = window.GoodEtcIcons;
  const UI = window.GoodEtcUI;

  const HUD_HIDE_DELAY_MS = 3200;

  const SCREENSAVER_SCENES = {
    papertrails: {
      id: "papertrails",
      label: "종이 마을",
      fullTitle: "Papertrails 3D 팝업북",
      icon: "compass",
      onlineUrl: "https://xikhar.github.io/papertrails/",
      loadingText: "종이 세계를 펼치는 중...",
      buildUrl(prefs, seedOverride = null) {
        const base = new URL(
          "screensaver/papertrails/index.html",
          window.location.href,
        );
        const params = new URLSearchParams();
        params.set("autowalk", prefs.autoWalk !== false ? "1" : "0");
        params.set("hint", "0");
        params.set("quality", prefs.quality || "low");
        const wantNativePaperPiano =
          prefs.mute === false &&
          (!prefs.bgmTrack || prefs.bgmTrack === "paperPiano");
        const wantPaperSfx = Boolean(prefs.paperSfx);
        params.set("mute", wantNativePaperPiano || wantPaperSfx ? "0" : "1");
        params.set("sfx", wantPaperSfx ? "1" : "0");
        params.set("v", "407");
        if (prefs.night) params.set("night", "1");
        if (seedOverride !== null && Number.isFinite(seedOverride)) {
          params.set("seed", String(seedOverride));
        }
        base.search = params.toString();
        return base.toString();
      },
    },
    boilerRoom: {
      id: "boilerRoom",
      label: "보일러실",
      fullTitle: "The Boiler Room 3D 스플랫",
      icon: "flame",
      onlineUrl: "https://isaac-mason.github.io/the-boiler-room/",
      loadingText: "보일러실 불씨를 피우는 중...",
      buildUrl(prefs) {
        const base = new URL(
          "screensaver/boiler-room/index.html",
          window.location.href,
        );
        const params = new URLSearchParams();
        params.set("embed", "1");
        params.set("quality", prefs.quality || "low");
        params.set("autoorbit", prefs.autoOrbit !== false ? "1" : "0");
        if (prefs.boilerBlaze) params.set("blaze", "1");
        base.search = params.toString();
        return base.toString();
      },
    },
  };

  let activeSection = null;
  let idleLastActivity = Date.now();
  let idleTimerId = null;
  let returnView = null;
  let topbarPopoverOpen = false;
  let syncTopbarUi = null;

  const QUICK_IDLE_OPTIONS = [
    { mins: 0, label: "끔" },
    { mins: 3, label: "3분" },
    { mins: 5, label: "5분" },
    { mins: 10, label: "10분" },
    { mins: 15, label: "15분" },
  ];

  const BGM_TRACKS = [
    { id: "paperPiano", label: "종이 피아노" },
    {
      id: "raindropFlower",
      label: "Raindrop Flower",
      file: "screensaver/bgm/RaindropFlower.mp3",
    },
    {
      id: "title2002",
      label: "Title 2002",
      file: "screensaver/bgm/Title_2002.mp3",
    },
    { id: "musicBox", label: "포근한 오르골" },
    { id: "lofi", label: "따뜻한 로파이" },
    { id: "rainPiano", label: "비 오는 창가" },
    { id: "fireplace", label: "화덕 불멍" },
  ];

  const BGM_MODES = [
    { id: "repeatOne", label: "한곡 반복" },
    { id: "sequence", label: "연속 재생" },
    { id: "shuffle", label: "랜덤" },
  ];

  const BGM_SYNTH_ADVANCE_MS = 120000;

  function resolveBgmTrack(id) {
    return BGM_TRACKS.some((t) => t.id === id) ? id : "paperPiano";
  }

  function resolveBgmMode(id, legacyTrack) {
    if (BGM_MODES.some((m) => m.id === id)) return id;
    if (legacyTrack === "auto") return "sequence";
    return "repeatOne";
  }

  function findBgmTrackMeta(id) {
    return BGM_TRACKS.find((t) => t.id === id) || BGM_TRACKS[0];
  }

  /* ---- Living Desktop Sync: Real Time & Weather -> 3D Mood Profile ---- */
  function computeLivingProfile(now = new Date(), weather = undefined) {
    const dt = now instanceof Date ? now : new Date();
    const hour = dt.getHours();
    const night = hour >= 18 || hour < 6;
    const w =
      weather !== undefined ? weather : window.GoodEtcWeatherState || null;
    const main = String(w?.main || "").toLowerCase();
    const temp =
      w &&
      w.temp !== undefined &&
      w.temp !== null &&
      Number.isFinite(Number(w.temp))
        ? Number(w.temp)
        : null;

    if (main === "snow" || (temp !== null && temp <= 0)) {
      return {
        night,
        biome: "snow",
        bgm: "musicBox",
        boilerBlaze: true,
        moodLabel: main === "snow" ? "눈 · 설원 마을" : "한파 · 설원 마을",
      };
    }
    if (main === "rain" || main === "drizzle" || main === "thunderstorm") {
      return {
        night,
        biome: "pinewood",
        bgm: "raindropFlower",
        boilerBlaze: true,
        moodLabel: "비 · Raindrop Flower",
      };
    }
    if (
      main === "clouds" ||
      main === "mist" ||
      main === "fog" ||
      main === "haze" ||
      main === "smoke"
    ) {
      return {
        night,
        biome: "pinewood",
        bgm: "lofi",
        boilerBlaze: night || (temp !== null && temp <= 10),
        moodLabel: "흐림 · 소나무 숲",
      };
    }
    if (temp !== null && temp >= 27) {
      return {
        night,
        biome: "desert",
        bgm: "paperPiano",
        boilerBlaze: false,
        moodLabel: "더움 · 사막 오아시스",
      };
    }
    if (temp !== null && temp >= 10 && temp < 22) {
      return {
        night,
        biome: "blossom",
        bgm: "paperPiano",
        boilerBlaze: night,
        moodLabel: "맑음 · 벚꽃 정원",
      };
    }
    return {
      night,
      biome: "heartland",
      bgm: "paperPiano",
      boilerBlaze: night || (temp !== null && temp <= 10),
      moodLabel: night ? "밤 · 등불 초원" : "맑음 · 초원 마을",
    };
  }

  function countRemainingTodos() {
    try {
      const list = App.storage.getJson(App.STORAGE_KEYS.todos, []);
      if (!Array.isArray(list)) return 0;
      return list.filter((t) => t && !t.done && !t.completed).length;
    } catch (_e) {
      return 0;
    }
  }

  /* ---- Zero-Asset Web Audio Healing BGM Synth Engine ---- */
  function createScreensaverBgmEngine() {
    let ctx = null;
    let masterGain = null;
    let dryGain = null;
    let wetGain = null;
    let currentTrack = null;
    let stepTimer = null;
    let ambientNodes = [];
    let barIdx = 0;
    let stepIdx = 0;
    let fileDecks = [];
    let activeDeckIdx = 0;
    let fileLoopTimer = null;
    let fileCrossfading = false;
    let fileActiveUrl = "";
    let fileLoopSingle = true;
    let fileOnEnd = null;
    const FILE_TARGET_VOL = 0.55;

    function ensureFileDecks() {
      if (fileDecks.length === 2) return;
      fileDecks = [new Audio(), new Audio()];
      fileDecks.forEach((a) => {
        a.loop = false;
        a.preload = "auto";
        a.volume = 0;
      });
    }

    function stopFileAudio() {
      if (fileLoopTimer) {
        clearInterval(fileLoopTimer);
        fileLoopTimer = null;
      }
      fileCrossfading = false;
      fileDecks.forEach((a) => {
        try {
          a.pause();
          a.volume = 0;
        } catch (_e) {}
      });
    }

    function startFileDeck(deck, url, targetVol, fadeMs = 550) {
      if (deck.src !== url) {
        deck.src = url;
      }
      try {
        deck.currentTime = 0;
      } catch (_e) {}
      deck.volume = 0.01;
      const p = deck.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
      const startTs = performance.now();
      const ramp = () => {
        if (!fileLoopTimer || deck.paused) return;
        const frac = Math.min(1, (performance.now() - startTs) / fadeMs);
        deck.volume = Math.min(
          targetVol,
          Math.sin(frac * (Math.PI / 2)) * targetVol,
        );
        if (frac < 1) requestAnimationFrame(ramp);
      };
      requestAnimationFrame(ramp);
    }

    function playFileTrack(trackId, relPath, options = {}) {
      stopTimers();
      clearAmbient();
      if (ctx && masterGain) {
        masterGain.gain.cancelScheduledValues(ctx.currentTime);
        masterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.14);
      }
      ensureFileDecks();
      fileLoopSingle = options.loopSingle !== false;
      fileOnEnd = typeof options.onEnd === "function" ? options.onEnd : null;
      const absUrl = new URL(relPath, window.location.href).toString();
      const curDeck = fileDecks[activeDeckIdx];
      if (
        currentTrack === trackId &&
        fileActiveUrl === absUrl &&
        curDeck &&
        !curDeck.paused
      ) {
        return;
      }
      stopFileAudio();
      currentTrack = trackId;
      fileActiveUrl = absUrl;
      activeDeckIdx = 0;
      const deckA = fileDecks[0];
      const deckB = fileDecks[1];
      if (deckB.src !== absUrl) deckB.src = absUrl;

      // Monitor active deck: equal-power crossfade loop (repeatOne) OR smooth advance (sequence/shuffle)
      fileLoopTimer = setInterval(() => {
        if (currentTrack !== trackId) return;
        const active = fileDecks[activeDeckIdx];
        const nextIdx = 1 - activeDeckIdx;
        const standby = fileDecks[nextIdx];
        if (!active || active.paused) return;
        const dur = active.duration;
        if (!Number.isFinite(dur) || dur <= 0.6) return;
        const fadeSec = Math.min(1.8, Math.max(0.25, dur * 0.12));
        const remaining = dur - active.currentTime;
        if (!fileCrossfading && remaining <= fadeSec) {
          fileCrossfading = true;
          const fadeMs = Math.max(250, Math.round(fadeSec * 1000));
          const fadeStart = performance.now();

          if (!fileLoopSingle && fileOnEnd) {
            const finishCb = fileOnEnd;
            const fadeOutOnly = () => {
              if (!fileLoopTimer || currentTrack !== trackId) return;
              const frac = Math.min(
                1,
                (performance.now() - fadeStart) / fadeMs,
              );
              active.volume = Math.max(
                0,
                Math.cos(frac * (Math.PI / 2)) * FILE_TARGET_VOL,
              );
              if (frac < 1) {
                requestAnimationFrame(fadeOutOnly);
              } else {
                fileCrossfading = false;
                finishCb();
              }
            };
            requestAnimationFrame(fadeOutOnly);
            return;
          }

          if (standby.src !== absUrl) standby.src = absUrl;
          try {
            standby.currentTime = 0;
          } catch (_e) {}
          standby.volume = 0.01;
          const sp = standby.play();
          if (sp && typeof sp.catch === "function") sp.catch(() => {});

          const stepCrossfade = () => {
            if (!fileLoopTimer || currentTrack !== trackId) return;
            const frac = Math.min(1, (performance.now() - fadeStart) / fadeMs);
            const outVol = Math.cos(frac * (Math.PI / 2)) * FILE_TARGET_VOL;
            const inVol = Math.sin(frac * (Math.PI / 2)) * FILE_TARGET_VOL;
            active.volume = Math.max(0, Math.min(FILE_TARGET_VOL, outVol));
            standby.volume = Math.max(0, Math.min(FILE_TARGET_VOL, inVol));
            if (frac < 1) {
              requestAnimationFrame(stepCrossfade);
            } else {
              try {
                active.pause();
                active.currentTime = 0;
                active.volume = 0;
              } catch (_e) {}
              standby.volume = FILE_TARGET_VOL;
              activeDeckIdx = nextIdx;
              fileCrossfading = false;
            }
          };
          requestAnimationFrame(stepCrossfade);
        }
      }, 120);

      startFileDeck(deckA, absUrl, FILE_TARGET_VOL, 550);
    }

    function midiToHz(midi) {
      return 440 * Math.pow(2, (midi - 69) / 12);
    }

    function createSoftReverbBuffer(audioCtx) {
      const rate = audioCtx.sampleRate;
      const len = Math.floor(rate * 2.1);
      const buf = audioCtx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buf.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const t = i / len;
          const env = Math.pow(1 - t, 2.4) * Math.min(1, i / (rate * 0.025));
          const white = Math.random() * 2 - 1;
          lp = lp * 0.72 + white * 0.28;
          data[i] = lp * env * 0.45;
        }
      }
      return buf;
    }

    function createNoiseBuffer(audioCtx, seconds, mode) {
      const rate = audioCtx.sampleRate;
      const len = Math.floor(rate * seconds);
      const buf = audioCtx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buf.getChannelData(ch);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let last = 0;
        for (let i = 0; i < len; i++) {
          const w = Math.random() * 2 - 1;
          if (mode === "brown") {
            last = (last + 0.02 * w) / 1.02;
            data[i] = last * 3.2;
          } else {
            b0 = 0.997 * b0 + w * 0.029;
            b1 = 0.985 * b1 + w * 0.032;
            b2 = 0.95 * b2 + w * 0.048;
            data[i] = (b0 + b1 + b2 + w * 0.02) * 1.1;
          }
        }
      }
      return buf;
    }

    function ensureContext() {
      if (ctx) {
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        return true;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 3;
      comp.connect(ctx.destination);

      masterGain = ctx.createGain();
      masterGain.gain.value = 0.0001;
      masterGain.connect(comp);

      dryGain = ctx.createGain();
      dryGain.gain.value = 0.76;
      dryGain.connect(masterGain);

      const convolver = ctx.createConvolver();
      convolver.buffer = createSoftReverbBuffer(ctx);
      wetGain = ctx.createGain();
      wetGain.gain.value = 0.36;
      dryGain.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(masterGain);

      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return true;
    }

    function playTone({
      midi,
      when,
      dur = 1.6,
      vel = 0.14,
      wave = "sine",
      overtone = 0,
      cutoff = 1600,
      attack = 0.018,
      detune = 0,
      pan = 0,
    }) {
      if (!ctx || !dryGain) return;
      const freq = midiToHz(midi);
      const t0 = Math.max(ctx.currentTime + 0.01, when);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(vel, t0 + attack);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(cutoff, t0);
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(260, cutoff * 0.45),
        t0 + dur,
      );
      filter.Q.value = 0.6;

      const osc = ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, t0);
      if (detune) osc.detune.setValueAtTime(detune, t0);
      osc.connect(filter);

      let osc2 = null;
      if (overtone > 0) {
        osc2 = ctx.createOscillator();
        const og = ctx.createGain();
        osc2.type = "sine";
        osc2.frequency.setValueAtTime(freq * overtone, t0);
        og.gain.value = 0.24;
        osc2.connect(og);
        og.connect(filter);
      }

      filter.connect(env);
      if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = Math.max(-0.6, Math.min(0.6, pan));
        env.connect(p);
        p.connect(dryGain);
      } else {
        env.connect(dryGain);
      }

      osc.start(t0);
      osc.stop(t0 + dur + 0.06);
      if (osc2) {
        osc2.start(t0);
        osc2.stop(t0 + dur + 0.06);
      }
    }

    function playCrackle(when) {
      if (!ctx || !dryGain) return;
      const t0 = Math.max(ctx.currentTime + 0.01, when);
      const len = Math.floor(ctx.sampleRate * (0.012 + Math.random() * 0.025));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 3.2);
        d[i] = (Math.random() * 2 - 1) * decay;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 1500 + Math.random() * 2600;
      bp.Q.value = 2.2;
      const g = ctx.createGain();
      g.gain.value = 0.055 + Math.random() * 0.075;
      src.connect(bp);
      bp.connect(g);
      if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = (Math.random() * 2 - 1) * 0.45;
        g.connect(p);
        p.connect(dryGain);
      } else {
        g.connect(dryGain);
      }
      src.start(t0);
    }

    function clearAmbient() {
      ambientNodes.forEach((node) => {
        try {
          if (typeof node.stop === "function") node.stop();
        } catch (_e) {}
        try {
          if (typeof node.disconnect === "function") node.disconnect();
        } catch (_e) {}
      });
      ambientNodes = [];
    }

    function startAmbientLayer(kind) {
      if (!ctx || !masterGain) return;
      if (kind === "rain") {
        const src = ctx.createBufferSource();
        src.buffer = createNoiseBuffer(ctx, 4, "pink");
        src.loop = true;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 1050;
        bp.Q.value = 0.55;
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 2400;
        const g = ctx.createGain();
        g.gain.value = 0.095;
        src.connect(bp);
        bp.connect(lp);
        lp.connect(g);
        g.connect(masterGain);
        src.start();
        ambientNodes.push(src, bp, lp, g);
      } else if (kind === "vinyl") {
        const src = ctx.createBufferSource();
        src.buffer = createNoiseBuffer(ctx, 3, "pink");
        src.loop = true;
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 1200;
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 4200;
        const g = ctx.createGain();
        g.gain.value = 0.018;
        src.connect(hp);
        hp.connect(lp);
        lp.connect(g);
        g.connect(masterGain);
        src.start();
        ambientNodes.push(src, hp, lp, g);
      } else if (kind === "hearth") {
        const src = ctx.createBufferSource();
        src.buffer = createNoiseBuffer(ctx, 4, "brown");
        src.loop = true;
        const lp = ctx.createBiquadFilter();
        lp.type = "lowpass";
        lp.frequency.value = 165;
        const g = ctx.createGain();
        g.gain.value = 0.22;
        src.connect(lp);
        lp.connect(g);
        g.connect(masterGain);
        src.start();
        ambientNodes.push(src, lp, g);
      }
    }

    const CHORDS = {
      paperPiano: [
        [48, 55, 60, 64],
        [45, 52, 57, 60],
        [41, 48, 53, 57],
        [43, 50, 55, 59],
      ],
      musicBox: [
        [65, 69, 72, 76, 79],
        [64, 67, 71, 74, 79],
        [62, 65, 69, 72, 76],
        [60, 64, 67, 71, 76],
        [58, 62, 65, 69, 74],
        [57, 60, 64, 67, 72],
        [55, 58, 62, 65, 70],
        [60, 64, 67, 70, 74],
      ],
      lofi: [
        [50, 53, 57, 60, 64],
        [43, 53, 57, 59, 64],
        [48, 52, 55, 59, 62],
        [45, 52, 55, 60, 62],
        [41, 48, 52, 57, 60],
        [40, 47, 50, 55, 59],
        [50, 53, 57, 60, 64],
        [43, 50, 53, 57, 60],
      ],
      rainPiano: [
        [45, 52, 55, 59, 64],
        [41, 48, 52, 57, 60],
        [48, 55, 59, 62, 64],
        [40, 47, 50, 55, 59],
      ],
      fireplace: [
        [48, 55, 62, 64],
        [45, 52, 59, 60],
        [41, 48, 55, 57],
        [43, 50, 55, 62],
      ],
    };

    function scheduleStep() {
      if (!ctx || !currentTrack) return;
      const now = ctx.currentTime + 0.03;
      const prog = CHORDS[currentTrack] || CHORDS.paperPiano;
      const chord = prog[barIdx % prog.length];

      if (currentTrack === "paperPiano") {
        if (stepIdx % 4 === 0) {
          chord.forEach((m, i) =>
            playTone({
              midi: m,
              when: now + i * 0.055,
              dur: 2.3,
              vel: i === 0 ? 0.13 : 0.085,
              wave: "triangle",
              cutoff: 1150,
              attack: 0.025,
              pan: (i - 1.5) * 0.16,
            }),
          );
        }
        const arp = chord[stepIdx % chord.length] + 12;
        if (stepIdx % 2 === 1 || Math.random() < 0.65) {
          playTone({
            midi: arp,
            when: now + 0.02,
            dur: 1.5,
            vel: 0.075,
            wave: "sine",
            overtone: 2,
            cutoff: 1500,
            attack: 0.02,
            pan: ((stepIdx % 4) - 1.5) * 0.2,
          });
        }
        stepIdx = (stepIdx + 1) % 4;
        if (stepIdx === 0) barIdx++;
      } else if (currentTrack === "musicBox") {
        const pattern = [0, 2, 4, 3, 1, 4];
        const note = chord[pattern[stepIdx % pattern.length] % chord.length];
        playTone({
          midi: note + (stepIdx === 2 ? 12 : 0),
          when: now,
          dur: 1.75,
          vel: stepIdx % 3 === 0 ? 0.11 : 0.08,
          wave: "sine",
          overtone: 3,
          cutoff: 3200,
          attack: 0.008,
          pan: ((stepIdx % 5) - 2) * 0.16,
        });
        if (stepIdx === 0) {
          playTone({
            midi: chord[0] - 12,
            when: now,
            dur: 2.6,
            vel: 0.085,
            wave: "sine",
            cutoff: 1200,
            attack: 0.02,
            pan: -0.1,
          });
        }
        stepIdx = (stepIdx + 1) % 6;
        if (stepIdx === 0) barIdx++;
      } else if (currentTrack === "lofi") {
        if (stepIdx === 0) {
          chord.forEach((m, i) => {
            playTone({
              midi: m,
              when: now + i * 0.032,
              dur: 3.1,
              vel: i === 0 ? 0.12 : 0.075,
              wave: "triangle",
              cutoff: 880,
              attack: 0.03,
              detune: i % 2 === 0 ? -4 : 4,
              pan: (i - 2) * 0.14,
            });
          });
        } else if (stepIdx === 2 || (stepIdx === 3 && Math.random() < 0.6)) {
          const mel = chord[2 + (stepIdx % (chord.length - 2))] + 12;
          playTone({
            midi: mel,
            when: now + 0.04,
            dur: 1.4,
            vel: 0.068,
            wave: "sine",
            overtone: 2,
            cutoff: 1100,
            attack: 0.025,
            detune: 3,
            pan: 0.18,
          });
        }
        stepIdx = (stepIdx + 1) % 4;
        if (stepIdx === 0) barIdx++;
      } else if (currentTrack === "rainPiano") {
        if (stepIdx === 0) {
          chord.slice(0, 3).forEach((m, i) =>
            playTone({
              midi: m,
              when: now + i * 0.09,
              dur: 3.8,
              vel: i === 0 ? 0.11 : 0.072,
              wave: "triangle",
              cutoff: 920,
              attack: 0.045,
              pan: (i - 1) * 0.2,
            }),
          );
        }
        if (stepIdx === 1 || stepIdx === 3) {
          const hi = chord[(stepIdx + barIdx) % chord.length] + 12;
          playTone({
            midi: hi,
            when: now + 0.08,
            dur: 2.5,
            vel: 0.068,
            wave: "sine",
            cutoff: 1250,
            attack: 0.035,
            pan: stepIdx === 1 ? -0.25 : 0.25,
          });
        }
        stepIdx = (stepIdx + 1) % 4;
        if (stepIdx === 0) barIdx++;
      } else if (currentTrack === "fireplace") {
        // Organic fireplace crackles + warm slow hearth drone
        const pops = 1 + Math.floor(Math.random() * 3);
        for (let k = 0; k < pops; k++) {
          playCrackle(now + Math.random() * 0.68);
        }
        if (stepIdx === 0) {
          chord.forEach((m, i) =>
            playTone({
              midi: m,
              when: now + i * 0.14,
              dur: 5.2,
              vel: i === 0 ? 0.085 : 0.052,
              wave: "sine",
              cutoff: 720,
              attack: 0.55,
              detune: i % 2 === 0 ? -5 : 5,
              pan: (i - 1.5) * 0.18,
            }),
          );
        }
        stepIdx = (stepIdx + 1) % 6;
        if (stepIdx === 0) barIdx++;
      }
    }

    function stopTimers() {
      if (stepTimer) {
        clearInterval(stepTimer);
        stepTimer = null;
      }
    }

    function play(trackId, options = {}) {
      const meta = findBgmTrackMeta(trackId);
      if (meta && meta.file) {
        playFileTrack(meta.id, meta.file, options);
        return;
      }
      stopFileAudio();
      const next = CHORDS[trackId] ? trackId : "lofi";
      if (!ensureContext()) return;
      if (currentTrack === next && stepTimer) {
        masterGain.gain.setTargetAtTime(0.62, ctx.currentTime, 0.28);
        return;
      }
      stopTimers();
      clearAmbient();
      currentTrack = next;
      barIdx = 0;
      stepIdx = 0;

      if (next === "rainPiano") startAmbientLayer("rain");
      else if (next === "lofi") startAmbientLayer("vinyl");
      else if (next === "fireplace") startAmbientLayer("hearth");

      masterGain.gain.cancelScheduledValues(ctx.currentTime);
      masterGain.gain.setTargetAtTime(0.62, ctx.currentTime, 0.32);

      const stepMsMap = {
        paperPiano: 760,
        musicBox: 470,
        lofi: 830,
        rainPiano: 1050,
        fireplace: 720,
      };
      scheduleStep();
      stepTimer = setInterval(scheduleStep, stepMsMap[next] || 800);
    }

    function stop() {
      stopTimers();
      clearAmbient();
      stopFileAudio();
      currentTrack = null;
      if (ctx && masterGain) {
        masterGain.gain.cancelScheduledValues(ctx.currentTime);
        masterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.16);
      }
    }

    return {
      play,
      stop,
      get track() {
        return currentTrack;
      },
      get fileSrc() {
        return fileDecks[activeDeckIdx] ? fileDecks[activeDeckIdx].src : "";
      },
    };
  }

  const bgmEngine = createScreensaverBgmEngine();

  function resolveScene(id) {
    return SCREENSAVER_SCENES[id] || SCREENSAVER_SCENES.papertrails;
  }

  function buildPapertrailsUrl(prefs, seedOverride = null) {
    return SCREENSAVER_SCENES.papertrails.buildUrl(prefs, seedOverride);
  }

  function buildSceneUrl(prefs, seedOverride = null) {
    const scene = resolveScene(prefs?.scene);
    return scene.buildUrl(prefs || {}, seedOverride);
  }

  function formatScreensaverClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    const dateStr = `${now.getMonth() + 1}월 ${now.getDate()}일 (${days[now.getDay()]})`;
    const weatherEl = document.getElementById("topbar-weather");
    const weatherText = weatherEl ? weatherEl.textContent.trim() : "";
    const cleanWeather =
      weatherText && !weatherText.includes("불러오는 중") ? weatherText : "";
    return { timeStr: `${hh}:${mm}`, dateStr, weatherStr: cleanWeather };
  }

  function closeTopbarPopover() {
    topbarPopoverOpen = false;
    const pop = document.getElementById("topbar-ss-popover");
    const menuBtn = document.getElementById("btn-topbar-ss-menu");
    if (pop) pop.classList.add("hidden");
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  }

  function launchQuick(opts = {}) {
    closeTopbarPopover();
    const curView =
      typeof UI.getActiveView === "function" ? UI.getActiveView() : "home";
    if (curView && curView !== "screensaver") {
      returnView = curView;
    } else if (opts.fromIdle && !returnView) {
      returnView = "home";
    }
    idleLastActivity = Date.now();
    const openOpts = {
      fullscreen: true,
      fromIdle: Boolean(opts.fromIdle),
    };
    if (opts.scene && SCREENSAVER_SCENES[opts.scene]) {
      openOpts.scene = opts.scene;
    }
    UI.openTool("screensaver", openOpts);
  }

  function initTopbarQuickScreensaver() {
    const wrap = document.getElementById("topbar-ss-wrap");
    const launchBtn = document.getElementById("btn-topbar-screensaver");
    const menuBtn = document.getElementById("btn-topbar-ss-menu");
    const popover = document.getElementById("topbar-ss-popover");
    const dotEl = document.getElementById("topbar-ss-dot");
    if (!wrap || !launchBtn || !menuBtn || !popover) return;

    const renderPopover = () => {
      const prefs = App.getScreensaverPrefs();
      const curScene = resolveScene(prefs.scene);
      const idleMins = Number(prefs.idleMinutes || 0);

      if (dotEl) dotEl.classList.toggle("hidden", idleMins <= 0);
      const tipText =
        idleMins > 0
          ? `화면보호기 바로 실행 · ${curScene.label} · ${idleMins}분 자동 (Alt+S)`
          : `화면보호기 바로 실행 · ${curScene.label} (Alt+S)`;
      launchBtn.setAttribute("data-tip", tipText);
      launchBtn.setAttribute("aria-label", tipText);

      const sceneRows = Object.values(SCREENSAVER_SCENES)
        .map((sc) => {
          const isCur = sc.id === curScene.id;
          return `
            <button type="button" class="topbar-ss-scene-item ${isCur ? "is-active" : ""}" data-top-ss-launch="${sc.id}" role="menuitem">
              <span class="topbar-ss-scene-main">
                ${Icons.svg(sc.icon, "svg-ic-sm")}
                <span>${App.escapeHtml(sc.label)}</span>
              </span>
              <span class="topbar-ss-scene-sub">${isCur ? "기본 · 실행" : "실행"}</span>
            </button>
          `;
        })
        .join("");

      const idleChips = QUICK_IDLE_OPTIONS.map(
        (opt) => `
          <button type="button" class="topbar-ss-idle-chip ${idleMins === opt.mins ? "is-active" : ""}" data-top-ss-idle="${opt.mins}">
            ${opt.label}
          </button>
        `,
      ).join("");

      popover.innerHTML = `
        <div class="topbar-ss-pop-head">
          <span>화면보호기 바로 실행</span>
          <kbd>Alt+S</kbd>
        </div>
        <div class="topbar-ss-scene-list">${sceneRows}</div>
        <div class="topbar-ss-idle-block">
          <div class="topbar-ss-pop-head">
            <span>자리비움 자동실행</span>
            <span>${idleMins > 0 ? `${idleMins}분` : "꺼짐"}</span>
          </div>
          <div class="topbar-ss-idle-chips">${idleChips}</div>
        </div>
        <div class="topbar-ss-pop-foot">
          <button type="button" class="btn btn-sm" id="btn-top-ss-open-tab">
            ${Icons.svg("monitor", "svg-ic-sm")} <span>화면보호기 탭에서 열기</span>
          </button>
        </div>
      `;

      popover.querySelectorAll("[data-top-ss-launch]").forEach((btn) => {
        btn.onclick = () => launchQuick({ scene: btn.dataset.topSsLaunch });
      });

      popover.querySelectorAll("[data-top-ss-idle]").forEach((btn) => {
        btn.onclick = () => {
          const mins = Number(btn.dataset.topSsIdle) || 0;
          App.setScreensaverPrefs({ idleMinutes: mins });
          idleLastActivity = Date.now();
          UI.showToast(
            mins
              ? `${mins}분 동안 자리 비움 시 화면보호기가 자동 실행됩니다.`
              : "자리 비움 자동 실행을 껐습니다.",
            "info",
          );
          renderPopover();
        };
      });

      const openTabBtn = popover.querySelector("#btn-top-ss-open-tab");
      if (openTabBtn) {
        openTabBtn.onclick = () => {
          closeTopbarPopover();
          returnView = null;
          UI.openTool("screensaver");
        };
      }
    };

    syncTopbarUi = renderPopover;

    const togglePopover = () => {
      if (topbarPopoverOpen) {
        closeTopbarPopover();
        return;
      }
      UI.closeOverlays();
      renderPopover();
      topbarPopoverOpen = true;
      popover.classList.remove("hidden");
      menuBtn.setAttribute("aria-expanded", "true");
    };

    launchBtn.addEventListener("click", () => launchQuick());
    launchBtn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePopover();
    });
    menuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover();
    });

    document.addEventListener("pointerdown", (e) => {
      if (topbarPopoverOpen && !wrap.contains(e.target)) {
        closeTopbarPopover();
      }
    });

    window.addEventListener("goodetc:screensaver-prefs-changed", renderPopover);
    renderPopover();
  }

  function initIdleWatcher() {
    if (idleTimerId) return;
    const markActive = () => {
      idleLastActivity = Date.now();
    };
    ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"].forEach(
      (evt) => {
        window.addEventListener(evt, markActive, { passive: true });
      },
    );
    idleTimerId = setInterval(() => {
      if (document.hidden) return;
      const prefs = App.getScreensaverPrefs();
      const mins = Number(prefs.idleMinutes || 0);
      if (!mins || mins <= 0) return;
      if (activeSection && !activeSection.classList.contains("hidden")) return;
      const elapsedMin = (Date.now() - idleLastActivity) / 60000;
      if (elapsedMin >= mins) {
        launchQuick({ fromIdle: true });
      }
    }, 10000);
  }

  UI.registerTool({
    id: "screensaver",
    title: "화면보호기",
    shortTitle: "화면보호기",
    subtitle:
      "종이 마을 · 보일러실 3D 힐링 씬 · 감성 시계 · 전체화면 몰입 모드",
    group: "network",
    icon: "monitor",
    keywords: [
      "screensaver",
      "papertrails",
      "boiler",
      "3d",
      "wallpaper",
      "idle",
      "clock",
      "화면보호기",
      "종이",
      "보일러",
      "불멍",
      "휴식",
      "시계",
    ],
    mount(root, { buildToolHeader, wireToolHeader }) {
      const env = App.detectAppEnvironment();
      let prefs = App.getScreensaverPrefs();
      let currentSceneId = resolveScene(prefs.scene).id;
      let currentSeed = null;
      let isFullscreen = false;
      let isStageActive = false;
      let hudHideTimer = null;
      let hudHovering = false;
      let settingsOpen = false;
      let clockTimer = null;
      let livingTimer = null;
      let lastLivingKey = "";
      let silentJumpPending = false;
      let autoBgmTimer = null;
      let jumpAckTimer = null;
      let liveState = {
        autoWalk: prefs.autoWalk !== false,
        night: Boolean(prefs.night),
        musicOn: prefs.mute === false,
        bgmTrack: resolveBgmTrack(prefs.bgmTrack),
        bgmMode: resolveBgmMode(prefs.bgmMode, prefs.bgmTrack),
        sfxOn: Boolean(prefs.paperSfx),
        livingSync: Boolean(prefs.livingSync),
        autoOrbit: prefs.autoOrbit !== false,
        blaze: Boolean(prefs.boilerBlaze),
      };

      const sceneSwitchHtml = Object.values(SCREENSAVER_SCENES)
        .map(
          (sc) => `
          <button type="button" class="ss-scene-btn ${sc.id === currentSceneId ? "is-active" : ""}" data-ss-scene="${sc.id}">
            ${Icons.svg(sc.icon, "svg-ic-sm")} <span>${sc.label}</span>
          </button>
        `,
        )
        .join("");

      root.innerHTML = `
        ${buildToolHeader(this, {
          extraActionsHtml: `
            <div class="ss-scene-switch" role="group" aria-label="화면보호기 테마 선택">${sceneSwitchHtml}</div>
            <button type="button" class="btn btn-sm btn-primary" id="btn-ss-fullscreen-top">${Icons.svg("maximize", "svg-ic-sm")} 전체화면</button>
          `,
          helpHtml:
            "<div><strong>멀티 3D 화면보호기</strong> — <strong>종이 마을</strong>(Papertrails · MIT): 자동 산책 · 클릭/WASD 탐험 · <code>N</code> 낮/밤 · <code>V</code> 시점 · <code>M</code> 피아노 음악. <strong>보일러실</strong>(The Boiler Room · MIT): 검댕이들이 석탄을 나르는 3D Gaussian Splat 화덕 · 드래그로 시점 회전 · 생명체/석탄 톡 클릭 가능. 다른 탭으로 이동하면 GPU 루프가 즉시 일시정지됩니다.</div>",
        })}

        <div class="ss-stage" id="ss-stage" data-native-context="1">
          ${
            env.isFile
              ? `
            <div class="ss-file-fallback">
              <div class="ss-fallback-ic">${Icons.svg("monitor", "svg-ic-lg")}</div>
              <h3>로컬 파일(file://)에서는 브라우저 보안상 3D 에셋 로딩이 제한됩니다</h3>
              <p>Docker(<code>localhost:8085</code>) · <code>GoodETC_Launcher.exe</code> · <code>python game/server.py</code> · GitHub Pages 환경에서는 100% 오프라인으로 즉시 실행됩니다.</p>
              <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
                <a class="btn btn-primary" href="${SCREENSAVER_SCENES.papertrails.onlineUrl}" target="_blank" rel="noopener noreferrer">${Icons.svg("externalLink", "svg-ic-sm")} 종이 마을 온라인</a>
                <a class="btn" href="${SCREENSAVER_SCENES.boilerRoom.onlineUrl}" target="_blank" rel="noopener noreferrer">${Icons.svg("externalLink", "svg-ic-sm")} 보일러실 온라인</a>
              </div>
            </div>
          `
              : `
            <iframe
              id="ss-iframe"
              class="ss-iframe"
              title="Good ETC 3D 화면보호기"
              allow="autoplay; fullscreen"
              data-native-context="1"
            ></iframe>

            <div class="ss-loading" id="ss-loading">
              <span class="u-loader-dots" aria-hidden="true"><span></span><span></span><span></span></span>
              <span id="ss-loading-text">${resolveScene(currentSceneId).loadingText}</span>
            </div>

            <!-- Minimalist Aesthetic Clock / Date / Weather Overlay -->
            <div class="ss-clock-overlay ${prefs.showClock === false ? "hidden" : ""}" id="ss-clock-overlay">
              <div class="ss-clock-time" id="ss-clock-time">--:--</div>
              <div class="ss-clock-meta">
                <span id="ss-clock-date"></span>
                <span id="ss-clock-weather"></span>
              </div>
              <div class="ss-living-pill ${liveState.livingSync ? "" : "hidden"}" id="ss-living-pill">
                <span class="ss-living-dot" aria-hidden="true"></span>
                <span id="ss-living-text">리빙 연동 활성</span>
              </div>
            </div>

            <!-- Fullscreen ESC Exit Hint -->
            <div class="ss-esc-hint" id="ss-esc-hint">ESC 또는 닫기 버튼으로 작업 화면으로 돌아갑니다</div>

            <!-- Compact Glass Settings Popover (opens above the 1-row HUD) -->
            <div class="ss-hud-panel hidden" id="ss-hud-panel" role="dialog" aria-label="화면보호기 세부 설정">
              <div class="ss-panel-head">
                <span>화면보호기 설정</span>
                <button type="button" class="ss-panel-close" id="btn-ss-panel-close" aria-label="설정 닫기">
                  ${Icons.svg("x", "svg-ic-sm")}
                </button>
              </div>

              <div class="ss-panel-section">
                <span class="ss-panel-label">배경음악 · 사운드</span>
                <div class="ss-panel-bgm-row">
                  <select id="sel-ss-bgm" class="ss-panel-select" title="배경음악 테마 선택">
                    ${BGM_TRACKS.map((tr) => `<option value="${tr.id}" ${liveState.bgmTrack === tr.id ? "selected" : ""}>BGM: ${tr.label}</option>`).join("")}
                  </select>
                  <button type="button" class="ss-panel-icon-btn" id="btn-ss-bgm-next" title="다음 곡으로 전환" aria-label="다음 곡">
                    ${Icons.svg("chevronRight", "svg-ic-sm")}
                  </button>
                </div>
                <div class="ss-panel-seg" role="group" aria-label="배경음악 재생 방식">
                  ${BGM_MODES.map((m) => `<button type="button" class="ss-panel-seg-btn ${liveState.bgmMode === m.id ? "is-active" : ""}" data-ss-bgm-mode="${m.id}">${m.label}</button>`).join("")}
                </div>
                <div class="ss-panel-chips ss-ctrl-papertrails">
                  <button type="button" class="ss-hud-btn ${liveState.sfxOn ? "is-on" : ""}" id="btn-ss-sfx" title="발자국 · 종이 접힘 효과음 ON/OFF">
                    ${Icons.svg("sparkles", "svg-ic-sm")} <span>발자국 · 종이 효과음</span>
                  </button>
                </div>
              </div>

              <div class="ss-panel-section">
                <span class="ss-panel-label">씬 · 화면</span>
                <div class="ss-panel-chips">
                  <button type="button" class="ss-hud-btn ss-ctrl-papertrails ${liveState.autoWalk ? "is-on" : ""}" id="btn-ss-autowalk" title="자동 산책 ON/OFF">
                    ${Icons.svg("compass", "svg-ic-sm")} <span>자동 산책</span>
                  </button>
                  <button type="button" class="ss-hud-btn ss-ctrl-papertrails" id="btn-ss-view" title="카메라 시점 전환 (V)">
                    ${Icons.svg("eye", "svg-ic-sm")} <span>시점 전환</span>
                  </button>
                  <button type="button" class="ss-hud-btn ss-ctrl-boiler ${liveState.autoOrbit ? "is-on" : ""}" id="btn-ss-autoorbit" title="부드러운 자동 카메라 ON/OFF">
                    ${Icons.svg("eye", "svg-ic-sm")} <span>자동 카메라</span>
                  </button>
                  <button type="button" class="ss-hud-btn ${prefs.showClock !== false ? "is-on" : ""}" id="btn-ss-clock" title="시계 오버레이 표시/숨김">
                    ${Icons.svg("clock", "svg-ic-sm")} <span>시계 표시</span>
                  </button>
                  <button type="button" class="ss-hud-btn ${liveState.livingSync ? "is-on" : ""}" id="btn-ss-living" title="현재 시간·실제 날씨에 맞춰 낮/밤·바이옴·BGM 자동 연동">
                    ${Icons.svg("cloud", "svg-ic-sm")} <span>시간·날씨 연동</span>
                  </button>
                </div>
              </div>

              <div class="ss-panel-grid-2">
                <label class="ss-panel-field">
                  <span class="ss-panel-label">화질</span>
                  <select id="sel-ss-quality" class="ss-panel-select" title="렌더링 품질">
                    <option value="low" ${prefs.quality === "low" || !prefs.quality ? "selected" : ""}>저전력 (권장)</option>
                    <option value="med" ${prefs.quality === "med" ? "selected" : ""}>균형</option>
                    <option value="high" ${prefs.quality === "high" ? "selected" : ""}>고품질</option>
                  </select>
                </label>
                <label class="ss-panel-field">
                  <span class="ss-panel-label">자리비움 자동실행</span>
                  <select id="sel-ss-idle" class="ss-panel-select" title="자리 비움 시 화면보호기 자동 실행">
                    <option value="0" ${Number(prefs.idleMinutes) === 0 ? "selected" : ""}>끔</option>
                    <option value="3" ${Number(prefs.idleMinutes) === 3 ? "selected" : ""}>3분</option>
                    <option value="5" ${Number(prefs.idleMinutes) === 5 ? "selected" : ""}>5분</option>
                    <option value="10" ${Number(prefs.idleMinutes) === 10 ? "selected" : ""}>10분</option>
                    <option value="15" ${Number(prefs.idleMinutes) === 15 ? "selected" : ""}>15분</option>
                    <option value="30" ${Number(prefs.idleMinutes) === 30 ? "selected" : ""}>30분</option>
                  </select>
                </label>
              </div>
            </div>

            <!-- Slim Single-Row Core Glass HUD (6 actions max on both PC & Mobile) -->
            <div class="ss-hud" id="ss-hud">
              <button type="button" class="ss-hud-btn" id="btn-ss-hud-scene" title="화면보호기 테마 전환">
                ${Icons.svg(currentSceneId === "boilerRoom" ? "compass" : "flame", "svg-ic-sm")}
                <span id="ss-hud-scene-label">${currentSceneId === "boilerRoom" ? "종이 마을" : "보일러실"}</span>
              </button>
              <span class="ss-hud-sep"></span>

              <!-- Papertrails Core -->
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails ${liveState.night ? "is-on" : ""}" id="btn-ss-night" title="낮 / 밤 전환 (N)">
                ${Icons.svg(liveState.night ? "sun" : "moon", "svg-ic-sm")} <span>${liveState.night ? "낮" : "밤"}</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-papertrails" id="btn-ss-seed" title="다른 바이옴(사막 · 설원 · 벚꽃 · 소나무숲 · 초원)으로 즉시 이동">
                ${Icons.svg("refresh", "svg-ic-sm")} <span>새 세계</span>
              </button>

              <!-- Boiler Room Core -->
              <button type="button" class="ss-hud-btn ss-ctrl-boiler ${liveState.blaze ? "is-on" : ""}" id="btn-ss-blaze" title="화덕 불꽃 화력 부스트">
                ${Icons.svg("flame", "svg-ic-sm")} <span>불꽃</span>
              </button>
              <button type="button" class="ss-hud-btn ss-ctrl-boiler" id="btn-ss-resetcam" title="기본 시점으로 되돌리기">
                ${Icons.svg("refresh", "svg-ic-sm")} <span>리셋</span>
              </button>

              <!-- Common Core -->
              <button type="button" class="ss-hud-btn ${liveState.musicOn ? "is-on" : ""}" id="btn-ss-music" title="배경음악 ON/OFF (M)">
                ${Icons.svg(liveState.musicOn ? "volume2" : "volumeX", "svg-ic-sm")} <span>음악</span>
              </button>
              <button type="button" class="ss-hud-btn" id="btn-ss-settings" title="BGM · 효과음 · 화질 · 자동실행 설정" aria-expanded="false">
                ${Icons.svg("sliders", "svg-ic-sm")} <span>설정</span>
              </button>
              <button type="button" class="ss-hud-btn is-accent" id="btn-ss-fullscreen" title="전체화면 전환">
                ${Icons.svg("maximize", "svg-ic-sm")} <span>전체화면</span>
              </button>
            </div>
          `
          }
        </div>
      `;
      wireToolHeader(root);

      const stage = root.querySelector("#ss-stage");
      const iframe = root.querySelector("#ss-iframe");
      const loadingEl = root.querySelector("#ss-loading");
      const loadingTextEl = root.querySelector("#ss-loading-text");
      const hudEl = root.querySelector("#ss-hud");
      const hudPanelEl = root.querySelector("#ss-hud-panel");
      const btnSettings = root.querySelector("#btn-ss-settings");
      const btnPanelClose = root.querySelector("#btn-ss-panel-close");
      const escHintEl = root.querySelector("#ss-esc-hint");
      const clockOverlay = root.querySelector("#ss-clock-overlay");
      const clockTimeEl = root.querySelector("#ss-clock-time");
      const clockDateEl = root.querySelector("#ss-clock-date");
      const clockWeatherEl = root.querySelector("#ss-clock-weather");
      const livingPillEl = root.querySelector("#ss-living-pill");
      const livingTextEl = root.querySelector("#ss-living-text");
      const btnHudScene = root.querySelector("#btn-ss-hud-scene");
      const btnAutoWalk = root.querySelector("#btn-ss-autowalk");
      const btnNight = root.querySelector("#btn-ss-night");
      const btnView = root.querySelector("#btn-ss-view");
      const btnMusic = root.querySelector("#btn-ss-music");
      const btnSeed = root.querySelector("#btn-ss-seed");
      const btnSfx = root.querySelector("#btn-ss-sfx");
      const btnAutoOrbit = root.querySelector("#btn-ss-autoorbit");
      const btnBlaze = root.querySelector("#btn-ss-blaze");
      const btnResetCam = root.querySelector("#btn-ss-resetcam");
      const btnClock = root.querySelector("#btn-ss-clock");
      const btnLiving = root.querySelector("#btn-ss-living");
      const btnFs = root.querySelector("#btn-ss-fullscreen");
      const btnFsTop = root.querySelector("#btn-ss-fullscreen-top");
      const selQuality = root.querySelector("#sel-ss-quality");
      const selIdle = root.querySelector("#sel-ss-idle");
      const selBgm = root.querySelector("#sel-ss-bgm");
      const btnBgmNext = root.querySelector("#btn-ss-bgm-next");

      function pickNextTrackId() {
        const curId = resolveBgmTrack(liveState.bgmTrack);
        const curIdx = BGM_TRACKS.findIndex((t) => t.id === curId);
        if (liveState.bgmMode === "shuffle" && BGM_TRACKS.length > 1) {
          const pool = BGM_TRACKS.filter((t) => t.id !== curId);
          return pool[Math.floor(Math.random() * pool.length)].id;
        }
        return BGM_TRACKS[(curIdx + 1) % BGM_TRACKS.length].id;
      }

      function advanceBgmTrack(showNotice = false) {
        const nextId = pickNextTrackId();
        liveState.bgmTrack = nextId;
        liveState.musicOn = true;
        prefs = App.setScreensaverPrefs({ bgmTrack: nextId, mute: false });
        syncHudButtons();
        syncAudioEngine();
        if (showNotice) {
          const meta = findBgmTrackMeta(nextId);
          UI.showToast(`다음 BGM: ${meta.label}`, "info", 1600);
        }
      }

      function clearAutoBgmTimer() {
        if (autoBgmTimer) {
          clearTimeout(autoBgmTimer);
          autoBgmTimer = null;
        }
      }

      function syncAudioEngine() {
        const activeNow = isStageActive && !document.hidden;
        if (currentSceneId === "papertrails") {
          sendCmd("setSfx", activeNow && Boolean(liveState.sfxOn));
        }

        const shouldPlay = activeNow && liveState.musicOn;
        if (!shouldPlay) {
          clearAutoBgmTimer();
          bgmEngine.stop();
          if (currentSceneId === "papertrails") {
            sendCmd("setMusic", false);
          }
          return;
        }

        const effective = resolveBgmTrack(liveState.bgmTrack);
        const meta = findBgmTrackMeta(effective);
        const isRepeatOne = liveState.bgmMode === "repeatOne";
        const usePaperNative =
          currentSceneId === "papertrails" && effective === "paperPiano";

        clearAutoBgmTimer();

        if (usePaperNative) {
          bgmEngine.stop();
          sendCmd("setMusic", true);
          if (!isRepeatOne) {
            autoBgmTimer = setTimeout(() => {
              if (isStageActive && !document.hidden && liveState.musicOn) {
                advanceBgmTrack(false);
              }
            }, BGM_SYNTH_ADVANCE_MS);
          }
        } else {
          if (currentSceneId === "papertrails") {
            sendCmd("setMusic", false);
          }
          bgmEngine.play(effective, {
            loopSingle: isRepeatOne,
            onEnd: () => {
              if (
                isStageActive &&
                !document.hidden &&
                liveState.musicOn &&
                liveState.bgmMode !== "repeatOne"
              ) {
                advanceBgmTrack(false);
              }
            },
          });
          if (!meta.file && !isRepeatOne) {
            autoBgmTimer = setTimeout(() => {
              if (isStageActive && !document.hidden && liveState.musicOn) {
                advanceBgmTrack(false);
              }
            }, BGM_SYNTH_ADVANCE_MS);
          }
        }
      }

      function sendCmd(cmd, value) {
        if (!iframe || !iframe.contentWindow) return;
        const msgType =
          currentSceneId === "papertrails"
            ? "papertrails:cmd"
            : "screensaver:cmd";
        try {
          iframe.contentWindow.postMessage({ type: msgType, cmd, value }, "*");
        } catch (_err) {
          // ignore
        }
      }

      function syncHudButtons() {
        const isPaper = currentSceneId === "papertrails";
        root.querySelectorAll("[data-ss-scene]").forEach((btn) => {
          btn.classList.toggle(
            "is-active",
            btn.dataset.ssScene === currentSceneId,
          );
        });
        root.querySelectorAll(".ss-ctrl-papertrails").forEach((el) => {
          el.classList.toggle("hidden", !isPaper);
        });
        root.querySelectorAll(".ss-ctrl-boiler").forEach((el) => {
          el.classList.toggle("hidden", isPaper);
        });
        if (btnHudScene) {
          const other = isPaper
            ? SCREENSAVER_SCENES.boilerRoom
            : SCREENSAVER_SCENES.papertrails;
          btnHudScene.innerHTML = `${Icons.svg(other.icon, "svg-ic-sm")} <span>${other.label}</span>`;
          btnHudScene.title = `${other.label} 화면보호기로 전환`;
        }
        if (btnAutoWalk) {
          btnAutoWalk.classList.toggle("is-on", Boolean(liveState.autoWalk));
        }
        if (btnNight) {
          btnNight.classList.toggle("is-on", Boolean(liveState.night));
          btnNight.innerHTML = `${Icons.svg(liveState.night ? "sun" : "moon", "svg-ic-sm")} <span>${liveState.night ? "낮" : "밤"}</span>`;
        }
        if (btnMusic) {
          btnMusic.classList.toggle("is-on", Boolean(liveState.musicOn));
          btnMusic.innerHTML = `${Icons.svg(liveState.musicOn ? "volume2" : "volumeX", "svg-ic-sm")} <span>음악</span>`;
        }
        if (btnSfx) {
          btnSfx.classList.toggle("is-on", Boolean(liveState.sfxOn));
        }
        if (selBgm) {
          selBgm.value = resolveBgmTrack(liveState.bgmTrack);
        }
        root.querySelectorAll("[data-ss-bgm-mode]").forEach((btn) => {
          btn.classList.toggle(
            "is-active",
            btn.dataset.ssBgmMode === liveState.bgmMode,
          );
        });
        if (btnAutoOrbit) {
          btnAutoOrbit.classList.toggle("is-on", Boolean(liveState.autoOrbit));
        }
        if (btnBlaze) {
          btnBlaze.classList.toggle("is-on", Boolean(liveState.blaze));
        }
        if (btnClock) {
          btnClock.classList.toggle("is-on", prefs.showClock !== false);
        }
        if (btnLiving) {
          btnLiving.classList.toggle("is-on", Boolean(liveState.livingSync));
        }
        if (livingPillEl) {
          livingPillEl.classList.toggle("hidden", !liveState.livingSync);
        }
        if (clockOverlay) {
          clockOverlay.classList.toggle("hidden", prefs.showClock === false);
        }
        if (btnFs) {
          btnFs.innerHTML = isFullscreen
            ? `${Icons.svg("minimize", "svg-ic-sm")} <span>닫기 (ESC)</span>`
            : `${Icons.svg("maximize", "svg-ic-sm")} <span>전체화면</span>`;
        }
      }

      function updateLivingBadge(profile) {
        if (!livingTextEl) return;
        const p = profile || computeLivingProfile();
        const todoLeft = countRemainingTodos();
        const parts = ["리빙 연동", p.moodLabel];
        if (todoLeft > 0) parts.push(`남은 할 일 ${todoLeft}개`);
        livingTextEl.textContent = parts.join(" · ");
      }

      function applyLivingSync(force = false) {
        if (!liveState.livingSync || !isStageActive) return;
        const profile = computeLivingProfile();
        updateLivingBadge(profile);
        const key = `${currentSceneId}:${profile.night ? 1 : 0}:${profile.biome}:${profile.bgm}:${profile.boilerBlaze ? 1 : 0}`;
        if (!force && key === lastLivingKey) return;
        lastLivingKey = key;

        if (currentSceneId === "papertrails") {
          liveState.night = profile.night;
          sendCmd("setNight", profile.night);
          silentJumpPending = true;
          sendCmd("jumpWorld", profile.biome);
        } else if (currentSceneId === "boilerRoom") {
          if (liveState.blaze !== profile.boilerBlaze) {
            liveState.blaze = profile.boilerBlaze;
            sendCmd("toggleBlaze");
          }
        }

        if (liveState.bgmTrack !== profile.bgm) {
          liveState.bgmTrack = profile.bgm;
          prefs = App.setScreensaverPrefs({
            bgmTrack: profile.bgm,
            night: profile.night,
          });
          syncAudioEngine();
        }
        syncHudButtons();
      }

      function stopLivingWatcher() {
        if (livingTimer) {
          clearInterval(livingTimer);
          livingTimer = null;
        }
      }

      function startLivingWatcher() {
        stopLivingWatcher();
        if (!liveState.livingSync || !isStageActive) return;
        livingTimer = setInterval(() => {
          applyLivingSync(false);
        }, 60000);
      }

      function updateClock() {
        if (!clockTimeEl) return;
        const { timeStr, dateStr, weatherStr } = formatScreensaverClock();
        clockTimeEl.textContent = timeStr;
        if (clockDateEl) clockDateEl.textContent = dateStr;
        if (clockWeatherEl) {
          clockWeatherEl.textContent = weatherStr ? `· ${weatherStr}` : "";
        }
        if (liveState.livingSync) {
          updateLivingBadge();
        }
      }

      function setSettingsOpen(open) {
        settingsOpen = Boolean(open);
        if (hudPanelEl) hudPanelEl.classList.toggle("hidden", !settingsOpen);
        if (btnSettings) {
          btnSettings.classList.toggle("is-on", settingsOpen);
          btnSettings.setAttribute("aria-expanded", String(settingsOpen));
        }
        if (settingsOpen) {
          if (hudEl) hudEl.classList.remove("is-hidden");
          if (hudHideTimer) clearTimeout(hudHideTimer);
        } else {
          wakeHud();
        }
      }

      function wakeHud() {
        if (!hudEl) return;
        hudEl.classList.remove("is-hidden");
        if (hudHideTimer) clearTimeout(hudHideTimer);
        if (settingsOpen) return;
        hudHideTimer = setTimeout(() => {
          if (!hudHovering && !settingsOpen && hudEl) {
            hudEl.classList.add("is-hidden");
          }
        }, HUD_HIDE_DELAY_MS);
      }

      function loadCurrentScene(seedOverride = currentSeed) {
        if (!iframe || env.isFile) return;
        prefs = App.getScreensaverPrefs();
        const scene = resolveScene(prefs.scene);
        currentSceneId = scene.id;
        liveState = {
          autoWalk: prefs.autoWalk !== false,
          night: Boolean(prefs.night),
          musicOn: prefs.mute === false,
          bgmTrack: resolveBgmTrack(prefs.bgmTrack),
          bgmMode: resolveBgmMode(prefs.bgmMode, prefs.bgmTrack),
          sfxOn: Boolean(prefs.paperSfx),
          livingSync: Boolean(prefs.livingSync),
          autoOrbit: prefs.autoOrbit !== false,
          blaze: Boolean(prefs.boilerBlaze),
        };
        lastLivingKey = "";
        if (loadingTextEl) loadingTextEl.textContent = scene.loadingText;
        if (loadingEl) loadingEl.classList.remove("hidden");
        iframe.title = `${scene.fullTitle} 화면보호기`;
        iframe.src = scene.buildUrl(prefs, seedOverride);
        syncHudButtons();
        syncAudioEngine();
        wakeHud();
      }

      function switchScene(sceneId) {
        const next = resolveScene(sceneId);
        if (
          next.id === currentSceneId &&
          iframe?.src &&
          !iframe.src.endsWith("about:blank")
        ) {
          return;
        }
        prefs = App.setScreensaverPrefs({ scene: next.id });
        currentSceneId = next.id;
        loadCurrentScene(currentSeed);
      }

      function pauseScene() {
        isStageActive = false;
        setSettingsOpen(false);
        stopLivingWatcher();
        if (jumpAckTimer) {
          clearTimeout(jumpAckTimer);
          jumpAckTimer = null;
        }
        if (clockTimer) {
          clearInterval(clockTimer);
          clockTimer = null;
        }
        if (hudHideTimer) {
          clearTimeout(hudHideTimer);
          hudHideTimer = null;
        }
        syncAudioEngine();
        if (isFullscreen) exitFullscreen(false);
        sendCmd("pause");
      }

      function unloadScene() {
        pauseScene();
        if (iframe && iframe.getAttribute("src")) {
          iframe.src = "about:blank";
        }
      }

      function enterFullscreen() {
        if (!stage) return;
        isFullscreen = true;
        stage.classList.add("is-fullscreen");
        document.body.classList.add("ss-fullscreen-open");
        if (stage.requestFullscreen) {
          stage.requestFullscreen().catch(() => {});
        }
        if (escHintEl) {
          escHintEl.classList.add("is-show");
          setTimeout(() => escHintEl.classList.remove("is-show"), 2600);
        }
        syncHudButtons();
        wakeHud();
      }

      function exitFullscreen(returnToOrigin = true) {
        isFullscreen = false;
        stage?.classList.remove("is-fullscreen");
        document.body.classList.remove("ss-fullscreen-open");
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
        syncHudButtons();
        idleLastActivity = Date.now();
        const targetView = returnView;
        returnView = null;
        if (returnToOrigin && targetView && targetView !== "screensaver") {
          if (targetView === "home") {
            UI.goHome();
          } else {
            UI.openTool(targetView);
          }
        }
      }

      iframe?.addEventListener("load", () => {
        if (iframe.src && !iframe.src.endsWith("about:blank")) {
          if (loadingEl) loadingEl.classList.add("hidden");
          sendCmd("getState");
          syncAudioEngine();
          if (liveState.livingSync) {
            setTimeout(() => applyLivingSync(true), 450);
          }
        }
      });

      root.querySelectorAll("[data-ss-scene]").forEach((btn) => {
        btn.addEventListener("click", () => switchScene(btn.dataset.ssScene));
      });
      btnHudScene?.addEventListener("click", () => {
        switchScene(
          currentSceneId === "papertrails" ? "boilerRoom" : "papertrails",
        );
      });

      hudEl?.addEventListener("pointerenter", () => {
        hudHovering = true;
        hudEl.classList.remove("is-hidden");
        if (hudHideTimer) clearTimeout(hudHideTimer);
      });
      hudEl?.addEventListener("pointerleave", () => {
        hudHovering = false;
        wakeHud();
      });
      hudPanelEl?.addEventListener("pointerenter", () => {
        hudHovering = true;
        if (hudHideTimer) clearTimeout(hudHideTimer);
      });
      hudPanelEl?.addEventListener("pointerleave", () => {
        hudHovering = false;
        wakeHud();
      });
      btnSettings?.addEventListener("click", (e) => {
        e.stopPropagation();
        setSettingsOpen(!settingsOpen);
      });
      btnPanelClose?.addEventListener("click", () => setSettingsOpen(false));
      document.addEventListener("pointerdown", (e) => {
        if (
          settingsOpen &&
          hudPanelEl &&
          hudEl &&
          !hudPanelEl.contains(e.target) &&
          !hudEl.contains(e.target)
        ) {
          setSettingsOpen(false);
        }
      });
      stage?.addEventListener("pointermove", wakeHud, { passive: true });

      btnAutoWalk?.addEventListener("click", () => {
        liveState.autoWalk = !liveState.autoWalk;
        prefs = App.setScreensaverPrefs({ autoWalk: liveState.autoWalk });
        sendCmd("setAutoWalk", liveState.autoWalk);
        syncHudButtons();
      });

      btnNight?.addEventListener("click", () => {
        liveState.night = !liveState.night;
        prefs = App.setScreensaverPrefs({ night: liveState.night });
        sendCmd("toggleNight");
        syncHudButtons();
      });

      btnView?.addEventListener("click", () => {
        sendCmd("nextView");
      });

      function toggleMusic() {
        liveState.musicOn = !liveState.musicOn;
        prefs = App.setScreensaverPrefs({ mute: !liveState.musicOn });
        syncHudButtons();
        syncAudioEngine();
      }

      btnMusic?.addEventListener("click", toggleMusic);

      selBgm?.addEventListener("change", () => {
        const nextTrack = resolveBgmTrack(selBgm.value);
        liveState.bgmTrack = nextTrack;
        liveState.musicOn = true;
        prefs = App.setScreensaverPrefs({
          bgmTrack: nextTrack,
          mute: false,
        });
        syncHudButtons();
        syncAudioEngine();
        const found = findBgmTrackMeta(nextTrack);
        if (found) {
          UI.showToast(`배경음악: ${found.label}`, "info", 1600);
        }
      });

      btnBgmNext?.addEventListener("click", () => {
        advanceBgmTrack(true);
      });

      root.querySelectorAll("[data-ss-bgm-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextMode = resolveBgmMode(btn.dataset.ssBgmMode);
          liveState.bgmMode = nextMode;
          prefs = App.setScreensaverPrefs({ bgmMode: nextMode });
          syncHudButtons();
          syncAudioEngine();
          const m = BGM_MODES.find((x) => x.id === nextMode);
          if (m) UI.showToast(`재생 방식: ${m.label}`, "info", 1500);
        });
      });

      document.addEventListener("visibilitychange", () => {
        syncAudioEngine();
      });

      btnSeed?.addEventListener("click", () => {
        if (jumpAckTimer) {
          clearTimeout(jumpAckTimer);
          jumpAckTimer = null;
        }
        sendCmd("jumpWorld");
        jumpAckTimer = setTimeout(() => {
          jumpAckTimer = null;
          currentSeed = Math.floor(1000 + Math.random() * 899999);
          loadCurrentScene(currentSeed);
          UI.showToast(
            `새로운 종이 세계 (#${currentSeed})를 펼칩니다.`,
            "info",
            2000,
          );
        }, 650);
      });

      btnSfx?.addEventListener("click", () => {
        liveState.sfxOn = !liveState.sfxOn;
        prefs = App.setScreensaverPrefs({ paperSfx: liveState.sfxOn });
        syncHudButtons();
        syncAudioEngine();
        UI.showToast(
          liveState.sfxOn
            ? "발자국 · 종이 접힘 효과음을 켰습니다."
            : "효과음을 껐습니다.",
          "info",
          1600,
        );
      });

      btnAutoOrbit?.addEventListener("click", () => {
        liveState.autoOrbit = !liveState.autoOrbit;
        prefs = App.setScreensaverPrefs({ autoOrbit: liveState.autoOrbit });
        sendCmd("setAutoOrbit", liveState.autoOrbit);
        syncHudButtons();
      });

      btnBlaze?.addEventListener("click", () => {
        liveState.blaze = !liveState.blaze;
        prefs = App.setScreensaverPrefs({ boilerBlaze: liveState.blaze });
        sendCmd("toggleBlaze");
        syncHudButtons();
      });

      btnResetCam?.addEventListener("click", () => {
        sendCmd("resetCamera");
      });

      btnClock?.addEventListener("click", () => {
        prefs = App.setScreensaverPrefs({
          showClock: prefs.showClock === false,
        });
        syncHudButtons();
      });

      btnLiving?.addEventListener("click", () => {
        liveState.livingSync = !liveState.livingSync;
        lastLivingKey = "";
        prefs = App.setScreensaverPrefs({ livingSync: liveState.livingSync });
        syncHudButtons();
        if (liveState.livingSync) {
          const profile = computeLivingProfile();
          applyLivingSync(true);
          startLivingWatcher();
          UI.showToast(
            `현실 시간·날씨 연동 ON (${profile.moodLabel})`,
            "info",
            2200,
          );
        } else {
          stopLivingWatcher();
          UI.showToast("현실 시간·날씨 연동을 껐습니다.", "info", 1800);
        }
      });

      window.addEventListener("goodetc:weather-updated", () => {
        updateClock();
        if (liveState.livingSync && isStageActive) {
          applyLivingSync(false);
        }
      });

      selQuality?.addEventListener("change", () => {
        prefs = App.setScreensaverPrefs({ quality: selQuality.value });
        loadCurrentScene(currentSeed);
      });

      selIdle?.addEventListener("change", () => {
        const mins = Number(selIdle.value) || 0;
        prefs = App.setScreensaverPrefs({ idleMinutes: mins });
        idleLastActivity = Date.now();
        UI.showToast(
          mins
            ? `${mins}분 동안 자리 비움 시 화면보호기가 자동 실행됩니다.`
            : "자리 비움 자동 실행을 껐습니다.",
          "info",
        );
      });

      const toggleFs = () => {
        if (isFullscreen) exitFullscreen(true);
        else enterFullscreen();
      };
      btnFs?.addEventListener("click", toggleFs);
      btnFsTop?.addEventListener("click", enterFullscreen);

      document.addEventListener("fullscreenchange", () => {
        if (!document.fullscreenElement && isFullscreen) {
          exitFullscreen(true);
        }
      });

      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          if (isFullscreen) {
            e.preventDefault();
            setSettingsOpen(false);
            exitFullscreen(true);
          } else if (settingsOpen) {
            e.preventDefault();
            setSettingsOpen(false);
          }
        }
      });

      window.addEventListener("message", (ev) => {
        if (!iframe || ev.source !== iframe.contentWindow) return;
        const msg = ev.data;
        if (!msg || typeof msg !== "object") return;
        if (
          msg.type === "papertrails:activity" ||
          msg.type === "screensaver:activity"
        ) {
          idleLastActivity = Date.now();
          wakeHud();
        } else if (
          msg.type === "papertrails:escape" ||
          msg.type === "screensaver:escape"
        ) {
          if (isFullscreen) exitFullscreen(true);
        } else if (msg.type === "papertrails:state") {
          liveState.autoWalk = Boolean(msg.autoWalk);
          liveState.night = Boolean(msg.night);
          syncHudButtons();
        } else if (msg.type === "papertrails:toggleMusic") {
          toggleMusic();
        } else if (msg.type === "papertrails:jumped") {
          if (jumpAckTimer) {
            clearTimeout(jumpAckTimer);
            jumpAckTimer = null;
          }
          if (silentJumpPending) {
            silentJumpPending = false;
            return;
          }
          const biomeNames = {
            heartland: "초원 마을",
            desert: "사막 오아시스",
            snow: "설원 눈마을",
            blossom: "벚꽃 정원",
            pinewood: "소나무 숲",
          };
          const label = biomeNames[msg.biome] || "새로운 지역";
          UI.showToast(`${label}로 이동했습니다.`, "info", 2000);
        } else if (msg.type === "screensaver:state") {
          if (typeof msg.autoOrbit === "boolean")
            liveState.autoOrbit = msg.autoOrbit;
          if (typeof msg.blaze === "boolean") liveState.blaze = msg.blaze;
          syncHudButtons();
        }
      });

      root._ssActivate = (opts = {}) => {
        activeSection = root;
        isStageActive = true;
        updateClock();
        if (!clockTimer) clockTimer = setInterval(updateClock, 1000);
        if (opts && opts.scene && SCREENSAVER_SCENES[opts.scene]) {
          prefs = App.setScreensaverPrefs({ scene: opts.scene });
          currentSceneId = opts.scene;
          loadCurrentScene(currentSeed);
        } else if (
          !iframe ||
          !iframe.src ||
          iframe.src.endsWith("about:blank")
        ) {
          loadCurrentScene(currentSeed);
        } else {
          sendCmd("resume");
          syncAudioEngine();
          wakeHud();
        }
        if (opts && opts.fullscreen) {
          enterFullscreen();
        }
        if (liveState.livingSync) {
          updateLivingBadge();
          startLivingWatcher();
          applyLivingSync(false);
        }
      };
      root._ssDeactivate = (opts = {}) => {
        if (opts && opts.closed) {
          unloadScene();
        } else {
          pauseScene();
        }
      };

      window.addEventListener("goodetc:screensaver-prefs-changed", () => {
        prefs = App.getScreensaverPrefs();
        liveState.bgmTrack = resolveBgmTrack(prefs.bgmTrack);
        liveState.bgmMode = resolveBgmMode(prefs.bgmMode, prefs.bgmTrack);
        liveState.musicOn = prefs.mute === false;
        liveState.sfxOn = Boolean(prefs.paperSfx);
        liveState.livingSync = Boolean(prefs.livingSync);
        if (selIdle) selIdle.value = String(Number(prefs.idleMinutes || 0));
        if (selQuality) selQuality.value = prefs.quality || "low";
        if (selBgm) selBgm.value = liveState.bgmTrack;
        syncHudButtons();
      });

      syncHudButtons();
    },
    onActivate(section, opts) {
      section._ssActivate?.(opts);
    },
    onDeactivate(section, opts) {
      section._ssDeactivate?.(opts);
    },
  });

  // Start global idle watcher & topbar quick switcher once shell is ready
  function bootScreensaverShell() {
    initIdleWatcher();
    initTopbarQuickScreensaver();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootScreensaverShell);
  } else {
    bootScreensaverShell();
  }

  window.GoodEtcScreensaver = {
    SCREENSAVER_SCENES,
    BGM_TRACKS,
    bgmEngine,
    computeLivingProfile,
    buildPapertrailsUrl,
    buildSceneUrl,
    launchQuick,
    closeTopbarPopover,
    syncTopbarUi: () => syncTopbarUi?.(),
  };
})();
