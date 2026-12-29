import { db, createProject, importProject, statusOf, isOverdue, fileUrl } from '../core/db.js';
import { icon } from '../core/icons.js';
import { esc, modal, toast, progressToast, pickFiles, fmtDateTime } from '../core/ui.js';
import { session, roleOf, ROLE_LABELS } from '../core/sync.js';
import { lastBackupAt } from './diagnostics.js';
import { logError } from '../core/errors.js';
import { addSelfToNewProjects } from '../core/profile.js';
import { recentOf } from '../core/recent.js';
import { coverHTML, paintCover } from '../project/cover.js';

const BACKUP_WARN_DAYS = 7;
const NAG_KEY = 'obraplan.backupNagUntil';

/** Aviso en la pantalla de inicio si los datos (solo en este dispositivo) llevan días sin copia. */
function backupWarning(hasProjects) {
  if (session.mode === 'server' || !hasProjects) return '';
  let until = 0;
  try {
    until = Number(localStorage.getItem(NAG_KEY)) || 0;
  } catch {
    /* sin localStorage */
  }
  if (Date.now() < until) return '';
  const last = lastBackupAt();
  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  if (days !== null && days < BACKUP_WARN_DAYS) return '';
  return `
    <div class="card backup-warning" id="backup-warning" role="alert">
      <strong>${days === null ? 'Aún no tienes ninguna copia de seguridad' : `Tu última copia de seguridad es de hace ${days} días`}</strong>
      <p class="small">Tus proyectos, planos y fotos solo están guardados en este dispositivo. Si se pierde o se borran los datos del navegador, no se pueden recuperar.</p>
      <div class="actions">
        <button type="button" class="btn btn-primary btn-sm" id="backup-now">Hacer copia ahora</button>
        <a class="btn btn-sm" href="#/config/copia">Opciones</a>
        <button type="button" class="link small" id="backup-later">Recordar en 3 días</button>
      </div>
    </div>`;
}

const WELCOME_KEY = 'obraplan.welcomed';

/** Bienvenida la primera vez que se abre la app sin proyectos (nº 110). En pruebas automáticas solo si se pide. */
function shouldWelcome() {
  try {
    if (localStorage.getItem(WELCOME_KEY)) return false;
    return !navigator.webdriver || localStorage.getItem('obraplan.welcomeAuto') === '1';
  } catch {
    return false;
  }
}

function welcome(view, openNew) {
  try {
    localStorage.setItem(WELCOME_KEY, String(Date.now()));
  } catch {
    /* sin almacenamiento */
  }
  const { el, close } = modal({
    title: 'Bienvenido a PlanMark',
    sheet: true,
    body: `
      <div class="welcome">
        <img class="welcome-logo" src="icons/icon-192.png" alt="" />
        <h3>Tu obra, en tu bolsillo</h3>
        <p class="muted">Crea un proyecto por obra: dentro tendrás planos, tareas, fotos, partes, panel de avance y modelos 3D.</p>
        <ul class="welcome-points">
          <li><span>${icon('plans', 20)}</span><span><strong>Planos nítidos</strong> con tareas, anotaciones y mediciones encima.</span></li>
          <li><span>${icon('camera', 20)}</span><span><strong>Funciona sin conexión</strong>: en la obra no necesitas internet.</span></li>
          <li><span>${icon('upload', 20)}</span><span><strong>Tus datos se guardan en este dispositivo.</strong> Haz una copia de seguridad de vez en cuando (⚙ › Copia de seguridad).</span></li>
        </ul>
        <div class="welcome-actions">
          <button type="button" class="btn btn-primary" data-w="demo">Ver un proyecto de ejemplo</button>
          <button type="button" class="btn" data-w="new">Crear mi primer proyecto</button>
          <a class="link small" href="#/config/copia" data-w="restore">Tengo una copia de seguridad</a>
        </div>
      </div>`,
  });
  el.querySelector('[data-w=demo]').addEventListener('click', () => {
    close();
    view.querySelector('#demo')?.click();
  });
  el.querySelector('[data-w=new]').addEventListener('click', () => {
    close();
    setTimeout(openNew, 110);
  });
  el.querySelector('[data-w=restore]').addEventListener('click', close);
}

const DAY = 86400000;

const isoDay = (offset = 0) => {
  const d = new Date(Date.now() + offset * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** «hace 3 días», «ayer», «hoy a las 10:40». */
function ago(ts) {
  if (!ts) return '';
  const days = Math.floor((new Date(isoDay()).getTime() - new Date(new Date(ts).toDateString()).getTime()) / DAY);
  const time = new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  if (days <= 0) return `hoy a las ${time}`;
  if (days === 1) return `ayer a las ${time}`;
  if (days < 7) return `hace ${days} días`;
  return fmtDateTime(ts);
}

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export async function renderProjects(view) {
  const [projects, allTasks, sheets] = await Promise.all([db.all('projects'), db.all('tasks'), db.all('sheets')]);
  const tasks = allTasks.filter((t) => !t.trashedAt); // las de la papelera no cuentan (nº 81)
  // Primero el último que se abrió en este dispositivo: es la portada (nº 271)
  const opened = new Map(projects.map((p) => [p.id, recentOf(p.id)]));
  projects.sort((a, b) => opened.get(b.id).at - opened.get(a.id).at || b.updatedAt - a.updatedAt);

  const stats = (pid) => {
    const t = tasks.filter((x) => x.projectId === pid);
    const o = t.filter((x) => statusOf(x.status).open);
    const sh = sheets.filter((x) => x.projectId === pid && !x.trashedAt)
      .sort((a, b) => (a.folder || '').localeCompare(b.folder || '') || a.name.localeCompare(b.name, 'es', { numeric: true }));
    return { total: t.length, open: o.length, overdue: o.filter(isOverdue).length, plans: sh.length, first: sh[0], done: t.length - o.length,
      pct: t.length ? Math.round(((t.length - o.length) / t.length) * 100) : 0, last: opened.get(pid).sheets.map((id) => sh.find((x) => x.id === id)).find(Boolean) };
  };
  const facts = (s) => [count(s.plans, 'plano', 'planos'), s.total ? `${s.open} por hacer` : 'sin tareas', s.overdue ? `<span class="late">${count(s.overdue, 'vencida', 'vencidas')}</span>` : ''].filter(Boolean).join(' · ');
  const role = (p) => (session.mode === 'server' ? ` · ${esc(ROLE_LABELS[roleOf(p.id)].split(' ')[0])}` : '');
  const search = (p) => esc(`${p.name} ${p.code || ''} ${p.address || ''} ${p.client || ''}`.toLowerCase());
  const more = (p) => `<button type="button" class="icon-btn project-more" data-pmenu="${esc(p.id)}" title="Opciones del proyecto" aria-label="Opciones de ${esc(p.name)}">${icon('more')}</button>`;
  const invitesBox = session.mode === 'server' ? '<div id="my-invites"></div>' : '';
  const tutorials = `<a class="btn btn-quiet home-tut" href="#/config/tutoriales">${icon('play', 20)} Tutoriales</a>`;

  const coverCard = (p) => {
    const s = stats(p.id);
    const goTo = s.last || s.first;
    const { at } = opened.get(p.id);
    return `
      <section class="cover home-cover project-card" data-name="${search(p)}">
        ${coverHTML()}
        <a class="cover-link" href="#/p/${esc(p.id)}/dashboard" aria-label="Abrir ${esc(p.name)}"></a>
        <p class="cover-eyebrow">${at ? `Abierto ${esc(ago(at))}` : `Actualizado ${esc(ago(p.updatedAt))}`}${role(p)}</p>
        <h1 class="cover-name ${p.name.length > 26 ? 'long' : ''}">${esc(p.name)}</h1>
        <p class="cover-facts">${facts(s)}</p>
        ${s.total ? `<div class="cover-progress" title="Avance de tareas: ${s.pct} % terminadas"><div class="progress"><span style="width:${s.pct}%"></span></div><strong>${s.pct} %</strong></div>` : ''}
        <div class="cover-actions">
          <a class="btn btn-main" href="#/p/${esc(p.id)}/plans${goTo ? `/${esc(goTo.id)}` : ''}"><span>${s.last ? `Continuar en ${esc(s.last.name)}` : goTo ? `Abrir ${esc(goTo.name)}` : 'Subir planos'}</span>${icon('chevronRight', 20)}</a>
          ${more(p)}
        </div>
      </section>`;
  };
  const row = (p) => {
    const s = stats(p.id);
    return `
          <div class="project-card project-row" data-name="${search(p)}">
            <a class="project-row-link" href="#/p/${esc(p.id)}/dashboard">
              <span class="project-thumb">${s.first ? `<img data-thumb="${esc(s.first.thumbId || s.first.fileId || '')}" alt="" />` : icon('plans', 24)}</span>
              <span class="project-row-text"><strong>${esc(p.name)}</strong><small>${facts(s)}${role(p)}</small></span>
              ${s.total ? `<span class="project-pct">${s.pct} %</span>` : ''}
            </a>
            ${more(p)}
          </div>`;
  };
  const [main, ...others] = projects;

  view.innerHTML = !main ? `
    <div class="home-empty">
      <section class="cover">${coverHTML()}</section>
      ${invitesBox}
      <div class="empty glass">
        <h1>Aún no tienes proyectos</h1>
        <p class="muted">Crea tu primer proyecto o carga uno de ejemplo para explorar la aplicación.</p>
        <button class="btn btn-main" id="new">${icon('plus', 20)} Nuevo proyecto</button>
        <button class="btn" id="demo">Cargar proyecto de ejemplo</button>
        <div class="home-more">
          ${tutorials}
          <button class="btn btn-quiet" id="import">${icon('download', 20)} Importar una copia</button>
        </div>
      </div>
    </div>` : `
    <div class="home-grid">
      ${coverCard(main)}
      <div class="home-side">
        ${invitesBox}
        ${projects.length > 3 ? `<label class="home-search glass">${icon('search', 20)}<input type="search" id="project-search" placeholder="Buscar un proyecto" aria-label="Buscar proyectos" /></label>` : ''}
        ${others.length ? `<div class="project-rows glass" aria-label="Otros proyectos">${others.map(row).join('')}</div>` : ''}
        ${backupWarning(true)}
        <div class="home-more">
          <button type="button" class="btn btn-quiet" id="new">${icon('plus', 20)} Nuevo proyecto</button>
          <button type="button" class="btn btn-quiet" id="import" title="Importar un proyecto o una copia (.zip, .pdf o .json)">${icon('download', 20)} Importar</button>
          ${tutorials}
          ${projects.some((p) => p.sample === 'torre3d') ? '' : `<button type="button" class="btn btn-quiet" id="demo">${icon('folder', 20)} Ver un ejemplo</button>`}
        </div>
      </div>
    </div>`;

  const scene = view.querySelector('.scene');
  if (main) {
    const s = stats(main.id);
    paintCover(scene, main, s.last || s.first);
  } else paintCover(scene, { sample: 'torre3d' });

  const invites = view.querySelector('#my-invites');
  if (invites) import('../project/invites.js').then((m) => m.mountMyInvites(invites)).catch(logError('Invitaciones'));

  view.querySelectorAll('img[data-thumb]').forEach(async (img) => {
    const url = await fileUrl(img.dataset.thumb).catch(() => '');
    if (url) img.src = url;
    else img.remove();
  });
  view.querySelector('#project-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    view.querySelectorAll('.project-card').forEach((c) => (c.hidden = !!q && !c.dataset.name.includes(q)));
    view.closest('.lux')?.classList.toggle('no-cover', !!view.querySelector('.home-cover[hidden]'));
  });

  view.querySelector('#backup-now')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const { doDeviceBackup } = await import('../backup/backupui.js');
    if (await doDeviceBackup()) view.querySelector('#backup-warning')?.remove();
    else e.target.disabled = false;
  });
  view.querySelector('#backup-later')?.addEventListener('click', () => {
    try {
      localStorage.setItem(NAG_KEY, String(Date.now() + 3 * 86400000));
    } catch {
      /* sin localStorage */
    }
    view.querySelector('#backup-warning')?.remove();
  });

  const openNew = () => projectForm();
  view.querySelector('#new')?.addEventListener('click', openNew);
  view.querySelector('#demo')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const pt = progressToast('Proyecto de ejemplo', 'Generando el edificio');
    try {
      const { createDemoProject } = await import('../project/modeldemo.js');
      const p = await createDemoProject((msg, f) => pt.update(msg, f));
      pt.done('Proyecto creado');
      if (btn.isConnected) location.hash = `#/p/${p.id}/plans`;
    } catch (err) {
      logError('Proyecto de ejemplo')(err);
      pt.fail(err.message || 'No se pudo crear');
      btn.disabled = false;
    }
  });
  if (!projects.length && shouldWelcome()) welcome(view, openNew);
  // ⋮ de cada proyecto (nº 116): ajustes, copia del proyecto y eliminar (sin abrir el proyecto)
  view.querySelectorAll('[data-pmenu]').forEach((b) =>
    b.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const p = projects.find((x) => x.id === b.dataset.pmenu);
      const { projectMenu } = await import('../project/projectactions.js');
      projectMenu(p, { onDeleted: () => renderProjects(view), onChanged: () => renderProjects(view) });
    })
  );
  view.querySelector('#import')?.addEventListener('click', async () => {
    // Sin filtro por tipo (nº 238): Android pone en gris los archivos cuyo tipo no reconoce, y la copia para compartir es un PDF (o varios)
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    const [file] = files;
    // Copia de la app (.zip, PDF o sus partes): se restaura igual que en ⚙ › Copia de seguridad. Se mira el contenido, no el nombre
    if ((await file.slice(0, 1).text().catch(() => '')) !== '{') {
      const pt = progressToast('Restaurando la copia', files.length === 1 ? file.name : `${files.length} archivos`);
      try {
        const { restoreFromZips } = await import('../backup/devicebackup.js');
        const r = await restoreFromZips(files, (m, f) => pt.update(m, f));
        pt.done(`${r.projects} proyecto${r.projects === 1 ? '' : 's'} y ${r.files} archivos`, 'Copia restaurada');
        renderProjects(view);
      } catch (err) {
        if (!err.expected) logError('Importar copia')(err);
        pt.fail(err.message || 'No se pudo leer la copia', 'No se pudo restaurar');
      }
      return;
    }
    try {
      const p = await importProject(JSON.parse(await file.text()));
      toast('Proyecto importado');
      location.hash = `#/p/${p.id}/plans`;
    } catch (err) {
      toast(err.message || 'No se pudo importar', 'error');
    }
  });
}

function projectForm() {
  modal({
    title: 'Nuevo proyecto',
    body: `
      <label class="field"><span>Nombre del proyecto *</span><input name="name" required placeholder="Ej. Edificio Residencial Las Palmas" /></label>
      <div class="row2">
        <label class="field"><span>Código</span><input name="code" placeholder="Ej. LP-2026" /></label>
        <label class="field"><span>Cliente</span><input name="client" /></label>
      </div>
      <label class="field"><span>Dirección</span><input name="address" /></label>`,
    submitLabel: 'Crear proyecto',
    onSubmit: async (v) => {
      const p = await createProject(v);
      await addSelfToNewProjects().catch(() => {}); // entra en el Equipo con los datos de su Perfil
      location.hash = `#/p/${p.id}/plans`;
    },
  });
}
