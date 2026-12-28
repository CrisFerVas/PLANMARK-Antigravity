// Menú del proyecto por grupos (nº 270): plegar (se recuerda), cambiar de proyecto desde el nombre y sección actual siempre a la vista.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serveApp, launch, newPhone, openApp, settle, expectNoErrors } from './helpers.mjs';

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

for (const desktop of [false, true]) {
  test(`menú del proyecto: grupos que se pliegan y cambio de proyecto (${desktop ? 'PC' : 'teléfono'})`, async () => {
    const { context, page, errors } = await newPhone(browser, { desktop });
    await openApp(page, server.url);
    const [a, b] = await page.evaluate(async () => {
      const { createProject, createTask } = await import('/js/core/db.js');
      const p = await createProject({ name: 'Obra Uno' });
      const q = await createProject({ name: 'Obra <b>Dos</b>' });
      await createTask(p, { title: 'Vencida', dueDate: '2020-01-01' });
      return [p.id, q.id];
    });
    const menu = async () => {
      await settle(page);
      if (!desktop) await page.click('[data-drawer]');
      await page.waitForSelector('.sidebar .nav-group');
    };
    const item = (name) => page.locator('.sidebar .nav-group .nav-item', { hasText: name }).first();
    await page.goto(`${server.url}#/p/${a}/equipment`);
    await page.waitForSelector('.shell');
    await menu();
    assert.deepEqual(await page.locator('.sidebar .nav-title span').allTextContents(), ['Trabajo en obra', 'Instalaciones', 'Gestión del proyecto', 'Tareas']);
    assert.equal(await page.locator('.sidebar .nav-count.late').innerText(), '1', 'vencidas destacadas');
    assert.equal(await page.locator('.sidebar [aria-current="page"]').innerText(), 'Equipos');

    // Plegado: solo queda la sección actual, y se recuerda al recargar
    await page.click('[data-nav-group="systems"]');
    await page.click('[data-nav-group="manage"]');
    const folded = async () => {
      assert.equal(await page.getAttribute('[data-nav-group="manage"]', 'aria-expanded'), 'false');
      assert.ok(await item('Equipos').isVisible(), 'la sección actual sigue a la vista');
      assert.equal(await item('Tableros').isVisible(), false);
      assert.equal(await item('Personas').isVisible(), false);
      assert.ok(await item('Planos').isVisible());
    };
    await folded();
    await page.reload();
    await page.waitForSelector('.shell');
    await menu();
    await folded();
    await page.click('[data-nav-group="manage"]');
    await item('Personas').click();
    await page.waitForFunction(() => document.querySelector('#view h1')?.textContent === 'Personas');

    // Pasar a otro proyecto desde el nombre, a la misma sección
    await menu();
    await page.click('[data-projects]');
    const other = page.locator('.project-list .nav-item', { hasText: 'Obra <b>Dos</b>' });
    await other.waitFor();
    assert.equal(await page.locator('.project-list .nav-item', { hasText: 'Obra Uno' }).count(), 0, 'el actual no se repite');
    await other.click();
    await page.waitForFunction((id) => location.hash === `#/p/${id}/team`, b);
    await page.waitForFunction(() => document.querySelector('.project-switch strong')?.textContent === 'Obra <b>Dos</b>');
    await expectNoErrors(page, errors);
    await context.close();
  });
}
