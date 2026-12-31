import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../app.js';

let server, base, dataDir;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'obraplan-phase1-'));
  server = createApp({ dataDir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, url, { token, body, headers = {}, raw } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const type = res.headers.get('content-type') || '';
  return { status: res.status, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

const register = async (email, name = email.split('@')[0]) =>
  (await call('POST', '/api/register', { body: { email, name, password: 'contraseña-segura' } })).body;
const sync = (token, changes = [], cursors = {}) => call('POST', '/api/sync', { token, body: { changes, cursors } });
const put = (store, id, projectId, data, rev = Date.now()) => ({ store, id, projectId, op: 'put', rev, data: { id, projectId, ...data } });

test('subida reanudable por bloques (/api/files/:id/part) con verificación de offset y descarga exacta', async () => {
  const ana = await register('ana-chunk@obra.pe', 'Ana');
  const pid = 'proj-chunk-1';
  const fid = 'file-chunk-1';
  const payload = crypto.randomBytes(300 * 1024); // 300 KB en 3 bloques
  const chunk1 = payload.subarray(0, 100 * 1024);
  const chunk2 = payload.subarray(100 * 1024, 220 * 1024);
  const chunk3 = payload.subarray(220 * 1024);

  assert.equal((await sync(ana.token, [
    put('projects', pid, pid, { name: 'Obra Bloques' }),
    put('files', fid, pid, { name: 'plano.pdf', type: 'application/pdf', size: payload.length }),
  ])).status, 200);

  // Offset inicial es 0
  const init = await call('GET', `/api/files/${fid}/part`, { token: ana.token, headers: { 'X-Project-Id': pid } });
  assert.equal(init.status, 200);
  assert.equal(init.body.offset, 0);

  // Bloque 1
  const r1 = await call('PATCH', `/api/files/${fid}/part`, {
    token: ana.token,
    raw: chunk1,
    headers: { 'X-Project-Id': pid, 'X-Upload-Offset': '0', 'X-Upload-Total': String(payload.length) },
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.complete, false);
  assert.equal(r1.body.offset, chunk1.length);

  // Desfase de offset (simula reintento duplicado tras corte de red): responde 409 con el offset actual
  const mismatch = await call('PATCH', `/api/files/${fid}/part`, {
    token: ana.token,
    raw: chunk1,
    headers: { 'X-Project-Id': pid, 'X-Upload-Offset': '0', 'X-Upload-Total': String(payload.length) },
  });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.body.offset, chunk1.length);

  // Reanudar con bloque 2 y bloque 3
  const r2 = await call('PATCH', `/api/files/${fid}/part`, {
    token: ana.token,
    raw: chunk2,
    headers: { 'X-Project-Id': pid, 'X-Upload-Offset': String(chunk1.length), 'X-Upload-Total': String(payload.length) },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.complete, false);
  assert.equal(r2.body.offset, chunk1.length + chunk2.length);

  const r3 = await call('PATCH', `/api/files/${fid}/part`, {
    token: ana.token,
    raw: chunk3,
    headers: { 'X-Project-Id': pid, 'X-Upload-Offset': String(chunk1.length + chunk2.length), 'X-Upload-Total': String(payload.length) },
  });
  assert.equal(r3.status, 200);
  assert.equal(r3.body.complete, true);
  assert.equal(r3.body.size, payload.length);

  // El archivo final se descarga idéntico byte a byte
  const down = await call('GET', `/api/files/${fid}`, { token: ana.token });
  assert.equal(down.status, 200);
  assert.equal(Buffer.compare(down.body, payload), 0);
});

test('metrados sin conexión: fusiona avances simultáneos sin pérdida y respeta desmarcado intencional', async () => {
  const ana = await register('ana-run@obra.pe', 'Ana');
  const ben = await register('ben-run@obra.pe', 'Ben');
  const pid = 'proj-run-1';
  const rid = 'run-1';
  const pts = [[0.1, 0.2], [0.9, 0.2]];

  // Ana crea proyecto y recorrido base, e invita a Ben como miembro
  await sync(ana.token, [
    put('projects', pid, pid, { name: 'Obra Metrados' }, 100),
    put('markups', rid, pid, { type: 'run', sheetId: 's1', itemId: 'i1', points: pts, done: [] }, 100),
  ]);
  const inv = await call('POST', `/api/projects/${pid}/access`, { token: ana.token, body: { email: 'ben-run@obra.pe', role: 'miembro' } });
  await call('POST', `/api/invite/${inv.body.token}/accept`, { token: ben.token });

  // Ambos sincronizan al mismo punto inicial (cursor c0)
  const sAna0 = await sync(ana.token, [], {});
  const sBen0 = await sync(ben.token, [], {});
  const c0Ana = sAna0.body.cursors;
  const c0Ben = sBen0.body.cursors;

  // Sin conexión: Ben pinta [0.4, 0.8] y Ana pinta [0.0, 0.4]
  const sBen1 = await sync(ben.token, [
    put('markups', rid, pid, { type: 'run', sheetId: 's1', itemId: 'i1', points: pts, done: [{ a: 0.4, b: 0.8, at: 200, by: 'Ben' }] }, 200),
  ], c0Ben);
  assert.equal(sBen1.status, 200);

  // Ana sincroniza después con su cursor antiguo c0Ana → el servidor detecta concurrencia y fusiona ambos tramos
  const sAna1 = await sync(ana.token, [
    put('markups', rid, pid, { type: 'run', sheetId: 's1', itemId: 'i1', points: pts, done: [{ a: 0.0, b: 0.4, at: 210, by: 'Ana' }] }, 210),
  ], c0Ana);
  assert.equal(sAna1.status, 200);
  const merged = sAna1.body.changes.find((c) => c.id === rid)?.data;
  assert.ok(merged, 'debe devolver el recorrido fusionado');
  const totalMerged = merged.done.reduce((s, d) => s + (d.b - d.a), 0);
  assert.ok(Math.abs(totalMerged - 0.8) < 1e-3, `esperaba 0.8 ejecutado, obtuvo ${totalMerged}: ${JSON.stringify(merged.done)}`);
  assert.ok(merged.done.some((d) => d.by === 'Ana') && merged.done.some((d) => d.by === 'Ben'));

  // Ahora Ana YA vio la versión fusionada (usa c1Ana) y quita intencionalmente el tramo de Ben
  const c1Ana = sAna1.body.cursors;
  const sAna2 = await sync(ana.token, [
    put('markups', rid, pid, { type: 'run', sheetId: 's1', itemId: 'i1', points: pts, done: [{ a: 0.0, b: 0.4, at: 210, by: 'Ana' }] }, 300),
  ], c1Ana);
  assert.equal(sAna2.status, 200);

  // Ben sincroniza y debe recibir solo [0.0, 0.4] (sin resucitar el tramo quitado)
  const sBen2 = await sync(ben.token, [], sBen1.body.cursors);
  const afterUnpaint = sBen2.body.changes.find((c) => c.id === rid)?.data;
  assert.ok(afterUnpaint);
  assert.equal(afterUnpaint.done.length, 1);
  assert.equal(afterUnpaint.done[0].a, 0);
  assert.equal(afterUnpaint.done[0].b, 0.4);
});
