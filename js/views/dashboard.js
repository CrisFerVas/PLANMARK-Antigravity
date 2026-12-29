import { STATUSES, statusOf, isOverdue, todayISO, dayISO, fileUrl } from '../core/db.js';
import { esc, avatar, fmtDate } from '../core/ui.js';
import { icon } from '../core/icons.js';
import { recentOf } from '../core/recent.js';
import { coverHTML, paintCover } from '../project/cover.js';
import { openTaskDrawer, newTaskForm } from './taskDetail.js';
import { renderProgressChart } from '../project/progresschart.js';

function bars(rows, total) {
  if (!rows.length) return '<p class="muted small">Sin datos</p>';
  const max = Math.max(...rows.map((r) => r.value), 1);
  return `<div class="bars">${rows.map((r) => `
    <div class="bar-row">
      <span class="bar-label" title="${esc(r.label)}">${r.icon || ''}${esc(r.label)}</span>
      <span class="bar-track"><span class="bar-fill" style="width:${(r.value / max) * 100}%;background:${r.color || 'var(--accent)'}"></span></span>
      <span class="bar-value">${r.value}${total ? ` <span class="muted">(${Math.round((r.value / total) * 100)}%)</span>` : ''}</span>
    </div>`).join('')}</div>`;
}

export function renderDashboard(view, ctx) {
  const { tasks, project } = ctx;
  const open = tasks.filter((t) => statusOf(t.status).open);
  const overdue = open.filter(isOverdue);
  const weekAgo = Date.now() - 7 * 86400000;
  const done = tasks.length - open.length;
  const closedWeek = tasks.filter((t) => !statusOf(t.status).open && (t.completedAt || 0) >= weekAgo);
  const today = todayISO();
  const in7 = dayISO(Date.now() + 7 * 86400000);
  // Lo urgente (nº 271): lo vencido y lo que vence en 7 días, lo más atrasado primero
  const urgent = open.filter((t) => t.dueDate && t.dueDate <= in7).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  // Los últimos planos abiertos aquí y, si faltan, los últimos que se subieron
  const recent = recentOf(project.id).sheets.map((id) => ctx.sheet(id)).filter(Boolean);
  const lastSheets = [...new Set([...recent, ...[...ctx.sheets].sort((a, b) => (b.uploadedAt || 0) - (a.uploadedAt || 0))])].slice(0, 4);
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  const byStatus = STATUSES.map((s) => ({ label: s.label, value: tasks.filter((t) => t.status === s.id).length, color: s.color }));
  const catCount = {};
  open.forEach((t) => (catCount[t.category] = (catCount[t.category] || 0) + 1));
  const byCat = Object.entries(catCount).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
  const byAssignee = [...ctx.members.map((m) => ({ label: m.name, value: open.filter((t) => t.assigneeId === m.id).length })),
    { label: 'Sin asignar', value: open.filter((t) => !ctx.member(t.assigneeId)).length, color: 'var(--muted)' }]
    .filter((r) => r.value > 0).sort((a, b) => b.value - a.value);

  const taskRow = (t, date = t.dueDate) => `
    <li class="mini-task" data-task="${t.id}">
      <span class="dot" style="background:${statusOf(t.status).color}"></span>
      <span class="mini-task-title">#${t.number} ${esc(t.title)}</span>
      <span class="muted small ${date === t.dueDate && isOverdue(t) ? 'text-danger' : ''}">${esc(fmtDate(date))}</span>
      ${avatar(ctx.member(t.assigneeId))}
    </li>`;

  // Avance de tareas (nº 75): general y de esta semana. «De esta semana» = las que vencen esta semana (lunes a domingo)
  // o se cerraron esta semana; cerradas = las de ese grupo que ya no están abiertas.
  const monday = new Date();
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const mondayISO = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  const sundayISO = `${sunday.getFullYear()}-${String(sunday.getMonth() + 1).padStart(2, '0')}-${String(sunday.getDate()).padStart(2, '0')}`;
  const closedThisWeek = (t) => !statusOf(t.status).open && (t.completedAt || 0) >= monday.getTime();
  const weekTasks = tasks.filter((t) => (t.dueDate && t.dueDate >= mondayISO && t.dueDate <= sundayISO) || closedThisWeek(t));
  const weekClosed = weekTasks.filter((t) => !statusOf(t.status).open).length;
  const weekPct = weekTasks.length ? Math.round((weekClosed / weekTasks.length) * 100) : 0;
  const fmtShort = (d) => d.toLocaleDateString('es', { day: 'numeric', month: 'short' });

  // Tarjetas de resumen: al tocarlas se despliega su detalle debajo (antes eran tarjetas sueltas del panel)
  const tasksLink = (q, label) => `<a class="btn btn-sm kpi-more" href="#/p/${project.id}/tasks?${q}">${label} ›</a>`;
  const list = (arr, empty, date) => (arr.length ? `<ul class="mini-list">${arr.slice(0, 10).map((t) => taskRow(t, date?.(t))).join('')}</ul>` : `<p class="muted small">${empty}</p>`);
  const openSheets = ctx.sheets
    .map((sh) => ({ sh, n: open.filter((t) => t.sheetId === sh.id).length }))
    .filter((r) => r.n)
    .sort((a, b) => b.n - a.n);
  const DETAILS = {
    total: () => `<h3>Tareas por estado</h3>${bars(byStatus, tasks.length)}${tasksLink('status=all', 'Ver todas las tareas')}`,
    open: () => `<div class="kpi-cols"><div><h3>Por responsable</h3>${bars(byAssignee)}</div><div><h3>Por categoría</h3>${bars(byCat)}</div>${openSheets.length ? `<div><h3>Por plano</h3>${bars(openSheets.slice(0, 8).map(({ sh, n }) => ({ label: sh.name, value: n })))}</div>` : ''}</div>${tasksLink('status=open', 'Ver las abiertas')}`,
    overdue: () => `<h3>Vencidas <span class="pill pill-danger">${overdue.length}</span></h3>${list(overdue, 'Nada vencido')}${overdue.length ? tasksLink('overdue=1', 'Ver todas las vencidas') : ''}`,
    closed: () => `<h3>Cerradas en los últimos 7 días</h3>${list(closedWeek.sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)), 'Ninguna tarea cerrada en los últimos 7 días.', (t) => dayISO(t.completedAt))}`,
  };
  const kpi = (id, value, label, extra = '', more = '') => `
      <button type="button" class="kpi kpi-btn glass ${extra}" data-kpi="${id}" aria-expanded="false" aria-controls="kpi-detail">
        <span class="kpi-value">${value}</span><span class="kpi-label">${label}</span>${more}
      </button>`;
  const urgentRow = (t) => {
    const late = isOverdue(t);
    return `
          <li class="urgent-row" data-task="${esc(t.id)}">
            <button type="button">
              <span class="dot" style="background:${statusOf(t.status).color}"></span>
              <span class="urgent-text"><strong>${esc(t.title)}</strong><small>N.º ${t.number} · ${esc(ctx.sheet(t.sheetId)?.name || t.category || 'Sin plano')}</small></span>
              <span class="urgent-date ${late ? 'late' : ''}">${late ? 'Venció' : t.dueDate === today ? 'Hoy' : esc(fmtDate(t.dueDate).replace(/ \d{4}$/, ''))}</span>
            </button>
          </li>`;
  };
  const people = ctx.members.length;
  const facts = [`${ctx.sheets.length} ${ctx.sheets.length === 1 ? 'plano' : 'planos'}`, people ? `${people} ${people === 1 ? 'persona' : 'personas'}` : '', project.address && esc(project.address), project.client && `Cliente: ${esc(project.client)}`].filter(Boolean);

  view.innerHTML = `
    <section class="cover panel-cover">
      ${coverHTML()}
      <div class="cover-text">
        <h1 class="cover-name ${project.name.length > 26 ? 'long' : ''}">${esc(project.name)}</h1>
        <p class="cover-facts">${facts.join(' · ')}</p>
      </div>
      <button class="btn btn-main write" id="new-task">${icon('plus', 20)} Nueva tarea</button>
    </section>

    <div class="kpis">
      ${kpi('total', `${pct} %`, 'Avance', 'kpi-wide', `<span class="progress"><span style="width:${pct}%"></span></span>`)}
      ${kpi('open', open.length, 'Por hacer')}
      ${kpi('overdue', overdue.length, overdue.length === 1 ? 'Vencida' : 'Vencidas', overdue.length ? 'kpi-danger' : '')}
      ${kpi('closed', done, done === 1 ? 'Terminada' : 'Terminadas')}
    </div>
    <section class="card kpi-detail hidden" id="kpi-detail" aria-live="polite"></section>

    <div class="panel-main">
      <section class="card panel-list">
        <div class="panel-head"><h2>Lo urgente</h2>${urgent.length ? `<a href="#/p/${project.id}/tasks?status=open">Ver todas</a>` : ''}</div>
        ${urgent.length ? `<ul class="urgent">${urgent.slice(0, 5).map(urgentRow).join('')}</ul>` : `<p class="muted panel-none">${open.length ? 'Nada vence en los próximos 7 días.' : 'No hay tareas por hacer.'}</p>`}
      </section>
      <section class="panel-plans">
        <div class="panel-head"><h2>Últimos planos</h2>${ctx.sheets.length ? `<a href="#/p/${project.id}/plans">Ver todos</a>` : ''}</div>
        ${lastSheets.length ? `<div class="plan-cards">${lastSheets.map((s) => `
          <a class="card plan-card" href="#/p/${project.id}/plans/${esc(s.id)}"><span class="plan-thumb"><img data-thumb="${esc(s.thumbId || s.fileId || '')}" alt="" /></span><strong>${esc(s.name)}</strong></a>`).join('')}</div>`
    : `<div class="card"><p class="muted">Este proyecto aún no tiene planos.</p><a class="btn write" href="#/p/${project.id}/plans">Subir planos</a></div>`}
      </section>
    </div>

    <div class="card progress-card">
      <h3>Avance de tareas</h3>
      <div class="progress-row">
        <div class="row-between"><span>Esta semana <span class="muted small">(${fmtShort(monday)} – ${fmtShort(sunday)})</span></span><span><strong>${weekPct} %</strong> <span class="muted small">· ${weekClosed} de ${weekTasks.length}</span></span></div>
        <div class="progress progress-week"><span style="width:${weekPct}%"></span></div>
        <p class="muted small progress-note">${weekTasks.length ? 'Tareas que vencen esta semana o que se cerraron esta semana' : 'Ninguna tarea vence ni se ha cerrado esta semana'}</p>
      </div>
      <div class="progress-row">
        <div class="row-between"><span>General</span><span><strong>${pct} %</strong> <span class="muted small">· ${tasks.length - open.length} de ${tasks.length}</span></span></div>
        <div class="progress"><span style="width:${pct}%"></span></div>
      </div>
    </div>

    <div class="grid dash-grid">
      <section class="card">
        <h3>Actividad reciente</h3>
        <ul class="activity">${tasks
          .flatMap((t) => t.activity.map((a) => ({ ...a, task: t })))
          .sort((a, b) => b.at - a.at)
          .slice(0, 8)
          .map((a) => `<li data-task="${a.task.id}"><span class="muted small">${new Date(a.at).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span> <strong>#${a.task.number}</strong> ${esc(a.text)}${a.by ? ` <span class="muted">· ${esc(a.by)}</span>` : ''}</li>`)
          .join('') || '<li class="muted small">Sin actividad</li>'}</ul>
      </section>
    </div>
    <section class="card viz-card" id="progress-chart" aria-label="Gráfico de avance de tareas"></section>`;

  const detail = view.querySelector('#kpi-detail');
  const openKpi = (id) => {
    view.querySelectorAll('[data-kpi]').forEach((b) => {
      const on = b.dataset.kpi === id;
      b.classList.toggle('kpi-open', on);
      b.setAttribute('aria-expanded', String(on));
    });
    if (!id) {
      detail.classList.add('hidden');
      detail.innerHTML = '';
      return;
    }
    detail.innerHTML = DETAILS[id]();
    detail.classList.remove('hidden');
    detail.classList.remove('kpi-detail-in');
    void detail.offsetWidth;
    detail.classList.add('kpi-detail-in');
    detail.querySelectorAll('[data-task]').forEach((el) => el.addEventListener('click', () => openTaskDrawer(ctx, el.dataset.task)));
    try { sessionStorage.setItem(`obraplan.dashKpi.${project.id}`, id); } catch { /* sin almacenamiento */ }
  };
  view.querySelectorAll('[data-kpi]').forEach((b) => b.addEventListener('click', () => {
    const id = b.classList.contains('kpi-open') ? null : b.dataset.kpi;
    openKpi(id);
    if (!id) try { sessionStorage.removeItem(`obraplan.dashKpi.${project.id}`); } catch { /* sin almacenamiento */ }
  }));
  // Al volver al Panel en la misma sesión, sigue abierto el que se dejó abierto
  let last = null;
  try { last = sessionStorage.getItem(`obraplan.dashKpi.${project.id}`); } catch { /* sin almacenamiento */ }
  if (last && DETAILS[last]) openKpi(last);
  paintCover(view.querySelector('.scene'), project, lastSheets[0]);
  view.querySelectorAll('img[data-thumb]').forEach(async (img) => {
    const url = await fileUrl(img.dataset.thumb).catch(() => '');
    if (url) img.src = url;
    else img.remove();
  });
  renderProgressChart(view.querySelector('#progress-chart'), tasks);

  view.querySelectorAll(':is(.dash-grid, .urgent) [data-task]').forEach((el) => el.addEventListener('click', () => openTaskDrawer(ctx, el.dataset.task)));
  view.querySelector('#new-task').addEventListener('click', () => newTaskForm(ctx));
}
