import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { preview } from 'vite';

const marketFiles = ['ndx-data.js', 'spx-data.js', 'qqq-data.js', 'fx-data.js'];

test('production build runs the calculator and restores legacy share links', async () => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } });
  const { port } = server.httpServer.address();
  const url = `http://127.0.0.1:${port}/`;
  let browser;
  try {
    for (const file of marketFiles) {
      const response = await fetch(url + file);
      assert.equal(response.status, 200);
      assert.match(await response.text(), /window\.[A-Z]+_DATA/);
    }
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('btgrid').children.length > 0);
    const touch = await page.locator('#btsvg rect').evaluate(rect => {
      const svg = rect.ownerSVGElement;
      svg.style.transformOrigin = '0 0';
      svg.style.transform = 'scale(0.5)';
      const tip = document.querySelector('#bttip');
      const fire = type => rect.dispatchEvent(new PointerEvent(type, {
        pointerType: 'touch', pointerId: 1, clientX: rect.getBoundingClientRect().right,
      }));
      fire('pointerdown');
      fire('pointerup');
      const title = tip.querySelector('.t')?.textContent;
      const visible = tip.classList.contains('on');
      fire('pointercancel');
      svg.style.transform = svg.style.transformOrigin = '';
      return { title, visible, cancelled: !tip.classList.contains('on') };
    });
    assert.equal(touch.visible && touch.cancelled, true);
    assert.equal(touch.title, `第 ${await page.locator('#n_yrs').inputValue()} 年 0 个月`);
    const hero = page.locator('#hero');
    const original = await hero.innerText();
    assert.notEqual(original, '—');
    await page.locator('#n_mon').fill('9000');
    assert.equal(await page.locator('#r_mon').inputValue(), '9000');
    assert.notEqual(await hero.innerText(), original);
    await page.reload();
    assert.equal(await page.locator('#n_mon').inputValue(), '9000');
    const frequency = page.getByLabel('定投频率');
    await page.setViewportSize({ width: 1280, height: 900 });
    const rows = await page.locator('#sec-params > .controls > .ctrl').evaluateAll(fields =>
      fields.map(field => field.getBoundingClientRect().top));
    assert.equal(rows.length, 5);
    assert.equal(new Set(rows).size, 1);
    const alignment = await page.locator('#sec-params > .controls .row').evaluateAll(rows =>
      rows.map(row => row.getBoundingClientRect().top));
    assert.equal(new Set(alignment).size, 1);
    const amountBox = page.locator('.contribution-field');
    assert.equal(await amountBox.locator('#n_mon, #s_frequency').count(), 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#n_mon').fill('1092');
    const monthlyHero = await hero.innerText();
    await frequency.selectOption('weekly');
    assert.equal(await page.locator('#n_mon').inputValue(), '252');
    assert.equal(await hero.innerText(), monthlyHero);
    await frequency.selectOption('daily');
    assert.equal(await page.locator('#n_mon').inputValue(), '52');
    assert.equal(await hero.innerText(), monthlyHero);
    await page.locator('#n_mon').fill('100');
    assert.match(await page.locator('#frequency-equivalent').innerText(), /2,100 元.*252/);
    assert.notEqual(await hero.innerText(), monthlyHero);
    await page.locator('#n_mon').fill('52');
    await page.reload();
    assert.equal(await frequency.inputValue(), 'daily');
    assert.equal(await page.locator('#n_mon').inputValue(), '52');
    await page.getByRole('button', { name: '月投 3000，投 10 年' }).click();
    assert.equal(await frequency.inputValue(), 'monthly');
    assert.equal(await page.locator('#n_mon').inputValue(), '3000');
    await page.locator('#b_undo').click();
    assert.equal(await frequency.inputValue(), 'daily');
    assert.equal(await hero.innerText(), monthlyHero);
    assert.equal(await page.locator('#sec-params').evaluate(panel => panel.scrollWidth <= panel.clientWidth), true);
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async url => { window.copiedShareUrl = url; } },
    }));
    await page.locator('#b_share').click();
    const sharedUrl = await page.evaluate(() => window.copiedShareUrl);
    await page.goto(sharedUrl);
    await page.reload();
    assert.equal(await frequency.inputValue(), 'daily');
    assert.equal(await page.locator('#n_mon').inputValue(), '52');
    const chart = page.locator('#chartview');
    const table = page.locator('#tableview');
    await page.locator('#v_table').click();
    assert.equal(await table.isVisible(), true);
    assert.equal(await chart.isVisible(), false);
    assert.ok(await page.locator('#tbody tr').count() > 0);
    const download = page.waitForEvent('download');
    await page.locator('#b_csv').click();
    assert.match((await download).suggestedFilename(), /\.csv$/);
    await page.locator('#v_chart').click();
    assert.equal(await chart.isVisible(), true);
    const hash = '#s=' + encodeURIComponent(JSON.stringify({ v: 2, state: {
      f: { mon: '2500' }, s: { btidx: 'qqq' }, stages: []
    } }));
    await page.goto(url + hash);
    await page.reload();
    assert.equal(await page.locator('#n_mon').inputValue(), '2500');
    assert.equal(await frequency.inputValue(), 'monthly');
    assert.equal(await page.locator('#s_btidx').inputValue(), 'qqq');
    await page.waitForFunction(() => document.getElementById('btgrid').children.length > 0);
    assert.deepEqual(errors, []);
  } finally {
    try { await browser?.close(); } finally {
      await new Promise((resolve, reject) => server.httpServer.close(error => error ? reject(error) : resolve()));
    }
  }
});
