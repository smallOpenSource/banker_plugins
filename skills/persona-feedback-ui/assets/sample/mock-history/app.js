// Two entry pages share this file: index.html keeps the route in the hash, path.html in the last part of the path.
const byHash = document.documentElement.dataset.routing === 'hash';
const app = document.getElementById('app');
const VISITS = [
  { id: 'v1', site: 'Alder Street depot', when: 'Today, 10:30', status: 'Open', contact: 'Front desk' },
  { id: 'v2', site: 'Birch Lane workshop', when: 'Today, 14:00', status: 'Open', contact: 'Shift lead' },
  { id: 'v3', site: 'Cedar Park store', when: 'Yesterday, 09:00', status: 'Sent', contact: 'Store manager' },
];
const saved = JSON.parse(localStorage.getItem('fieldnote') || '{"sent":[],"offline":false}');
let filter = 'All';

const status = (visit) => (saved.sent.includes(visit.id) ? 'Sent' : visit.status);
const store = () => localStorage.setItem('fieldnote', JSON.stringify(saved));

// A route is one word: visits, visit-v1, report-v1, account.
function readRoute() {
  const last = byHash ? location.hash.replace('#/', '') : location.pathname.split('/').pop();
  return /^(visits|account|(visit|report)-v\d)$/.test(last) ? last : 'visits';
}
function go(route, replace = false) {
  history[replace ? 'replaceState' : 'pushState']({ route }, '', byHash ? `#/${route}` : route);
  render();
}

const header = (title, back) => `<header class="top"><img src="logo.svg" alt=""><h1>${title}</h1>${back ? `<button data-go="${back}">Back</button>` : ''}</header>`;

function visitsPage() {
  const shown = VISITS.filter((v) => filter === 'All' || status(v) === filter);
  return `${header('Visits')}
    <div class="chips">${['All', 'Open', 'Sent'].map((f) => `<button data-filter="${f}" aria-pressed="${f === filter}">${f}</button>`).join('')}</div>
    ${shown.map((v) => `<button class="card" data-go="visit-${v.id}"><b>${v.site}</b><small>${v.when} / ${status(v)}</small></button>`).join('') || '<p class="empty">Nothing here</p>'}`;
}
function visitPage(visit) {
  return `${header(visit.site, 'visits')}
    <div class="card"><small>When</small><b>${visit.when}</b></div>
    <div class="card"><small>Contact</small><b>${visit.contact}</b></div>
    <div class="card"><small>Report</small><b>${status(visit)}</b></div>
    ${status(visit) === 'Sent' ? '' : `<button class="wide" data-go="report-${visit.id}">Go</button>`}`;
}
function reportPage(visit) {
  return `${header('Report', `visit-${visit.id}`)}
    <form data-visit="${visit.id}" novalidate>
      <label class="field">Minutes on site<input id="minutes" inputmode="numeric"></label>
      <label class="field">Notes<input id="notes" placeholder="Notes"></label>
      <p class="error" role="alert"></p>
      <button class="wide">Submit</button><button class="plain" type="button" data-go="visits">Discard</button>
    </form>`;
}
function accountPage() {
  return `${header('Account')}<div class="card"><small>Signed in as</small><b>Field staff 07</b></div>
    <button class="card" data-offline aria-pressed="${saved.offline}"><b>Offline copy</b><small>${saved.offline ? 'On' : 'Off'}</small></button>`;
}

function render() {
  const route = readRoute(), [page, id] = route.split('-');
  const visit = VISITS.find((v) => v.id === id);
  const body = page === 'account' ? accountPage() : !visit ? visitsPage() : page === 'visit' ? visitPage(visit) : reportPage(visit);
  const tab = (name, text) => `<a href="${byHash ? '#/' : ''}${name}" data-go="${name}"${page.startsWith(name.slice(0, 5)) ? ' aria-current="page"' : ''}>${text}</a>`;
  app.innerHTML = `${body}<nav class="bar">${tab('visits', 'Visits')}${tab('account', 'Account')}</nav>`;
}

app.addEventListener('click', (event) => {
  const el = event.target.closest('[data-go], [data-filter], [data-offline]');
  if (!el) return;
  event.preventDefault();
  if (el.dataset.go) go(el.dataset.go);
  else if (el.dataset.filter) { filter = el.dataset.filter; render(); }
  else { saved.offline = !saved.offline; store(); render(); }
});
app.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!/^\d+$/.test(app.querySelector('#minutes').value.trim())) { app.querySelector('.error').textContent = 'Invalid'; return; }
  saved.sent.push(event.target.dataset.visit);
  store();
  go(`visit-${event.target.dataset.visit}`, true);
});
window.addEventListener('popstate', render);
render();
