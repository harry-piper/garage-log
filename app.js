'use strict';
let db;
const view = document.getElementById('view'), bar = document.getElementById('bar');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- storage ---------- */
function openDb() {
  return new Promise((ok, no) => {
    const r = indexedDB.open('garage-log', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('jobs', { keyPath: 'id' });
      r.result.createObjectStore('steps', { keyPath: 'id' }).createIndex('jobId', 'jobId');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
function tx(stores, mode, work) {
  return new Promise((ok, no) => {
    const t = db.transaction(stores, mode);
    const req = work(t);
    t.oncomplete = () => ok(req && req.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const get = (s, id) => tx(s, 'readonly', t => t.objectStore(s).get(id));
const all = s => tx(s, 'readonly', t => t.objectStore(s).getAll());
const put = (s, v) => tx(s, 'readwrite', t => { t.objectStore(s).put(v); });
const del = (s, id) => tx(s, 'readwrite', t => { t.objectStore(s).delete(id); });
const stepsFor = async jobId =>
  (await tx('steps', 'readonly', t => t.objectStore('steps').index('jobId').getAll(jobId)))
    .sort((a, b) => a.order - b.order);
const save = step => put('steps', step).catch(() => alert('Could not save. Your phone may be low on storage.'));

/* ---------- page building (text is never treated as HTML) ---------- */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(k => k !== null && k !== false && k !== undefined));
  return el;
}
const button = (text, onclick, cls = '') => h('button', { type: 'button', className: cls, onclick }, text);
function header(title, back) {
  bar.replaceChildren(...[back !== undefined && button('‹ Back', () => go(back)), h('h1', {}, title)].filter(Boolean));
}
function field(label, obj, key, onchange, opts = {}) {
  const el = h(opts.area ? 'textarea' : 'input', { value: obj[key] || '', placeholder: opts.hint || '' });
  if (!opts.area) el.type = 'text';
  el.addEventListener('input', () => { obj[key] = el.value; onchange(); });
  return h('div', {}, h('label', {}, label, el));
}
function tick(label, checked, onchange) {
  const box = h('input', { type: 'checkbox', checked });
  box.addEventListener('change', () => onchange(box.checked));
  return h('label', { className: 'check' }, box, label);
}

/* ---------- routing ---------- */
function go(hash) { if (location.hash.slice(1) === hash) render(); else location.hash = hash; }
async function render() {
  const [page, id, tab] = location.hash.slice(1).split('/');
  if (page === 'job') await showJob(id, tab || 'steps');
  else if (page === 'step') await showStep(id);
  else await showHome();
}
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

/* ---------- home ---------- */
async function showHome() {
  const jobs = (await all('jobs')).sort((a, b) => b.created - a.created);
  const steps = await all('steps');
  header('Garage Log');
  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => restore(file.files[0]) });
  view.replaceChildren(
    button('+ New job', newJob, 'primary wide'),
    ...jobs.map(j => {
      const mine = steps.filter(s => s.jobId === j.id);
      return h('div', { className: 'card tap', onclick: () => go('job/' + j.id) },
        h('div', { className: 'grow' }, h('strong', {}, j.name),
          h('div', { className: 'soft' }, `${new Date(j.created).toLocaleDateString('en-GB')} · ${mine.filter(s => s.refitted).length} of ${mine.length} refitted`)));
    }),
    jobs.length ? '' : h('p', { className: 'soft' }, 'No jobs yet. Tap “New job” before you undo the first bolt.'),
    h('div', { className: 'row' }, button('Back up', backup), button('Restore', () => file.click())),
    file
  );
}
async function newJob() {
  const name = (prompt('Name this job, e.g. “Front brakes, nearside”') || '').trim();
  if (!name) return;
  const job = { id: uid(), name, created: Date.now() };
  await put('jobs', job);
  go('job/' + job.id);
}

/* ---------- job ---------- */
async function showJob(id, tab) {
  const job = await get('jobs', id);
  if (!job) return go('');
  const steps = await stepsFor(id);
  steps.forEach((s, i) => s.number = i + 1);
  header(job.name, '');
  const tabs = h('div', { className: 'row tabs' },
    [['steps', 'Strip down'], ['refit', 'Refit'], ['shop', 'To buy']].map(([key, text]) => {
      const b = button(text, () => location.replace('#job/' + id + '/' + key));
      b.setAttribute('aria-pressed', tab === key);
      return b;
    }));
  let body;
  if (tab === 'refit') body = refitList(steps);
  else if (tab === 'shop') body = shopList(steps);
  else body = [
    button('+ Add step', () => addStep(job, steps), 'primary wide'),
    ...steps.map(s => stepCard(s)),
    h('div', { className: 'row' }, button('Rename job', async () => {
      const name = (prompt('Job name', job.name) || '').trim();
      if (name) { job.name = name; await put('jobs', job); render(); }
    }), button('Delete job', async () => {
      if (!confirm(`Delete “${job.name}” and all its photos?`)) return;
      for (const s of steps) await del('steps', s.id);
      await del('jobs', id);
      go('');
    }, 'danger'))
  ];
  view.replaceChildren(tabs, ...body);
}
function stepCard(s) {
  return h('div', { className: 'card tap', onclick: () => go('step/' + s.id) },
    s.photos[0] ? h('img', { src: s.photos[0], alt: '' }) : null,
    h('div', { className: 'grow' }, h('strong', {}, `${s.number}. ${s.title || 'Untitled step'}`),
      h('div', { className: 'soft' }, `${s.parts.length} part(s)` + (s.bag ? ` · Bag ${s.bag}` : ''))));
}
async function addStep(job, steps) {
  const order = steps.length ? steps[steps.length - 1].order + 1 : 1;
  const step = { id: uid(), jobId: job.id, order, title: '', notes: '', bag: String(steps.length + 1), photos: [], parts: [], refitted: false };
  await put('steps', step);
  go('step/' + step.id);
}
function refitList(steps) {
  if (!steps.length) return [h('p', { className: 'soft' }, 'Add strip down steps first.')];
  const left = steps.filter(s => !s.refitted).length;
  return [
    h('p', { className: 'soft' }, left ? `${left} to go. Last off is first on.` : 'All steps refitted. Check for spare fixings before you drive.'),
    ...[...steps].reverse().map(s => h('div', { className: 'card' + (s.refitted ? ' done' : '') },
      h('div', { className: 'tap' }, h('strong', { className: 'grow' }, `${s.number}. ${s.title || 'Untitled step'}`),
        s.bag ? h('span', { className: 'badge' }, 'Bag ' + s.bag) : null),
      s.photos.map(p => h('img', { src: p, className: 'photo', alt: 'Step photo', loading: 'lazy' })),
      s.notes ? h('p', {}, s.notes) : null,
      s.parts.map(p => h('div', {}, [`${p.qty || 1} × ${p.name || 'part'}`, p.size, p.torque && 'torque ' + p.torque, p.replace && 'FIT NEW'].filter(Boolean).join(' · '))),
      tick('Refitted', s.refitted, async v => { s.refitted = v; await save(s); render(); })
    ))
  ];
}
function shopList(steps) {
  const items = steps.flatMap(s => s.parts.filter(p => p.replace).map(p => ({ s, p })));
  if (!items.length) return [h('p', { className: 'soft' }, 'Nothing to buy. Tick “Replace with new” on a part to list it here.')];
  return items.map(({ s, p }) => h('div', { className: 'card' },
    tick(`${p.qty || 1} × ${p.name || 'part'}${p.size ? ', ' + p.size : ''}`, p.bought, v => { p.bought = v; save(s); }),
    h('div', { className: 'soft' }, `Step ${s.number}: ${s.title || 'Untitled'}`)));
}

/* ---------- step ---------- */
async function showStep(id) {
  const step = await get('steps', id);
  if (!step) return go('');
  header('Step', 'job/' + step.jobId);
  const changed = () => save(step);
  const redraw = async () => { const y = window.scrollY; await save(step); await render(); window.scrollTo(0, y); };
  const picker = camera => {
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, multiple: !camera });
    if (camera) input.setAttribute('capture', 'environment');
    input.addEventListener('change', async () => {
      try { for (const f of input.files) step.photos.push(await shrink(f)); }
      catch { alert('That photo could not be read.'); }
      redraw();
    });
    return input;
  };
  const cam = picker(true), lib = picker(false);
  view.replaceChildren(
    h('div', { className: 'row' }, button('📷 Take photo', () => cam.click(), 'primary'), button('From library', () => lib.click())), cam, lib,
    ...step.photos.map((p, i) => h('div', { className: 'card' }, h('img', { src: p, className: 'photo', alt: 'Step photo' }),
      button('Remove photo', () => { if (confirm('Remove this photo?')) { step.photos.splice(i, 1); redraw(); } }, 'danger wide'))),
    field('What did you remove?', step, 'title', changed, { hint: 'e.g. Caliper carrier' }),
    field('Notes (tap the keyboard mic to dictate)', step, 'notes', changed, { area: true }),
    field('Bag or tray number', step, 'bag', changed),
    h('h2', {}, 'Parts and fixings'),
    ...step.parts.map((p, i) => h('div', { className: 'card' },
      field('Part', p, 'name', changed, { hint: 'e.g. Carrier bolt' }),
      h('div', { className: 'row' }, field('Quantity', p, 'qty', changed), field('Size', p, 'size', changed, { hint: 'M12' }), field('Torque', p, 'torque', changed, { hint: 'Nm' })),
      tick('Replace with new', p.replace, v => { p.replace = v; changed(); }),
      button('Remove part', () => { if (confirm('Remove this part?')) { step.parts.splice(i, 1); redraw(); } }, 'danger'))),
    button('+ Add part or fixing', () => { step.parts.push({ name: '', qty: '1', size: '', torque: '', replace: false }); redraw(); }, 'wide'),
    button('Done', () => go('job/' + step.jobId), 'primary wide'),
    h('div', { className: 'row' },
      button('Move earlier', () => move(step, -1)), button('Move later', () => move(step, 1)),
      button('Delete step', async () => { if (confirm('Delete this step?')) { await del('steps', step.id); go('job/' + step.jobId); } }, 'danger'))
  );
}
async function move(step, dir) {
  const steps = await stepsFor(step.jobId);
  const i = steps.findIndex(s => s.id === step.id), other = steps[i + dir];
  if (!other) return alert(dir < 0 ? 'Already first.' : 'Already last.');
  const mine = steps[i];
  [mine.order, other.order] = [other.order, mine.order];
  await save(mine); await save(other);
  alert(`Now step ${i + dir + 1}.`);
  go('job/' + step.jobId);
}
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.75);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- backup ---------- */
let pending;
async function backup() {
  const data = JSON.stringify({ app: 'garage-log', jobs: await all('jobs'), steps: await all('steps') });
  const name = `garage-log-${new Date().toISOString().slice(0, 10)}.json`;
  pending = new File([data], name, { type: 'application/json' });
  header('Back up', '');
  view.replaceChildren(h('p', {}, 'Your backup is ready. Save it to Files or iCloud Drive.'),
    button('Save backup', async () => {
      if (navigator.canShare && navigator.canShare({ files: [pending] })) {
        try { await navigator.share({ files: [pending] }); } catch {}
      } else {
        const a = h('a', { href: URL.createObjectURL(pending), download: name });
        document.body.append(a); a.click(); a.remove();
      }
    }, 'primary wide'));
}
async function restore(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const good = data.app === 'garage-log' && data.jobs.every(j => j.id && j.name) &&
      data.steps.every(s => s.id && s.jobId && Array.isArray(s.parts) && Array.isArray(s.photos) &&
        s.photos.every(p => typeof p === 'string' && p.startsWith('data:image/')));
    if (!good) throw new Error('bad file');
    if (!confirm(`Restore ${data.jobs.length} job(s)? Jobs with the same record will be overwritten.`)) return;
    await tx(['jobs', 'steps'], 'readwrite', t => {
      data.jobs.forEach(j => t.objectStore('jobs').put(j));
      data.steps.forEach(s => t.objectStore('steps').put(s));
    });
    render();
  } catch { alert('That is not a Garage Log backup.'); }
}

openDb().then(d => {
  db = d;
  render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
}).catch(() => { view.textContent = 'This browser will not allow saving. Turn off Private Browsing and reload.'; });
