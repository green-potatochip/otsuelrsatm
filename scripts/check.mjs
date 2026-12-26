import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const paper = JSON.parse(await readFile(new URL('../paper-metrics.json', import.meta.url),'utf8'));
const output = fileURLToPath(new URL('../qa/', import.meta.url));
const previewPath = process.env.PREVIEW_PREFIX ?? '/r/review/';
const sandbox = process.env.SANDBOX_PREVIEW === '1';
const origin = (process.env.PREVIEW_ORIGIN ?? 'http://127.0.0.1:4175').replace(/\/$/, '');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined), headless: true, args: ['--enable-unsafe-swiftshader'] });
const errors = [];
const snapshots = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const $ = selector => page.locator(selector);
  page.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) errors.push('External request: ' + url.hostname);
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  await page.goto(`${origin}${previewPath}`);
  await page.waitForFunction(() => document.querySelector('#scene')?.dataset.ready === 'true', { timeout: 45000 });
  assert.ok(await page.locator('h1').evaluate(node => getComputedStyle(node).color !== 'rgb(0, 0, 0)'), 'Project stylesheet is missing');
  assert.equal(await page.locator('script[type="module"], link[crossorigin]').count(), 0);

  assert.equal(await page.locator('[data-viewer-sequence]').count(), 13);
  assert.equal(await page.locator('#experiments table, .paper-table').count(), 0);
  assert.equal(await page.locator('.sequence-result').count(), 13);
  assert.equal(await page.locator('.paper-bar').count(), 52);
  assert.equal(await page.locator('select#sequence, select#metric-sequence').count(), 0);
  assert.equal(await page.locator('main > section').last().getAttribute('id'), 'explore');
  assert.equal(await page.locator('#method .selection-figure').count(), 0);
  assert.equal(await page.locator('#experiments .admission-dashboard').count(), 1);
  assert.equal(await page.locator('.admission-card:visible').count(), 6);
  assert.equal(await page.locator('main > section').first().getAttribute('id'), 'abstract');
  assert.equal(await page.locator('#nav-links a').first().getAttribute('href'), '#abstract');
  assert.equal(await page.locator('.authors').textContent(), 'Anonymous');
  assert.equal(await page.locator('.scene-canvas').count(), 1);
  assert.equal(await page.locator('.story, [data-step], #step-action').count(), 0);
  assert.deepEqual(await page.locator('#range-history option').evaluateAll(options => options.map(x => x.value)), ['trail-5', 'cumulative']);
  assert.deepEqual(await page.locator('#range-origin option').evaluateAll(options => options.map(x => x.value)), ['antenna', 'camera']);
  assert.equal(await page.locator('#range-history').inputValue(), 'trail-5');
  assert.equal(await page.locator('#scene').getAttribute('data-grid-z'), '0');
  assert.equal(await page.locator('#scene').getAttribute('data-feature-color-mode'), 'axis-z');
  assert.equal(await page.locator('#scene').getAttribute('data-feature-vertex-colors'), 'true');
  assert.equal(Number(await page.locator('#scene').getAttribute('data-feature-color-count')), Number(await page.locator('#scene').getAttribute('data-feature-points')));
  assert.equal(await page.locator('#range-origin').inputValue(), 'camera');
  assert.equal(await page.locator('[data-layer="candidates"]').isChecked(), true);
  assert.equal(await page.locator('#scene').getAttribute('data-body-antenna-links'), '0');
  await page.locator('#range-origin').selectOption('antenna');
  const recentLinks = Number(await page.locator('#scene').getAttribute('data-body-antenna-links'));
  assert.ok(recentLinks > 0);
  assert.equal(Number(await page.locator('#scene').getAttribute('data-body-node-count')), recentLinks);
  assert.equal(Number(await page.locator('#scene').getAttribute('data-antenna-node-count')), recentLinks);
  // Check rendered connector endpoints against independently read log coordinates.
  const referenceLog = JSON.parse(gunzipSync(await readFile(new URL('../data/eee_03/overview.json.gz', import.meta.url))).toString());
  const geometryCheck = await page.evaluate(json => {
    const viewport = document.querySelector('#scene');
    const example = JSON.parse(viewport.dataset.bodyAntennaExample);
    const samples = json.bodyTrajectories.causal_uwb.length ? json.bodyTrajectories.causal_uwb : json.bodyTrajectories.optimized_uwb;
    let j = samples.findIndex(pose => pose.t >= example.t);
    if (j < 0) j = samples.length - 1;
    const next = samples[j], prev = samples[Math.max(0,j-1)];
    const a = next.t === prev.t ? 0 : Math.max(0, Math.min(1, (example.t-prev.t)/(next.t-prev.t)));
    const body = prev.p.map((value,i) => value+a*(next.p[i]-value));
    const event = json.rangeMetrics.find(event => Math.abs(event.t-example.t)<1e-8 && event.tagId===example.tagId && event.tag);
    return {bodyError: Math.max(...body.map((value,i) => Math.abs(value-example.body[i]))), antennaError: Math.max(...event.tag.map((value,i) => Math.abs(value-example.antenna[i])))};
  }, referenceLog);
  assert.ok(geometryCheck.bodyError < 1e-5, 'Rendered body node does not match the measurement-time body pose');
  assert.ok(geometryCheck.antennaError < 1e-5, 'Rendered antenna node does not match the logged range origin');
  await page.locator('#range-history').selectOption('cumulative');
  assert.ok(Number(await page.locator('#scene').getAttribute('data-body-antenna-links')) > recentLinks);
  await page.locator('#range-origin').selectOption('camera');
  assert.equal(await page.locator('#scene').getAttribute('data-body-antenna-links'), '0');
  assert.equal(await page.locator('#scene').getAttribute('data-body-node-count'), '0');
  await page.locator('#range-origin').selectOption('antenna');
  await page.locator('#range-history').selectOption('trail-5');
  const compact = await page.locator('.time-explanation').boundingBox();
  assert.ok(compact.width < 600 && compact.height < 400, 'Acquisition-time card is too large on desktop');
  await page.locator('.acquisition-explanation').screenshot({ path: output + '/desktop-timing.png', style: '.navbar,.skip-link { visibility:hidden!important; }' });
  assert.equal(await page.locator('.lab').count(), 0);
  const inhouse = page.locator('.sequence-result[data-result-sequence="inhouse_htp_01"]');
  function expectedValues(mode) {
    return paper.sequences.flatMap((_,i) => ['vio','loop','causal','optimized'].map(k => paper[mode][k][i].toFixed(3)));
  }
  assert.deepEqual(await $('.paper-bar b').allTextContents(), expectedValues('stereo'));
  assert.equal(await inhouse.locator('.best').getAttribute('data-method'), 'loop');
  await $('[data-camera-results="monocular"]').click();
  assert.equal(await $('.sequence-result [data-replay]').count(), 0);
  assert.deepEqual(await $('.paper-bar b').allTextContents(), expectedValues('monocular'));
  await $('[data-camera-results="stereo"]').click();
  assert.equal(await $('.sequence-result [data-replay]').count(), 13);
  await page.locator('#experiments').evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.waitForFunction(() => document.querySelector('#nav-links a[href="#experiments"]').getAttribute('aria-current') === 'location');
  await page.locator('#all-sequence-results').screenshot({ path: output + '/desktop-metrics.png' });
  await inhouse.locator('[data-replay]').click();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true' && document.querySelector('#scene').dataset.sequence === 'inhouse_htp_01');
  await page.locator('.sequence-result [data-replay="eee_03"]').click();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true' && document.querySelector('#scene').dataset.sequence === 'eee_03');
  assert.equal(await page.locator('#method input[type="range"]').count(), 0);
  assert.equal(await page.locator('[data-robot-trajectory]').count(), 1);
  assert.equal(await page.locator('[data-uwb-anchor]').count(), 1);
  assert.equal(await page.locator('[data-range-status="selected"]').count(), 4);
  assert.equal(await page.locator('[data-range-status="rejected"]').count(), 3);
  assert.equal(await page.locator('.reweight-projection').count(), 1);
  assert.equal(await page.locator('.weight-comparison').count(), 1);
  assert.match(await page.locator('.direction-explanation').textContent(), /Clear D after this admission/);
  let cardColors;
  async function checkAblations(setting) {
    const rows = paper.admission.rows;
    const keys = ['All','Log-det','Time-only','w/o decay','w/o reweighting','Fixed-set†'];
    const cards = $('[data-setting-panel]:visible .admission-card');
    assert.equal(await cards.count(),keys.length);
    assert.deepEqual(await cards.locator('h4').allTextContents(),
      ['All ranges','Log-det','Time-only','w/o decay','w/o reweighting','Fixed-set']);
    const colors = await cards.evaluateAll(nodes => nodes.map(card => {
      const tone = getComputedStyle(card.querySelector('.ate-track i')).backgroundColor;
      const ring = getComputedStyle(card.querySelector('.retention-ring')).backgroundImage;
      const runtime = getComputedStyle(card.querySelector('.runtime-track i')).backgroundColor;
      return ring.includes(tone) && runtime === tone ? tone : null;
    }));
    assert.ok(colors.every(Boolean));
    assert.equal(new Set(colors).size,keys.length);
    if (cardColors) assert.deepEqual(colors,cardColors);
    cardColors = colors;
    for (const [i,key] of keys.entries()) {
      const card = cards.nth(i);
      const [o,os,c,cs,ms,mss,r,rs] = rows[i ? key+' '+setting : key];
      assert.equal(await card.locator('.retention-ring strong').textContent(), r.toFixed(1)+'%');
      assert.equal(await card.locator('.retention-std').textContent(), '± '+rs.toFixed(1)+' percentage points');
      const format = (avg,sd) => avg.toFixed(3)+' ± '+sd.toFixed(3);
      assert.deepEqual(await card.locator('.ablation-metric b').allTextContents(),[format(o,os),format(c,cs)]);
      assert.equal(await card.locator('.ablation-runtime strong').textContent(), format(ms,mss)+' ms');
    }
  }
  await checkAblations('(2, 2)');
  await $('[data-setting="sparse"]').click();
  await checkAblations('(5, 5)');
  await $('#selection').screenshot({path:output+'ablation-sparse.png',style:'.navbar,.skip-link{visibility:hidden!important}'});
  await $('[data-setting="default"]').click();
  await page.locator('#method').screenshot({ path: output + '/desktop-method.png', style: '.navbar,.skip-link { visibility: hidden !important; }' });
  await page.locator('.static-information').screenshot({ path: output + '/desktop-information.png', style: '.navbar,.skip-link { visibility: hidden !important; }' });
  await page.locator('.admission-dashboard').screenshot({ path: output + '/desktop-ablation.png', style: '.navbar,.skip-link { visibility: hidden !important; }' });
  await page.locator('[data-pipeline-step="2"]').click();
  assert.equal(await page.locator('[data-layer="candidates"]').isChecked(), true);
  await page.locator('[data-pipeline-step="3"]').click();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: `${output}/desktop-full.png`, fullPage: true });
  await page.locator('#explore').scrollIntoViewIfNeeded();
  await page.locator('.explorer').screenshot({ path: `${output}/desktop-viewer.png` });

  await page.locator('[data-pipeline-step="1"]').click();
  assert.match(await page.locator('#anchor-count').textContent(), /^[1-9]/);
  assert.equal(await page.locator('[data-layer="vio"]').isChecked(), true);
  assert.equal(await page.locator('[data-layer="optimized"]').isChecked(), false);
  await page.locator('[data-pipeline-step="2"]').click();
  await page.waitForFunction(() => Number(document.querySelector('#scene').dataset.candidateLinks) > 0);
  assert.match(await page.locator('#event-state').textContent(), /Not selected/);
  await page.locator('#next-event').click();
  assert.match(await page.locator('#event-state').textContent(), /Accepted/);
  await page.locator('#range-origin').selectOption('camera');
  await page.locator('#range-history').selectOption('trail-5');
  await page.locator('[data-view="xy"]').click();
  await page.locator('.signal-details').evaluate(element => { element.open = true; });
  await page.locator('#timeline').click({ position: { x: 330, y: 55 } });
  await page.locator('[data-layer="features"]').check();
  assert.ok(Number(await page.locator('#scene').getAttribute('data-feature-points')) > 0);
  await page.locator('[data-pipeline-step="3"]').click();
  await page.locator('#scrubber').evaluate(input => {input.value=input.max;input.dispatchEvent(new Event('input',{bubbles:true}));});
  const end = Number(await page.locator('#scene').getAttribute('data-playhead'));
  await page.locator('#play').click();
  await page.waitForFunction(previous => {
    const current = Number(document.querySelector('#scene').dataset.playhead);
    return current > 0.2 && current < previous;
  }, end);
  await page.locator('#play').click();
  assert.equal(await page.locator('#play').getAttribute('aria-label'), 'Play experiment');

  const names = await page.locator('[data-viewer-sequence]').evaluateAll(buttons => buttons.map(button => button.dataset.viewerSequence));
  await page.locator('#range-origin').selectOption('antenna');
  for (const name of names) {
    await page.locator(`[data-viewer-sequence="${name}"]`).click();
    await page.waitForFunction(expected => {
      const scene = document.querySelector('#scene');
      return scene.dataset.ready === 'true' && scene.dataset.sequence === expected;
    }, name, { timeout: 45000 });
    const state = await page.locator('#scene').evaluate(element => ({ sequence: element.dataset.sequence, points: Number(element.dataset.trajectoryPoints), links: Number(element.dataset.rangeLinks), sensorLinks: Number(element.dataset.bodyAntennaLinks), time: Number(element.dataset.playhead) }));
    assert.ok(state.points > 50, `${name} has no trajectory`);
    assert.ok(state.links > 0, `${name} has no range geometry at default time`);
    assert.ok(state.sensorLinks > 0, `${name} has no body-to-antenna geometry`);
    snapshots.push(state);
  }
  // Rapid switching must never allow a stale load to overwrite the new sequence.
  await page.locator('[data-viewer-sequence="eee_01"]').click();
  await page.locator('[data-viewer-sequence="sbs_03"]').click();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true' && document.querySelector('#scene').dataset.sequence === 'sbs_03');
  await page.locator('.signal-details').evaluate(element => { element.open = false; });
  await page.locator('.sequence-result [data-replay="eee_03"]').click();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true' && document.querySelector('#scene').dataset.sequence === 'eee_03');
  await page.locator('[data-view="iso"]').click();
  await page.locator('#scene').scrollIntoViewIfNeeded();
  await page.locator('.explorer').screenshot({ path: `${output}/desktop-viewer-final.png` });

  // Classic assets and replay bundles must work at the standalone root too.
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true', { timeout: 45000 });
  assert.equal(await page.locator('#scene').getAttribute('data-sequence'), 'eee_03');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}${previewPath}`);
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true', { timeout: 45000 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Mobile document overflows horizontally');
  await page.locator('#nav-toggle').click();
  assert.equal(await page.locator('#nav-toggle').getAttribute('aria-expanded'), 'true');
  await page.locator('#nav-links a[href="#experiments"]').click();
  assert.equal(await page.locator('#nav-toggle').getAttribute('aria-expanded'), 'false');
  await page.locator('#all-sequence-results').scrollIntoViewIfNeeded();
  await page.locator('#all-sequence-results').screenshot({ path: `${output}/mobile-metrics.png` });
  assert.equal(await page.locator('.timing-compact').isVisible(), true);
  assert.equal(await page.locator('.timing-desktop').count(), 0);
  await page.locator('.time-explanation').screenshot({ path: `${output}/mobile-timing.png`, style: '.navbar,.skip-link { visibility: hidden !important; }' });
  await page.locator('.information-diagrams').screenshot({ path: `${output}/mobile-information.png`, style: '.navbar,.skip-link { visibility: hidden !important; }' });
  await checkAblations('(2, 2)');
  await $('[data-setting="sparse"]').click();
  await checkAblations('(5, 5)');
  await $('[data-setting="default"]').click();
  await page.locator('.admission-dashboard').screenshot({ path: `${output}/mobile-ablation.png`, style: '.navbar,.skip-link { visibility: hidden !important; }' });
  await page.locator('#nav-toggle').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#nav-toggle').getAttribute('aria-expanded'), 'false');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({ path: `${output}/mobile-full.png`, fullPage: true });
  await page.locator('.explorer').screenshot({ path: `${output}/mobile-viewer.png`, style: '.navbar { position: static !important; }' });
  await page.locator('[data-layer="candidates"]').check();
  await page.locator('#next-event').click();
  assert.match(await page.locator('#event-state').textContent(), /Accepted/);
  await page.locator('#range-history').selectOption('cumulative');
  assert.ok(Number(await page.locator('#scene').getAttribute('data-range-links')) > 0);

  // Failed data loads leave a readable error and a working sequence selector.
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true', { timeout: 45000 });
  await page.route('**/data/eee_02/replay-*.js', route => route.abort());
  await page.locator('[data-viewer-sequence="eee_02"]').click();
  await page.waitForFunction(() => document.querySelector('#scene-status').textContent.includes('Unable to load'), { timeout: 45000 });
  assert.equal(await page.locator('#play').isDisabled(), true);
  await page.unroute('**/data/eee_02/replay-*.js');
  await page.locator('[data-viewer-sequence="eee_03"]').click();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true', { timeout: 45000 });
  await page.unroute('**/data/eee_02/replay-*.js');
  await page.locator('[data-viewer-sequence="eee_02"]').click();
  await page.waitForFunction(() => document.querySelector('#scene').dataset.ready === 'true' && document.querySelector('#scene').dataset.sequence === 'eee_02', { timeout: 45000 });
  // The intentionally aborted network request is expected; other errors are not.
  const unexpected = errors.filter(error => !error.includes('ERR_FAILED'));
  assert.deepEqual(unexpected, []);
  const report = { passed: true, sandbox, previewPath, checkedAt: new Date().toISOString(), sequences: snapshots, checks: ['anonymous branding and no lab links', 'active-section navigation', 'interactive method pipeline', 'all 13 sequence comparisons visible', 'stereo and monocular paper Table III', 'VIO Loop and in-house VIO values', 'static method diagrams without sliders', 'trajectory, anchor, and selected/rejected ranges', 'directional reweighting comparison', 'retention, ATE, and update-time visual cards', 'Abstract before Overview', 'viewer last and admission stats in results', 'metric chart data and replay', 'mobile contents menu and Escape', 'nested static review path', 'standalone path', '13 real sequences', 'sidebar-free viewer', 'measurement-time body-to-antenna connectors', 'camera origin hides sensor connectors', '5-second and full range histories', 'z-colored landmarks and height legend', 'grid at z=0', 'compact acquisition-time card', 'anchor registration', 'accepted/rejected event inspection', 'layer controls and landmarks', 'camera views', 'range history and origin', 'plots and seeking', 'playback and end restart', 'rapid-switch stale load protection', 'results replay', 'mobile layout and controls', 'load error and recovery', 'no unexpected browser errors'], screenshots: ['desktop-full.png', 'desktop-viewer-final.png', 'desktop-metrics.png', 'desktop-method.png', 'mobile-full.png', 'mobile-viewer.png', 'mobile-metrics.png', 'desktop-information.png', 'desktop-ablation.png', 'mobile-information.png', 'mobile-ablation.png', 'mobile-timing.png'] };
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log('Passed: ' + snapshots.length + ' original stereo replays, both chart modes, both ablation settings, responsive and sandbox checks.');
} finally { await browser.close(); }
