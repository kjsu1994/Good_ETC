(() => {
  const storage = window.goodEtcStorage || localStorage;
  const MUTE_KEY = "good_etc_sfx_muted_v1";

  // =========================================================================
  // 1. Procedural Web Audio Synthesizer (Zero External Assets)
  // =========================================================================
  let audioCtx = null;
  let noiseBuffer = null;
  let muted = storage.getItem(MUTE_KEY) === "1";
  const muteListeners = new Set();

  function getAudioContext() {
    if (muted) return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      try {
        audioCtx = new Ctx();
      } catch {
        return null;
      }
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function getNoiseBuffer(ctx) {
    if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) {
      return noiseBuffer;
    }
    const length = Math.floor(ctx.sampleRate * 0.45);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buffer;
    return buffer;
  }

  function playTone(
    ctx,
    {
      type = "sine",
      freqStart = 440,
      freqEnd = 440,
      duration = 0.12,
      gain = 0.12,
      delay = 0,
      attack = 0.005,
    },
  ) {
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(30, freqStart), now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(30, freqEnd),
        now + duration,
      );
    }
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playNoise(
    ctx,
    {
      duration = 0.16,
      gain = 0.14,
      delay = 0,
      filterType = "lowpass",
      freqStart = 1200,
      freqEnd = 240,
    },
  ) {
    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(40, freqEnd),
        now + duration,
      );
    }
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  const lastPlayedAt = {};

  function playSound(name, vol = 1) {
    if (muted) return;
    const nowMs = performance.now();
    const minGap = name === "coin" || name === "hit" ? 32 : 24;
    if (lastPlayedAt[name] && nowMs - lastPlayedAt[name] < minGap) return;
    lastPlayedAt[name] = nowMs;

    const ctx = getAudioContext();
    if (!ctx) return;
    const v = Math.min(1.4, Math.max(0.1, Number(vol) || 1));

    switch (name) {
      case "shoot":
        playTone(ctx, {
          type: "triangle",
          freqStart: 640,
          freqEnd: 220,
          duration: 0.085,
          gain: 0.1 * v,
        });
        break;
      case "shotgun":
        playNoise(ctx, {
          duration: 0.14,
          gain: 0.18 * v,
          freqStart: 1600,
          freqEnd: 260,
        });
        playTone(ctx, {
          type: "sawtooth",
          freqStart: 220,
          freqEnd: 62,
          duration: 0.12,
          gain: 0.12 * v,
        });
        break;
      case "rail":
        playTone(ctx, {
          type: "sawtooth",
          freqStart: 1180,
          freqEnd: 310,
          duration: 0.17,
          gain: 0.11 * v,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 1760,
          freqEnd: 520,
          duration: 0.12,
          gain: 0.08 * v,
        });
        break;
      case "rocket":
        playNoise(ctx, {
          duration: 0.24,
          gain: 0.12 * v,
          filterType: "bandpass",
          freqStart: 700,
          freqEnd: 180,
        });
        playTone(ctx, {
          type: "triangle",
          freqStart: 260,
          freqEnd: 95,
          duration: 0.2,
          gain: 0.1 * v,
        });
        break;
      case "hit":
        playTone(ctx, {
          type: "square",
          freqStart: 280,
          freqEnd: 110,
          duration: 0.06,
          gain: 0.08 * v,
        });
        break;
      case "crit":
        playTone(ctx, {
          type: "triangle",
          freqStart: 920,
          freqEnd: 1480,
          duration: 0.11,
          gain: 0.12 * v,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 190,
          freqEnd: 70,
          duration: 0.13,
          gain: 0.14 * v,
        });
        break;
      case "explode":
        playNoise(ctx, {
          duration: 0.34,
          gain: 0.22 * v,
          freqStart: 950,
          freqEnd: 90,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 150,
          freqEnd: 38,
          duration: 0.32,
          gain: 0.2 * v,
        });
        break;
      case "dash":
        playNoise(ctx, {
          duration: 0.12,
          gain: 0.1 * v,
          filterType: "bandpass",
          freqStart: 1800,
          freqEnd: 460,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 320,
          freqEnd: 620,
          duration: 0.09,
          gain: 0.07 * v,
        });
        break;
      case "boost":
        playTone(ctx, {
          type: "sawtooth",
          freqStart: 280,
          freqEnd: 880,
          duration: 0.2,
          gain: 0.08 * v,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 560,
          freqEnd: 1120,
          duration: 0.18,
          gain: 0.08 * v,
          delay: 0.03,
        });
        break;
      case "pickup":
        playTone(ctx, {
          type: "sine",
          freqStart: 520,
          freqEnd: 780,
          duration: 0.09,
          gain: 0.1 * v,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 780,
          freqEnd: 1040,
          duration: 0.12,
          gain: 0.1 * v,
          delay: 0.06,
        });
        break;
      case "coin":
        playTone(ctx, {
          type: "sine",
          freqStart: 988,
          freqEnd: 988,
          duration: 0.06,
          gain: 0.09 * v,
        });
        playTone(ctx, {
          type: "sine",
          freqStart: 1319,
          freqEnd: 1319,
          duration: 0.14,
          gain: 0.1 * v,
          delay: 0.055,
        });
        break;
      case "jackpot":
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
          playTone(ctx, {
            type: "triangle",
            freqStart: freq,
            freqEnd: freq,
            duration: 0.16,
            gain: 0.11 * v,
            delay: idx * 0.055,
          });
        });
        break;
      case "towerFire":
        playTone(ctx, {
          type: "triangle",
          freqStart: 540,
          freqEnd: 240,
          duration: 0.055,
          gain: 0.055 * v,
        });
        break;
      case "upgrade":
        [440, 554.37, 659.25].forEach((freq, idx) => {
          playTone(ctx, {
            type: "triangle",
            freqStart: freq,
            freqEnd: freq,
            duration: 0.12,
            gain: 0.09 * v,
            delay: idx * 0.05,
          });
        });
        break;
      case "boss":
        playTone(ctx, {
          type: "sawtooth",
          freqStart: 130,
          freqEnd: 92,
          duration: 0.42,
          gain: 0.14 * v,
        });
        playTone(ctx, {
          type: "sawtooth",
          freqStart: 123,
          freqEnd: 86,
          duration: 0.42,
          gain: 0.1 * v,
          delay: 0.2,
        });
        break;
      case "countdown":
        playTone(ctx, {
          type: "sine",
          freqStart: 587.33,
          freqEnd: 587.33,
          duration: 0.11,
          gain: 0.11 * v,
        });
        break;
      case "go":
        playTone(ctx, {
          type: "triangle",
          freqStart: 880,
          freqEnd: 1174.66,
          duration: 0.24,
          gain: 0.14 * v,
        });
        break;
      case "victory":
        [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
          playTone(ctx, {
            type: "triangle",
            freqStart: freq,
            freqEnd: freq,
            duration: idx === 3 ? 0.38 : 0.14,
            gain: 0.12 * v,
            delay: idx * 0.09,
          });
        });
        break;
      case "defeat":
        [392, 349.23, 311.13, 261.63].forEach((freq, idx) => {
          playTone(ctx, {
            type: "sine",
            freqStart: freq,
            freqEnd: freq * 0.96,
            duration: 0.2,
            gain: 0.1 * v,
            delay: idx * 0.11,
          });
        });
        break;
      case "levelup":
        [440, 554.37, 659.25, 880, 1108.73].forEach((freq, idx) => {
          playTone(ctx, {
            type: "triangle",
            freqStart: freq,
            freqEnd: freq,
            duration: idx === 4 ? 0.34 : 0.11,
            gain: 0.11 * v,
            delay: idx * 0.065,
          });
        });
        break;
      case "click":
      default:
        playTone(ctx, {
          type: "sine",
          freqStart: 680,
          freqEnd: 480,
          duration: 0.04,
          gain: 0.055 * v,
        });
        break;
    }
  }

  function setMuted(next) {
    muted = Boolean(next);
    storage.setItem(MUTE_KEY, muted ? "1" : "0");
    muteListeners.forEach((cb) => {
      try {
        cb(muted);
      } catch {
        // Ignore listener errors.
      }
    });
  }

  function unlockAudio() {
    if (!muted) getAudioContext();
  }

  window.addEventListener("pointerdown", unlockAudio, {
    once: true,
    passive: true,
  });
  window.addEventListener("keydown", unlockAudio, {
    once: true,
    passive: true,
  });

  const audio = Object.freeze({
    isMuted: () => muted,
    setMuted,
    toggleMute: () => {
      setMuted(!muted);
      if (!muted) playSound("click", 0.9);
      return muted;
    },
    onMuteChange: (cb) => {
      muteListeners.add(cb);
      return () => muteListeners.delete(cb);
    },
    unlock: unlockAudio,
    play: playSound,
  });

  // =========================================================================
  // 2. Object-Pooled 2D VFX Engine (Particles, Rings, FloatText, Shake, Flash)
  // =========================================================================
  function createEngine({ maxParticles = 340 } = {}) {
    const particles = [];
    const rings = [];
    const texts = [];
    let shakePower = 0;
    let shakeTime = 0;
    let shakeDuration = 0.001;
    let hitstopLeft = 0;
    let flashColor = "#ff5f6d";
    let flashAlpha = 0;

    function pushParticle(p) {
      if (particles.length >= maxParticles) {
        particles.shift();
      }
      particles.push(p);
    }

    function burst(
      x,
      y,
      {
        count = 16,
        color = "#53e2a8",
        colors = null,
        speedMin = 60,
        speedMax = 260,
        sizeMin = 2.5,
        sizeMax = 6.5,
        lifeMin = 0.22,
        lifeMax = 0.56,
        gravity = 0,
        drag = 0.94,
        shape = "circle",
        spread = Math.PI * 2,
        baseAngle = 0,
      } = {},
    ) {
      for (let i = 0; i < count; i += 1) {
        const angle = baseAngle + (Math.random() - 0.5) * spread;
        const speed = speedMin + Math.random() * (speedMax - speedMin);
        const life = lifeMin + Math.random() * (lifeMax - lifeMin);
        const pickColor =
          Array.isArray(colors) && colors.length
            ? colors[Math.floor(Math.random() * colors.length)]
            : color;
        pushParticle({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: sizeMin + Math.random() * (sizeMax - sizeMin),
          life,
          maxLife: life,
          gravity,
          drag,
          color: pickColor,
          shape,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 10,
        });
      }
    }

    function spark(
      x,
      y,
      color = "#ffd166",
      count = 10,
      baseAngle = 0,
      spread = Math.PI * 2,
    ) {
      burst(x, y, {
        count,
        color,
        speedMin: 120,
        speedMax: 340,
        sizeMin: 2,
        sizeMax: 4.5,
        lifeMin: 0.14,
        lifeMax: 0.34,
        drag: 0.9,
        shape: "spark",
        baseAngle,
        spread,
      });
    }

    function smoke(x, y, color = "rgba(220, 232, 248, 0.45)", count = 5) {
      burst(x, y, {
        count,
        color,
        speedMin: 14,
        speedMax: 58,
        sizeMin: 5,
        sizeMax: 13,
        lifeMin: 0.32,
        lifeMax: 0.72,
        gravity: -28,
        drag: 0.95,
        shape: "smoke",
      });
    }

    function ring(
      x,
      y,
      { start = 8, end = 64, color = "#53e2a8", life = 0.34, width = 3 } = {},
    ) {
      if (rings.length > 48) rings.shift();
      rings.push({ x, y, start, end, color, life, maxLife: life, width });
    }

    function muzzle(x, y, angle, color = "#ffd166") {
      spark(x, y, color, 6, angle, 0.75);
      ring(x, y, { start: 3, end: 22, color, life: 0.14, width: 2.2 });
    }

    function explode(
      x,
      y,
      { radius = 64, color = "#ff7a45", gravity = 0, sound = true } = {},
    ) {
      burst(x, y, {
        count: Math.min(34, Math.max(14, Math.round(radius * 0.45))),
        colors: [color, "#ffd166", "#fff4d6", "#ff5f6d"],
        speedMin: 70,
        speedMax: Math.max(210, radius * 4.4),
        sizeMin: 3,
        sizeMax: 8,
        lifeMin: 0.24,
        lifeMax: 0.62,
        gravity,
        drag: 0.92,
        shape: "spark",
      });
      burst(x, y, {
        count: 10,
        colors: [color, "#293548", "#f59e0b"],
        speedMin: 40,
        speedMax: Math.max(150, radius * 2.8),
        sizeMin: 3.5,
        sizeMax: 7,
        lifeMin: 0.3,
        lifeMax: 0.7,
        gravity: gravity || 120,
        drag: 0.95,
        shape: "square",
      });
      smoke(x, y, "rgba(214, 226, 240, 0.36)", 7);
      ring(x, y, {
        start: 10,
        end: Math.max(46, radius * 1.45),
        color,
        life: 0.36,
        width: 4,
      });
      shake(Math.min(18, Math.max(6, radius * 0.16)), 0.28);
      if (sound) audio.play("explode");
    }

    function pickup(x, y, color = "#53e2a8") {
      burst(x, y, {
        count: 12,
        colors: [color, "#ffffff", "#ffd166"],
        speedMin: 45,
        speedMax: 165,
        sizeMin: 2.5,
        sizeMax: 5.5,
        lifeMin: 0.24,
        lifeMax: 0.5,
        drag: 0.92,
        shape: "star",
      });
      ring(x, y, { start: 6, end: 42, color, life: 0.28, width: 2.5 });
    }

    function confetti(x, y, count = 42) {
      burst(x, y, {
        count,
        colors: [
          "#53e2a8",
          "#42d7ff",
          "#ffd166",
          "#ff6b8b",
          "#c084fc",
          "#ffffff",
        ],
        speedMin: 120,
        speedMax: 420,
        sizeMin: 5,
        sizeMax: 9,
        lifeMin: 0.9,
        lifeMax: 1.7,
        gravity: 280,
        drag: 0.97,
        shape: "square",
      });
    }

    function floatText(x, y, text, color = "#ffffff", scale = 1) {
      if (texts.length > 40) texts.shift();
      texts.push({
        x,
        y,
        vy: -54,
        text: String(text || ""),
        color,
        scale,
        life: 0.85,
        maxLife: 0.85,
      });
    }

    function shake(intensity = 8, duration = 0.22) {
      if (intensity >= shakePower || shakeTime <= 0) {
        shakePower = Math.min(22, intensity);
        shakeDuration = Math.max(0.06, duration);
        shakeTime = shakeDuration;
      }
    }

    function hitstop(seconds = 0.04) {
      hitstopLeft = Math.max(hitstopLeft, Math.min(0.09, seconds));
    }

    function flash(color = "#ff5f6d", alpha = 0.34) {
      flashColor = color;
      flashAlpha = Math.max(flashAlpha, Math.min(0.55, alpha));
    }

    function update(dt) {
      const clampedDt = Math.min(0.05, Math.max(0.001, dt));
      if (hitstopLeft > 0) {
        hitstopLeft = Math.max(0, hitstopLeft - clampedDt);
      }
      if (shakeTime > 0) {
        shakeTime = Math.max(0, shakeTime - clampedDt);
      }
      if (flashAlpha > 0) {
        flashAlpha = Math.max(0, flashAlpha - clampedDt * 1.45);
      }

      const dragStep = clampedDt * 60;
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.life -= clampedDt;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        const damp = Math.pow(p.drag, dragStep);
        p.vx *= damp;
        p.vy = p.vy * damp + p.gravity * clampedDt;
        p.x += p.vx * clampedDt;
        p.y += p.vy * clampedDt;
        p.rot += p.vrot * clampedDt;
      }

      for (let i = rings.length - 1; i >= 0; i -= 1) {
        rings[i].life -= clampedDt;
        if (rings[i].life <= 0) rings.splice(i, 1);
      }

      for (let i = texts.length - 1; i >= 0; i -= 1) {
        const item = texts[i];
        item.life -= clampedDt;
        if (item.life <= 0) {
          texts.splice(i, 1);
          continue;
        }
        item.y += item.vy * clampedDt;
        item.vy *= Math.pow(0.92, dragStep);
      }
    }

    function getCameraOffset() {
      if (shakeTime <= 0) return { x: 0, y: 0 };
      const ratio = shakeTime / shakeDuration;
      const mag = shakePower * ratio * ratio;
      return {
        x: (Math.random() * 2 - 1) * mag,
        y: (Math.random() * 2 - 1) * mag,
      };
    }

    function renderWorld(ctx) {
      ctx.save();
      for (let i = 0; i < rings.length; i += 1) {
        const r = rings[i];
        const t = 1 - r.life / r.maxLife;
        const radius = r.start + (r.end - r.start) * (1 - Math.pow(1 - t, 3));
        ctx.globalAlpha = Math.max(0, 1 - t) * 0.85;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = Math.max(1, r.width * (1 - t * 0.6));
        ctx.beginPath();
        ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const ratio = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = p.shape === "smoke" ? ratio * 0.55 : ratio;
        ctx.fillStyle = p.color;
        ctx.strokeStyle = p.color;

        if (p.shape === "spark") {
          const speed = Math.hypot(p.vx, p.vy);
          const len = Math.max(p.size * 1.4, Math.min(22, speed * 0.045));
          const ang = Math.atan2(p.vy, p.vx);
          ctx.lineWidth = Math.max(1.4, p.size * 0.65 * ratio);
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - Math.cos(ang) * len, p.y - Math.sin(ang) * len);
          ctx.stroke();
        } else if (p.shape === "square") {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          const sz = p.size * (0.45 + ratio * 0.55);
          ctx.fillRect(-sz / 2, -sz / 2, sz, sz * 0.72);
          ctx.restore();
        } else if (p.shape === "star") {
          const sz = p.size * (0.5 + ratio * 0.65);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - sz);
          ctx.lineTo(p.x + sz * 0.35, p.y - sz * 0.35);
          ctx.lineTo(p.x + sz, p.y);
          ctx.lineTo(p.x + sz * 0.35, p.y + sz * 0.35);
          ctx.lineTo(p.x, p.y + sz);
          ctx.lineTo(p.x - sz * 0.35, p.y + sz * 0.35);
          ctx.lineTo(p.x - sz, p.y);
          ctx.lineTo(p.x - sz * 0.35, p.y - sz * 0.35);
          ctx.closePath();
          ctx.fill();
        } else {
          const rad =
            p.shape === "smoke"
              ? p.size * (1.7 - ratio * 0.7)
              : p.size * (0.35 + ratio * 0.65);
          ctx.beginPath();
          ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let i = 0; i < texts.length; i += 1) {
        const item = texts[i];
        const ratio = Math.max(0, item.life / item.maxLife);
        ctx.globalAlpha = Math.min(1, ratio * 1.4);
        ctx.font = `900 ${Math.round(15 * item.scale)}px "Pretendard", system-ui, sans-serif`;
        ctx.lineWidth = 4;
        ctx.strokeStyle = "rgba(7, 13, 24, 0.84)";
        ctx.strokeText(item.text, item.x, item.y);
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, item.x, item.y);
      }
      ctx.restore();
    }

    function renderScreenOverlay(ctx, width, height) {
      if (flashAlpha <= 0.005) return;
      ctx.save();
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.25,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.68,
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, flashColor);
      ctx.globalAlpha = flashAlpha;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    return {
      burst,
      spark,
      smoke,
      ring,
      muzzle,
      explode,
      pickup,
      confetti,
      floatText,
      shake,
      hitstop,
      flash,
      update,
      renderWorld,
      renderScreenOverlay,
      getCameraOffset,
      isHitstopped: () => hitstopLeft > 0,
      clear: () => {
        particles.length = 0;
        rings.length = 0;
        texts.length = 0;
        shakeTime = 0;
        hitstopLeft = 0;
        flashAlpha = 0;
      },
    };
  }

  // =========================================================================
  // 3. Animated Banner & Countdown Overlay Helpers
  // =========================================================================
  let bannerTimer = 0;
  function showBanner(
    title,
    { subtext = "", accent = "#53e2a8", duration = 1800 } = {},
  ) {
    let el = document.getElementById("fxBannerOverlay");
    if (!el) {
      el = document.createElement("div");
      el.id = "fxBannerOverlay";
      el.className = "fx-banner";
      document.body.appendChild(el);
    }
    window.clearTimeout(bannerTimer);
    el.style.setProperty("--fx-accent", accent);
    const safeTitle = window.GoodEtcGame
      ? window.GoodEtcGame.escapeHtml(title)
      : String(title || "");
    const safeSub = window.GoodEtcGame
      ? window.GoodEtcGame.escapeHtml(subtext)
      : String(subtext || "");
    el.innerHTML =
      `<strong>${safeTitle}</strong>` +
      (safeSub ? `<span>${safeSub}</span>` : "");
    el.classList.remove("show");
    void el.offsetWidth;
    el.classList.add("show");
    bannerTimer = window.setTimeout(() => {
      el.classList.remove("show");
    }, duration);
  }

  function showCountdown(onDone) {
    let el = document.getElementById("fxCountdownOverlay");
    if (!el) {
      el = document.createElement("div");
      el.id = "fxCountdownOverlay";
      el.className = "fx-countdown";
      document.body.appendChild(el);
    }
    const steps = ["3", "2", "1", "GO!"];
    let index = 0;
    function step() {
      if (index >= steps.length) {
        el.classList.remove("show");
        el.textContent = "";
        if (onDone) onDone();
        return;
      }
      const label = steps[index];
      el.textContent = label;
      el.classList.toggle("is-go", label === "GO!");
      el.classList.remove("show");
      void el.offsetWidth;
      el.classList.add("show");
      audio.play(label === "GO!" ? "go" : "countdown");
      index += 1;
      window.setTimeout(step, label === "GO!" ? 520 : 620);
    }
    step();
  }

  window.GoodEtcFx = Object.freeze({
    audio,
    createEngine,
    showBanner,
    showCountdown,
  });
})();
