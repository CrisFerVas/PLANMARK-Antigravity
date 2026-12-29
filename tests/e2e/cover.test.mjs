// Portada, «continuar donde lo dejaste» y barra de abajo (nº 271), en teléfono y en PC.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serveApp, launch, newPhone, openApp, loadDemo, settle, until, expectNoErrors } from './helpers.mjs';

let server;
let browser;
before(async () => {
  server = await serveApp();
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const files = (page, pid) => page.evaluate(async (id) => {
  const { db } = await import('/js/core/db.js');
  const p = await db.get('projects', id);
  return { coverId: p.coverId || null, covers: (await db.byProject('files', id)).filter((f) => f.name === 'Portada.jpg').map((f) => f.id) };
}, pid);

for (const desktop of [false, true]) {
  const where = desktop ? 'PC' : 'teléfono';
  test(`inicio: el último proyecto abierto es la portada y se sigue en su último plano (${where})`, async () => {
    const { context, page, errors } = await newPhone(browser, { desktop });
    await openApp(page, server.url);
    const pid = await loadDemo(page);
    const plan = await page.evaluate(async (id) => {
      const { db, createProject } = await import('/js/core/db.js');
      await createProject({ name: 'Obra <b>nueva</b>' }); // más reciente, pero nunca abierta
      return (await db.byProject('sheets', id)).sort((a, b) => a.name.localeCompare(b.name))[1];
    }, pid);
    await page.goto(`${server.url}#/`);
    await page.waitForSelector('.home-cover');
    assert.match(await page.locator('.home-cover').innerText(), /Oficinas Centro Norte[\s\S]*Abrir /);
    assert.match(await page.locator('.project-row').innerText(), /Obra <b>nueva<\/b>/);
    await page.goto(`${server.url}#/p/${pid}/plans/${plan.id}`);
    await page.waitForSelector('.viewer');
    await page.goto(`${server.url}#/`);
    await page.waitForSelector('.home-cover');
    assert.equal((await page.locator('.home-cover .btn-main').innerText()).trim(), `Continuar en ${plan.name}`);
    await page.click('.home-cover .btn-main');
    await page.waitForFunction((id) => location.hash.endsWith(id), plan.id);
    await page.waitForSelector('.viewer');
    // El Panel ofrece ese plano el primero
    await page.goto(`${server.url}#/p/${pid}/dashboard`);
    await page.waitForSelector('.plan-card');
    assert.equal((await page.locator('.plan-card').first().innerText()).trim(), plan.name);
    await page.locator('.urgent-row button').first().click();
    await page.waitForSelector('.drawer-head');
    await expectNoErrors(page, errors);
    await context.close();
  });

  test(`foto de portada: se elige, se cambia borrando la anterior, va en las copias y se quita (${where})`, async () => {
    const { context, page, errors } = await newPhone(browser, { desktop });
    await openApp(page, server.url);
    const pid = await loadDemo(page);
    const photo = Buffer.from(await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 3000;
      c.height = 1500;
      const g = c.getContext('2d');
      g.fillStyle = '#c06020';
      g.fillRect(0, 0, 3000, 1500);
      return c.toDataURL('image/jpeg').split(',')[1];
    }), 'base64');
    const choose = async (selector) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(selector)]);
      await chooser.setFiles({ name: 'obra.jpg', mimeType: 'image/jpeg', buffer: photo });
    };
    await page.goto(`${server.url}#/p/${pid}/settings`);
    await choose('#cover-pick');
    await page.waitForSelector('#cover-remove');
    const one = await files(page, pid);
    assert.deepEqual(one.covers, [one.coverId]);
    // En el Panel se ve la foto, reducida, y su color da la luz ambiental
    await page.goto(`${server.url}#/p/${pid}/dashboard`);
    await page.waitForFunction(() => document.querySelector('.panel-cover .scene-photo img')?.naturalWidth === 2400 && document.querySelector('.lux').style.getPropertyValue('--glow-a'));
    const [r, , b] = (await page.evaluate(() => document.querySelector('.lux').style.getPropertyValue('--glow-a'))).split(' ').map(Number);
    assert.ok(r > b + 60, `luz cálida: ${r} / ${b}`);
    // Desde el menú ⋮ del inicio
    await page.goto(`${server.url}#/`);
    await page.click('.home-cover [data-pmenu]');
    await page.waitForSelector('[data-pm=cover]');
    await page.waitForTimeout(200);
    await choose('[data-pm=cover]');
    await until(page, async ([id, old]) => (await (await import('/js/core/db.js')).db.get('projects', id)).coverId !== old, [pid, one.coverId]);
    await until(page, async ([id, old]) => !(await (await import('/js/core/db.js')).db.get('files', old)) && !!id, [pid, one.coverId]);
    const two = await files(page, pid);
    assert.deepEqual(two.covers, [two.coverId], 'la anterior no se queda ocupando sitio');
    // La copia del proyecto la lleva, con su propio archivo
    const copy = await page.evaluate(async (id) => {
      const { exportProject, importProject, db } = await import('/js/core/db.js');
      const p = await importProject(await exportProject(id));
      return { id: p.coverId, file: (await db.get('files', p.coverId))?.projectId === p.id };
    }, pid);
    assert.ok(copy.file && copy.id !== two.coverId);
    await page.goto(`${server.url}#/p/${pid}/settings`);
    await page.click('#cover-remove');
    await page.waitForSelector('#cover-remove', { state: 'detached' });
    assert.deepEqual(await files(page, pid), { coverId: null, covers: [] });
    await expectNoErrors(page, errors);
    await context.close();
  });
}

test('barra de abajo: Panel, Planos, Tareas y el menú completo en «Más»; no tapa el final ni sale en el plano', async () => {
  const { context, page, errors } = await newPhone(browser);
  await openApp(page, server.url);
  const pid = await loadDemo(page);
  for (const [name, section] of [['Tareas', 'tasks'], ['Panel', 'dashboard'], ['Planos', 'plans']]) {
    await page.click(`.tabbar a:has-text("${name}")`);
    await page.waitForFunction((s) => location.hash.endsWith(`/${s}`) && document.querySelector('.tabbar [aria-current]')?.href.endsWith(`/${s}`), section);
    await settle(page);
    await page.evaluate(() => window.scrollTo(0, 1e6));
    const gap = await page.evaluate(() => document.querySelector('.tabbar').getBoundingClientRect().top
      - Math.max(...[...document.querySelectorAll('#view > *:not(.fab)')].map((e) => e.getBoundingClientRect().bottom)));
    assert.ok(gap >= 0, `${name}: el final queda por encima de la barra (${gap})`);
  }
  await page.click('[data-tab-more]');
  await page.waitForSelector('.nav-open .sidebar .nav-group');
  await page.click('.sidebar .nav-item:has-text("Ajustes")');
  await page.waitForSelector('#project-form');
  await page.focus('#project-form [name=name]');
  assert.equal(await page.locator('.tabbar').isVisible(), false, 'con el teclado abierto no tapa el campo');
  const plan = await page.evaluate(async (id) => (await (await import('/js/core/db.js')).db.byProject('sheets', id))[0].id, pid);
  await page.goto(`${server.url}#/p/${pid}/plans/${plan}`);
  await page.waitForSelector('.viewer');
  assert.equal(await page.locator('.tabbar').count(), 0);
  await expectNoErrors(page, errors);
  await context.close();
});

for (const desktop of [false, true]) test(`vidrio: textos legibles en claro y oscuro, y sin desenfoque en dispositivos justos (${desktop ? 'PC' : 'teléfono'})`, async () => {
  const { context, page, errors } = await newPhone(browser, { desktop });
  await openApp(page, server.url);
  const pid = await loadDemo(page);
  await page.goto(`${server.url}#/p/${pid}/dashboard`);
  await page.waitForSelector('.kpis');
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    await until(page, (t) => document.documentElement.dataset.theme === t, colorScheme);
    // El peor caso: el vidrio sobre lo más oscuro de la foto (tema claro) o sobre lo más claro que deja el oscurecido (tema oscuro)
    const bad = await page.evaluate((dark) => {
      const css = getComputedStyle(document.querySelector('.lux'));
      const rgba = (name) => {
        const probe = Object.assign(document.createElement('i'), { style: `color:${css.getPropertyValue(name)}` });
        document.body.append(probe);
        const v = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
        probe.remove();
        return [v[0], v[1], v[2], v[3] ?? 1];
      };
      const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      const glass = rgba('--glass');
      const below = dark ? [120, 120, 130] : [70, 78, 96];
      const back = [0, 1, 2].map((i) => glass[i] * glass[3] + below[i] * (1 - glass[3]));
      return ['--text', '--muted', '--danger-text'].map((n) => {
        const [x, y] = [lum(rgba(n)), lum(back)].sort((m, k) => k - m);
        return [n, +((x + 0.05) / (y + 0.05)).toFixed(2)];
      }).filter(([, r]) => r < 4.5 && r);
    }, colorScheme === 'dark');
    assert.deepEqual(bad, [], colorScheme);
  }
  const blurred = () => page.evaluate(() => [...document.querySelectorAll('.lux, .lux *')].filter((e) => getComputedStyle(e).backdropFilter !== 'none').map((e) => e.className));
  await page.evaluate(() => { document.documentElement.dataset.perf = '0'; });
  assert.ok((await blurred()).length > 0);
  for (const level of ['1', '2']) {
    await page.evaluate((l) => { document.documentElement.dataset.perf = l; }, level);
    assert.deepEqual(await blurred(), [], `nivel ${level}`);
  }
  await expectNoErrors(page, errors);
  await context.close();
});
