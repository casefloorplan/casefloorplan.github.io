(() => {
  'use strict';

  // Keep empty until a verified affiliate/Ko-fi URL is ready (prevents dead links)
  const AFFILIATE_URL = '';
  const SITE_WATERMARK = 'casefloorplan.github.io/arcade';
  const COOLDOWN_MS = 600;

  const MODES = {
    5: { sec: 5, targetMs: 5000, hideMs: 1800, fadeMs: 1200, bestKey: 'bo_stop5_best_ms', recentKey: 'bo_stop5_recent_ms', countKey: 'bo_stop5_count' },
    10: { sec: 10, targetMs: 10000, hideMs: 3000, fadeMs: 2400, bestKey: 'bo_stop10_best_ms', recentKey: 'bo_stop10_recent_ms', countKey: 'bo_stop10_count' },
    15: { sec: 15, targetMs: 15000, hideMs: 4000, fadeMs: 3400, bestKey: 'bo_stop15_best_ms', recentKey: 'bo_stop15_recent_ms', countKey: 'bo_stop15_count' }
  };

  function trackEvent(name, params) {
    if (typeof window.gtag === 'function') {
      window.gtag('event', name, params || {});
    }
  }
  window.trackEvent = trackEvent;

  // Read URL params: ?mode=5|10|15 and ?vs=10.12
  const params = new URLSearchParams(window.location.search);
  const rawMode = parseInt(params.get('mode'), 10);
  let currentMode = MODES[rawMode] ? rawMode : 10;
  const rawVs = parseFloat(params.get('vs'));
  const vsTargetSec = Number.isFinite(rawVs) && rawVs > 0.5 && rawVs < 60 ? rawVs : null;

  let phase = 'idle'; // idle | running | done
  let startTs = 0;
  let stopLockUntil = 0;
  let rafId = 0;
  let vibrated = false;
  let isBlind = false;
  let lastResult = null;

  const arena = document.getElementById('arena');
  const blackout = document.getElementById('blackout');
  const blackoutText = document.getElementById('blackoutText');
  const gameTitle = document.getElementById('gameTitle');
  const displayTime = document.getElementById('displayTime');
  const arenaSub = document.getElementById('arenaSub');
  const resultBadge = document.getElementById('resultBadge');
  const vsBanner = document.getElementById('vsBanner');
  const vsResultLine = document.getElementById('vsResultLine');
  const primaryBtn = document.getElementById('primaryBtn');
  const downloadBtn = document.getElementById('downloadBtn');
  const copyBtn = document.getElementById('copyBtn');
  const splitBtns = document.getElementById('splitBtns');
  const statsRow = document.getElementById('statsRow');
  const errVal = document.getElementById('errVal');
  const bestVal = document.getElementById('bestVal');
  const avgVal = document.getElementById('avgVal');
  const avgLabel = document.getElementById('avgLabel');
  const feedback = document.getElementById('feedback');
  const cardWrap = document.getElementById('cardWrap');
  const canvas = document.getElementById('cardCanvas');
  const afterSection = document.getElementById('afterSection');
  const affiliateBox = document.getElementById('affiliateBox');
  const affiliateLink = document.getElementById('affiliateLink');
  const modeChips = Array.from(document.querySelectorAll('.mode-chip'));

  function getCfg() {
    return MODES[currentMode];
  }

  function getRecent() {
    try {
      const arr = JSON.parse(localStorage.getItem(getCfg().recentKey) || '[]');
      return Array.isArray(arr) ? arr.filter(n => typeof n === 'number') : [];
    } catch {
      return [];
    }
  }

  function getCount() {
    return parseInt(localStorage.getItem(getCfg().countKey) || '0', 10) || 0;
  }

  function syncModeUI() {
    const cfg = getCfg();
    gameTitle.textContent = `Blind ${cfg.sec}.00s Stop`;
    primaryBtn.textContent = phase === 'running'
      ? 'Tap to Stop!'
      : phase === 'done'
        ? 'Try Again'
        : `Start ${cfg.sec}s Challenge`;
    blackoutText.textContent = `Count to ${cfg.sec} in your head, then tap`;
    modeChips.forEach(btn => {
      const m = parseInt(btn.dataset.mode, 10);
      btn.classList.toggle('active', m === currentMode);
      btn.setAttribute('aria-pressed', String(m === currentMode));
      btn.disabled = phase === 'running';
    });
    if (vsTargetSec !== null) {
      vsBanner.textContent = `Challenge: Beat ${vsTargetSec.toFixed(2)}s!`;
      vsBanner.hidden = false;
    } else {
      vsBanner.hidden = true;
    }
  }

  function judgeResult(diffMs, sec) {
    const absMs = Math.abs(diffMs);
    if (absMs <= 100) {
      return { grade: 'good', color: '#16794c', bg: '#e3f4ec', text: 'Are you secretly a Swiss watch?' };
    }
    if (absMs <= 300) {
      return { grade: 'good', color: '#16794c', bg: '#e3f4ec', text: 'Human metronome. Almost scary.' };
    }
    if (absMs <= 1000) {
      if (diffMs < 0) {
        return { grade: 'warn', color: '#b45309', bg: '#fff3db', text: 'Way too eager. You eat ramen undercooked.' };
      }
      return { grade: 'warn', color: '#b45309', bg: '#fff3db', text: 'Living life on 0.75x speed.' };
    }
    if (diffMs < 0) {
      return { grade: 'bad', color: '#c62828', bg: '#fde8e8', text: `Where did your ${sec}s clock even go?` };
    }
    return { grade: 'bad', color: '#c62828', bg: '#fde8e8', text: 'You took a whole vacation in there.' };
  }

  function refreshStats() {
    const cfg = getCfg();
    const best = parseFloat(localStorage.getItem(cfg.bestKey));
    bestVal.textContent = Number.isFinite(best) ? `±${Math.round(best)}ms` : '—';
    const recent = getRecent();
    const n = recent.length; // actual attempts in the window (0..5)
    if (n > 0) {
      const avg = recent.reduce((a, b) => a + b, 0) / n;
      avgVal.textContent = `±${Math.round(avg)}ms`;
    } else {
      avgVal.textContent = '—';
    }
    if (avgLabel) {
      avgLabel.textContent = (n >= 1 && n < 5) ? `Avg of ${n}` : 'Last 5 Avg';
    }
  }

  function tick(now) {
    if (phase !== 'running') return;
    const cfg = getCfg();
    const elapsed = now - startTs;

    if (elapsed >= cfg.hideMs) {
      if (!isBlind) {
        isBlind = true;
        arena.classList.remove('is-fading');
        blackout.hidden = false;
        if (!vibrated) {
          vibrated = true;
          try { navigator.vibrate?.(40); } catch {}
        }
      }
    } else if (elapsed >= cfg.fadeMs) {
      displayTime.textContent = `${(elapsed / 1000).toFixed(2)}s`;
      arenaSub.textContent = 'Screen turning off…';
      arena.classList.add('is-fading');
    } else {
      displayTime.textContent = `${(elapsed / 1000).toFixed(2)}s`;
      arenaSub.textContent = `Blackout at ${(cfg.hideMs / 1000).toFixed(1)}s. Tap at ${cfg.sec}.00s!`;
    }
    rafId = requestAnimationFrame(tick);
  }

  function startGame(isRetry) {
    if (performance.now() < stopLockUntil) return;
    cancelAnimationFrame(rafId);
    phase = 'running';
    isBlind = false;
    vibrated = false;
    startTs = performance.now();

    arena.classList.remove('is-done', 'is-fading');
    blackout.hidden = true;
    resultBadge.hidden = true;
    vsResultLine.hidden = true;
    splitBtns.hidden = true;
    downloadBtn.disabled = true;
    copyBtn.disabled = true;
    statsRow.hidden = true;
    cardWrap.hidden = true;
    afterSection.hidden = true;
    affiliateBox.hidden = true;
    feedback.textContent = '';

    syncModeUI();
    trackEvent(isRetry ? 'toy_retry' : 'toy_start', { toy: 'stop10', mode_sec: currentMode });
    rafId = requestAnimationFrame(tick);
  }

  function stopGame() {
    cancelAnimationFrame(rafId);
    const cfg = getCfg();
    const elapsedMs = performance.now() - startTs;
    const diffMs = Math.round(elapsedMs - cfg.targetMs);
    const absMs = Math.abs(diffMs);

    phase = 'done';
    isBlind = false;
    stopLockUntil = performance.now() + COOLDOWN_MS;
    blackout.hidden = true;
    arena.classList.remove('is-fading');
    arena.classList.add('is-done');

    const secStr = (elapsedMs / 1000).toFixed(2);
    const sign = diffMs > 0 ? '+' : '';
    const judged = judgeResult(diffMs, cfg.sec);

    // Save local stats (backwards compatible with bo_stop10_* for 10s mode)
    const prevBest = parseFloat(localStorage.getItem(cfg.bestKey));
    const bestAbs = (!Number.isFinite(prevBest) || absMs < prevBest) ? absMs : prevBest;
    localStorage.setItem(cfg.bestKey, String(bestAbs));
    const recent = [absMs, ...getRecent()].slice(0, 5);
    localStorage.setItem(cfg.recentKey, JSON.stringify(recent));
    const totalCount = getCount() + 1;
    localStorage.setItem(cfg.countKey, String(totalCount));

    // Friend VS comparison
    let vsSummary = null;
    if (vsTargetSec !== null) {
      const friendErrMs = Math.abs(Math.round(vsTargetSec * 1000 - cfg.targetMs));
      const gap = friendErrMs - absMs;
      if (gap > 0) vsSummary = { status: 'WIN', text: `You beat ${vsTargetSec.toFixed(2)}s by ${gap}ms! WIN` };
      else if (gap < 0) vsSummary = { status: 'LOSE', text: `Lost to ${vsTargetSec.toFixed(2)}s by ${Math.abs(gap)}ms` };
      else vsSummary = { status: 'DRAW', text: `Exact tie with ${vsTargetSec.toFixed(2)}s!` };
      vsResultLine.textContent = vsSummary.text;
      vsResultLine.style.color = gap >= 0 ? 'var(--good)' : 'var(--bad)';
      vsResultLine.hidden = false;
      trackEvent('vs_challenge_complete', { mode_sec: currentMode, vs_result: vsSummary.status });
    }

    displayTime.textContent = `${secStr}s`;
    arenaSub.textContent = diffMs === 0
      ? `Exact ${cfg.sec}.00s!`
      : `Target ${cfg.sec}.00s · Off by ${sign}${(diffMs / 1000).toFixed(2)}s`;
    resultBadge.className = `badge ${judged.grade}`;
    resultBadge.textContent = judged.text;
    resultBadge.hidden = false;

    errVal.textContent = `${sign}${diffMs}ms`;
    refreshStats();
    statsRow.hidden = false;

    lastResult = {
      sec: cfg.sec,
      secStr,
      diffMs,
      absMs,
      sign,
      judged,
      bestAbs: Math.round(bestAbs),
      totalCount,
      vsSummary
    };

    renderStoryCard(lastResult);
    cardWrap.hidden = false;
    splitBtns.hidden = false;
    downloadBtn.disabled = false;
    copyBtn.disabled = false;
    afterSection.hidden = false;

    // Show affiliate slot ONLY when a real URL is configured
    if (AFFILIATE_URL) {
      affiliateLink.href = AFFILIATE_URL;
      affiliateBox.hidden = false;
    } else {
      affiliateBox.hidden = true;
    }

    syncModeUI();
    trackEvent('toy_complete', {
      toy: 'stop10',
      mode_sec: currentMode,
      elapsed_ms: Math.round(elapsedMs),
      abs_error_ms: absMs
    });
  }

  function renderStoryCard(r) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width;  // 720
    const H = canvas.height; // 900 (4:5 portrait)

    // Background & card frame
    ctx.fillStyle = '#0f1115';
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#181b22';
    ctx.strokeStyle = r.judged.color;
    ctx.lineWidth = 5;
    roundRect(ctx, 36, 36, W - 72, H - 72, 34);
    ctx.fill();
    ctx.stroke();

    // Header
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a6adb9';
    ctx.font = 'bold 24px -apple-system, sans-serif';
    ctx.fillText(`Blind ${r.sec}.00s Stop`, W / 2, 118);

    // Main recorded time
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 132px -apple-system, sans-serif';
    ctx.fillText(`${r.secStr}s`, W / 2, 290);

    // Error pill
    ctx.fillStyle = r.judged.bg;
    roundRect(ctx, W / 2 - 150, 326, 300, 62, 31);
    ctx.fill();
    ctx.fillStyle = r.judged.color;
    ctx.font = 'bold 34px -apple-system, sans-serif';
    ctx.fillText(`Error ${r.sign}${r.diffMs}ms`, W / 2, 368);

    // Judgment text (wrapped cleanly if long)
    ctx.fillStyle = '#f3f4f6';
    ctx.font = 'bold 30px -apple-system, sans-serif';
    drawWrapped(ctx, r.judged.text, W / 2, 448, W - 150, 42);

    // Horizontal timeline bar (-2.0s .. target .. +2.0s)
    const barX = 96;
    const barW = W - 192;
    const barY = 568;
    ctx.fillStyle = '#2d323d';
    roundRect(ctx, barX, barY, barW, 14, 7);
    ctx.fill();

    // Target center line
    const cx = barX + barW / 2;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, barY - 18);
    ctx.lineTo(cx, barY + 32);
    ctx.stroke();

    // User pin clamped within ±2000ms display range
    const ratio = Math.max(-1, Math.min(1, r.diffMs / 2000));
    const px = cx + ratio * (barW / 2);
    ctx.fillStyle = r.judged.color;
    ctx.beginPath();
    ctx.arc(px, barY + 7, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#9aa1ad';
    ctx.font = '20px -apple-system, sans-serif';
    ctx.fillText('-2s (fast)', barX + 42, barY + 58);
    ctx.fillText(`${r.sec}.0s`, cx, barY + 58);
    ctx.fillText('+2s (slow)', barX + barW - 42, barY + 58);

    // VS badge if applicable
    let statsY = 696;
    if (r.vsSummary) {
      ctx.fillStyle = r.vsSummary.status === 'WIN' ? '#5dd39e' : (r.vsSummary.status === 'DRAW' ? '#f5b951' : '#f28b82');
      ctx.font = 'bold 24px -apple-system, sans-serif';
      ctx.fillText(r.vsSummary.text, W / 2, 672);
      statsY = 720;
    }

    // Bottom real stats row
    const d = new Date();
    const dateStr = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
    ctx.fillStyle = '#b0b6c2';
    ctx.font = '22px -apple-system, sans-serif';
    ctx.fillText(`Tries ${r.totalCount}  ·  Best ±${r.bestAbs}ms  ·  ${dateStr}`, W / 2, statsY);

    // Subtle footer watermark
    ctx.fillStyle = '#737a87';
    ctx.font = '20px -apple-system, sans-serif';
    ctx.fillText(SITE_WATERMARK, W / 2, H - 72);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawWrapped(ctx, text, cx, y, maxW, lineH) {
    if (ctx.measureText(text).width <= maxW) {
      ctx.fillText(text, cx, y);
      return;
    }
    const words = text.split(' ');
    let line = '';
    let curY = y;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, cx, curY);
        line = w;
        curY += lineH;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, cx, curY);
  }

  function handleAction(e, fromPlayingSurface) {
    if (phase === 'running') {
      if (e && fromPlayingSurface) e.preventDefault();
      stopGame();
      return;
    }
    // Keep normal scrolling on idle/done surfaces; only stop bounce cooldown
    if (performance.now() < stopLockUntil) return;
    if (fromPlayingSurface && phase === 'done') return; // Prevent accidental reset when tapping result card
    startGame(phase === 'done');
  }

  arena.addEventListener('pointerdown', (e) => handleAction(e, true));
  blackout.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (phase === 'running') stopGame();
  });
  primaryBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handleAction(e, false);
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'Enter') {
      if (document.activeElement && document.activeElement.tagName === 'BUTTON' && document.activeElement !== primaryBtn) return;
      e.preventDefault();
      handleAction(e, false);
    }
  });

  modeChips.forEach(btn => {
    btn.addEventListener('click', () => {
      if (phase === 'running') return;
      const next = parseInt(btn.dataset.mode, 10);
      if (!MODES[next] || next === currentMode) return;
      currentMode = next;
      phase = 'idle';
      displayTime.textContent = '0.00s';
      arenaSub.textContent = `Tap anywhere to start!`;
      arena.classList.remove('is-done', 'is-fading');
      resultBadge.hidden = true;
      vsResultLine.hidden = true;
      statsRow.hidden = true;
      cardWrap.hidden = true;
      splitBtns.hidden = true;
      afterSection.hidden = true;
      feedback.textContent = '';
      syncModeUI();
      refreshStats();
      trackEvent('mode_change', { mode_sec: next });
    });
  });

  downloadBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const filename = `stop${lastResult.sec}-${lastResult.secStr}s.png`;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], filename, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: `Blind ${lastResult.sec}.00s Stop`,
            text: `${lastResult.secStr}s (${lastResult.sign}${lastResult.diffMs}ms)`
          });
          feedback.textContent = 'Share sheet opened!';
          trackEvent('share_native_click', { mode_sec: currentMode, abs_error_ms: lastResult.absMs });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      feedback.textContent = 'Saved! You can also press and hold the image to save.';
      trackEvent('share_png_download', { mode_sec: currentMode, abs_error_ms: lastResult.absMs });
    }, 'image/png');
  });

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    document.body.removeChild(ta);
    return ok;
  }

  copyBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const shareUrl = `${baseUrl}?mode=${lastResult.sec}&vs=${lastResult.secStr}`;
    const vsExtra = lastResult.vsSummary ? `\n${lastResult.vsSummary.text}` : '';
    const msg = `I hit ${lastResult.secStr}s on Blind ${lastResult.sec}s Stop (${lastResult.sign}${lastResult.diffMs}ms) lol${vsExtra}\nBeat me → ${shareUrl}`;

    const onDone = () => {
      feedback.textContent = 'Copied! Send it to a friend.';
      trackEvent('copy_result', { mode_sec: currentMode, abs_error_ms: lastResult.absMs });
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(msg).then(onDone).catch(() => {
        if (fallbackCopy(msg)) onDone();
        else feedback.textContent = 'Copy blocked — take a screenshot instead.';
      });
    } else if (fallbackCopy(msg)) {
      onDone();
    } else {
      feedback.textContent = 'Copy blocked — take a screenshot instead.';
    }
  });

  syncModeUI();
  refreshStats();
})();
