'use strict';
const PRIVACY_MASKS = [
  'input[type="password"]', 'input[type="tel"]', 'input[inputmode="tel"]',
  '[data-testid="qr-box"]', '[data-testid="qr-link"]', '#uat-clipboard-check',
  '[data-testid="customer-card"]', '[data-testid="pending-member"]',
  '[data-testid="customer-found"]', '.nova-member-phone',
  '[data-testid="vnpay-waiting"] svg', '[data-testid="vnpay-waiting"] canvas',
  '[data-testid="vnpay-waiting"] img', '[data-testid="vnpay-waiting"] a',
];
function isRecordableUiUrl(value, base) {
  try { const url = new URL(value); return url.origin === new URL(base).origin && !url.pathname.startsWith('/api/'); }
  catch { return false; }
}
function redactUiPath(path) {
  return path.replace(/\/public\/qr\/[^/?]+/g, '/public/qr/<TOKEN>').replace(/([?&]phone=)[^&]+/g, '$1<PHONE>');
}
async function createUiVideo(browser, options) {
  const { base, directory, run } = options;
  const context = await browser.newContext({ viewport: { width: 1366, height: 828 },
    recordVideo: { dir: directory, size: { width: 1366, height: 828 } } });
  const screen = await context.newPage();
  await screen.setContent('<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;background:#0d2630;color:#fff;font:16px Arial}header{height:60px;padding:10px 16px;display:flex;justify-content:space-between;align-items:center}small{color:#9fd7c7}img{display:block;width:1366px;height:768px;object-fit:contain;background:#fff}</style><header><div><strong id="stage">UAT 001-016</strong><br><small>Live UI evidence - private fields masked - no gateway/card recording</small></div><span id="clock"></span></header><img id="frame" alt="Waiting for POS UI">');
  const video = screen.video();
  let active, label = 'UAT 001-016', running = true, serial = Promise.resolve();
  const started = Date.now(), stats = { source_fps_target: 4, frames: 0, dropped_frames: 0,
    gateway_recorded: false, audio_recorded: false, chapters: [], privacy_mask_count: PRIVACY_MASKS.length };
  const capture = () => {
    const task = serial.then(async () => {
      const source = active;
      if (!source || source.isClosed() || !isRecordableUiUrl(source.url(), base)) return;
      try {
        const bytes = await source.screenshot({ type: 'jpeg', quality: 70, timeout: 2500,
          mask: PRIVACY_MASKS.map(selector => source.locator(selector)), maskColor: '#263e47' });
        if (source !== active || screen.isClosed()) return;
        await screen.evaluate(async ({ image, label, elapsed }) => {
          document.getElementById('stage').textContent = label;
          document.getElementById('clock').textContent = Math.floor(elapsed / 60000) + ':' + String(Math.floor(elapsed / 1000) % 60).padStart(2, '0');
          const img = document.getElementById('frame'); img.src = image;
          await img.decode();
        }, { image: 'data:image/jpeg;base64,' + bytes.toString('base64'), label, elapsed: Date.now() - started });
        // A screenshot forces painting even if the recorder window is behind the active POS window.
        // Do not await requestAnimationFrame: a hidden tab can suspend it indefinitely.
        await screen.screenshot({ type: 'jpeg', quality: 20, timeout: 2500 });
        stats.frames++;
      } catch { stats.dropped_frames++; }
    });
    serial = task.catch(() => {}); return task;
  };
  const loop = (async () => {
    while (running) { await capture(); if (running) await new Promise(resolve => setTimeout(resolve, 250)); }
  })();
  return {
    stats,
    setLabel(next) { label = next; },
    async focus(page, next) {
      active = page; if (next) label = next;
      stats.chapters.push({ elapsed_ms: Date.now() - started, label });
      await capture();
    },
    async flush() { await capture(); },
    async close(path) {
      running = false; await loop; await serial;
      stats.duration_ms = Date.now() - started;
      stats.source_fps_actual = Number((stats.frames * 1000 / Math.max(1, stats.duration_ms)).toFixed(2));
      await context.close();
      if (!video) throw new Error('Continuous UI video handle unavailable');
      await video.saveAs(path); return stats;
    },
  };
}
module.exports = { PRIVACY_MASKS, isRecordableUiUrl, redactUiPath, createUiVideo };
