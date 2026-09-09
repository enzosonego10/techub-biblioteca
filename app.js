/* TecHUB Biblioteca Escolar
   Protótipo funcional local: os dados ficam no localStorage para facilitar testes.
   Na versão de produção, substitua as funções de persistência por PHP/MySQL.
*/

const STORAGE_KEY = 'techub-biblioteca-db-v1';
const SESSION_KEY = 'techub-biblioteca-user';
const IS_HTTP_BACKEND = window.location.protocol !== 'file:';
const API_STATE_URL = 'php/api_mysql.php';
const DEMO_USER_IDS = new Set(['user-1', 'user-2', 'user-3', 'user-4', 'user-5', 'user-6']);
const DEMO_BOOK_IDS = new Set(['book-1', 'book-2', 'book-3', 'book-4', 'book-5', 'book-6', 'book-7', 'book-8']);
const CATALOG_PAGE_SIZE = 24;
const ADMIN_BOOK_PAGE_SIZE = 50;
const CLASSROOMS = ['1MTEC', '1EMIF', '2MTEC', '2EMIF', '3MTEC', '3EMIF'];
const PROFILE_THEMES = ['blue', 'violet', 'orange', 'green', 'rose', 'cyan'];
const WEEK_DAYS = [
  { key: 'segunda', label: 'Segunda-feira' },
  { key: 'terca', label: 'Terça-feira' },
  { key: 'quarta', label: 'Quarta-feira' },
  { key: 'quinta', label: 'Quinta-feira' },
  { key: 'sexta', label: 'Sexta-feira' }
];
const DEFAULT_LIBRARY_SCHEDULE = Object.fromEntries(WEEK_DAYS.map(day => [day.key, true]));
const ui = {
  view: 'home',
  catalogQuery: '',
  catalogGenre: 'Todos',
  catalogAvailability: 'Todos',
  catalogPage: 1,
  adminBookQuery: '',
  adminBookPage: 1,
  reservationStatus: 'TODOS',
  userQuery: '',
  modal: null,
  notificationsOpen: false,
  sidebarOpen: false,
  profileSavedAt: 0
};

let db = null;
let realtimeTimer = null;
let syncInProgress = false;
let lastLocalSnapshot = '';
let remoteAvailable = !IS_HTTP_BACKEND;
let remoteWriteQueue = Promise.resolve();
let remoteWritesPending = 0;
let remoteSaveErrorShown = false;
let csrfToken = '';
let profileSaveInProgress = false;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function esc(value = '') {
  return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;' }[char]));
}

function initials(name = '') {
  return name.split(' ').filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
}

function formatDate(value, withTime = false) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('pt-BR', withTime ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
}

function todayISO() { return new Date().toISOString(); }

function addDaysISO(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

function makeCover(title, author, color = '#284b81', accent = '#f39b61') {
  color = /^#[0-9a-f]{3,8}$/i.test(String(color)) ? String(color) : '#284b81';
  accent = /^#[0-9a-f]{3,8}$/i.test(String(accent)) ? String(accent) : '#f39b61';
  const safeTitle = esc(title).replace(/&amp;/g, '&');
  const safeAuthor = esc(author).replace(/&amp;/g, '&');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 700"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${color}"/><stop offset="1" stop-color="#14233d"/></linearGradient></defs><rect width="500" height="700" fill="url(#g)"/><circle cx="425" cy="95" r="120" fill="${accent}" opacity=".85"/><circle cx="70" cy="635" r="190" fill="#fff" opacity=".07"/><path d="M0 505 C130 450 210 575 500 475 L500 700 L0 700Z" fill="#0d1b32" opacity=".5"/><text x="42" y="110" fill="#fff" font-family="Arial" font-size="18" letter-spacing="4">TECHUB • BIBLIOTECA</text><text x="42" y="385" fill="#fff" font-family="Arial" font-size="42" font-weight="700">${safeTitle.slice(0, 25)}</text><text x="42" y="432" fill="#dbe7f8" font-family="Arial" font-size="19">${safeAuthor.slice(0, 30)}</text><rect x="42" y="500" width="64" height="5" rx="2.5" fill="${accent}"/></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function authorLabel(authorFirst = '', authorLast = '') {
  const first = String(authorFirst || '').trim();
  const last = String(authorLast || '').trim();
  return [last, first].filter(Boolean).join(', ') || 'Autor não informado';
}

function normalizeBook(book = {}) {
  const subject = String(book.subject ?? book.genre ?? '').trim() || 'Geral';
  const registrationNumber = String(book.registrationNumber ?? book.tombo ?? book.code ?? '').trim();
  const authorFirst = String(book.authorFirst ?? book.autor_nome ?? '').trim();
  const authorLast = String(book.authorLast ?? book.autor_sobrenome ?? '').trim();
  const normalized = {
    ...book,
    subject,
    genre: subject,
    registrationNumber,
    code: registrationNumber,
    authorFirst,
    authorLast,
    author: authorLabel(authorFirst, authorLast),
    isbn: String(book.isbn || '').trim(),
    cover: safeCoverSource(book.cover) || makeCover(book.title || 'Livro', authorLabel(authorFirst, authorLast), book.color, book.accent)
  };
  return normalized;
}

function safeCoverSource(value) {
  const cover = String(value || '').trim();
  if (!cover) return '';
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(cover) && cover.length <= 8 * 1024 * 1024) return cover;
  try {
    const parsed = new URL(cover, document.baseURI);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return cover;
  } catch {
    return '';
  }
  return '';
}

function institutionalEmailIsValid(email, role) {
  const normalized = String(email || '').trim().toLowerCase();
  const separator = normalized.lastIndexOf('@');
  if (separator <= 0) return false;
  const domain = normalized.slice(separator + 1);
  return role === 'PROFESSOR' ? domain === 'cps.sp.gov.br' : domain === 'aluno.cps.sp.gov.br';
}

function seedBook(data) {
  return normalizeBook(data);
}

function seedDB() {
  return {
    users: [],
    books: [],
    reservations: [],
    notifications: [],
    teacherRequests: []
  };

}

function removeDemoData() {
  db.users ||= [];
  db.books ||= [];
  db.reservations ||= [];
  db.notifications ||= [];
  const before = JSON.stringify(db);
  db.users = db.users.filter(user => !DEMO_USER_IDS.has(user.id));
  db.books = db.books.filter(book => !DEMO_BOOK_IDS.has(book.id));
  db.reservations = db.reservations.filter(res => !DEMO_USER_IDS.has(res.userId) && !DEMO_BOOK_IDS.has(res.bookId));
  db.notifications = db.notifications.filter(item => !DEMO_USER_IDS.has(item.userId));
  return before !== JSON.stringify(db);
}

function normalizeDatabase(value) {
  const source = value && typeof value === 'object' ? value : {};
  const schedule = source.librarySchedule && typeof source.librarySchedule === 'object'
    ? { ...DEFAULT_LIBRARY_SCHEDULE, ...source.librarySchedule }
    : { ...DEFAULT_LIBRARY_SCHEDULE };
  return {
    ...source,
    users: Array.isArray(source.users) ? source.users.map(user => ({
      ...user,
      role: ['ADM', 'PROFESSOR', 'EXTERNO'].includes(user.role) ? user.role : 'ALUNO',
      classroom: CLASSROOMS.includes(user.classroom) ? user.classroom : '',
      bio: String(user.bio || '').slice(0, 240),
      favoriteBookId: user.favoriteBookId === null || user.favoriteBookId === undefined ? '' : String(user.favoriteBookId),
      favoriteBookIds: normalizeIdList(user.favoriteBookIds || (user.favoriteBookId ? [user.favoriteBookId] : [])),
      favoriteBookEvents: normalizeActivityEvents(user.favoriteBookEvents),
      viewedBookIds: normalizeIdList(user.viewedBookIds),
      viewedBookEvents: normalizeActivityEvents(user.viewedBookEvents),
      profileTheme: PROFILE_THEMES.includes(user.profileTheme) ? user.profileTheme : 'blue'
    })) : [],
    books: Array.isArray(source.books) ? source.books.map(normalizeBook) : [],
    reservations: Array.isArray(source.reservations) ? source.reservations : [],
    notifications: Array.isArray(source.notifications) ? source.notifications : [],
    teacherRequests: Array.isArray(source.teacherRequests) ? source.teacherRequests : [],
    librarySchedule: schedule
  };
}

function normalizeIdList(value, max = 500) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(item => String(item ?? '').trim()).filter(Boolean))].slice(0, max);
}

function rmFormatError(value) {
  const rm = String(value ?? '');
  if (!/^[A-Za-z0-9]{9}$/.test(rm) || (rm.match(/[A-Za-z]/g) || []).length > 1) {
    return 'O RM deve ter exatamente 9 caracteres alfanuméricos, com no máximo 1 letra (ex.: 12345A789).';
  }
  return '';
}

function validRm(value) {
  return rmFormatError(value) === '';
}

function normalizeActivityEvents(value, max = 1000) {
  if (!Array.isArray(value)) return [];
  return value.map(item => ({
    bookId: String(item?.bookId ?? '').trim(),
    at: String(item?.at ?? '').trim()
  })).filter(item => item.bookId && item.at && !Number.isNaN(new Date(item.at).getTime())).slice(-max);
}

function restoreDatabase(snapshot) {
  db = normalizeDatabase(JSON.parse(snapshot));
  lastLocalSnapshot = JSON.stringify(db);
  localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
}

async function hashPassword(value) {
  if (window.crypto?.subtle && window.TextEncoder) {
    const bytes = new TextEncoder().encode(value);
    const buffer = await window.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }
  // Fallback apenas para abrir o protótipo diretamente como arquivo local.
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `local-${(hash >>> 0).toString(16)}`;
}

async function loadDatabase() {
  let loadedFromServer = false;
  let publicBooks = [];
  let serverSessionUser = null;
  if (IS_HTTP_BACKEND) {
    // Catálogo público e sessão são independentes; fazê-los em paralelo
    // reduz o tempo de abertura sem eliminar nenhuma validação do servidor.
    const [catalogResult, sessionResult] = await Promise.allSettled([
      fetch(`${API_STATE_URL}?action=books&limit=10000`, { credentials: 'include', cache: 'no-store' }),
      fetch(`${API_STATE_URL}?action=session`, { credentials: 'include', cache: 'no-store' }),
    ]);
    try {
      const catalogResponse = catalogResult.status === 'fulfilled' ? catalogResult.value : null;
      if (catalogResponse?.ok) {
        const catalog = await catalogResponse.json();
        publicBooks = Array.isArray(catalog.books) ? catalog.books.map(normalizeBook) : [];
      }
    } catch (error) { console.error('TecHUB catálogo MySQL:', error); }
    try {
      const response = sessionResult.status === 'fulfilled' ? sessionResult.value : null;
      if (response?.ok) {
        const result = await response.json();
        serverSessionUser = result.user || null;
        csrfToken = typeof result.csrfToken === 'string' ? result.csrfToken : '';
      }
    } catch (error) { console.error('TecHUB sessão MySQL:', error); }
    try {
      // Visitantes não precisam de uma chamada privada que sempre retornaria
      // 401; o estado completo só é necessário quando há sessão autenticada.
      if (!serverSessionUser) throw new Error('HTTP 401');
      const response = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) {
        if (response.status !== 401) console.error(`TecHUB estado MySQL: HTTP ${response.status}`);
        throw new Error(`HTTP ${response.status}`);
      }
      const remote = await response.json();
      remoteAvailable = true;
      if (remote.db) {
        db = normalizeDatabase({ ...remote.db, teacherRequests: remote.teacherRequests || [] });
        loadedFromServer = true;
      }
      else db = seedDB();
    } catch (error) {
      remoteAvailable = false;
      if (error?.message !== 'HTTP 401') console.error('TecHUB banco online:', error);
    }
  }
  if (!loadedFromServer) {
    try { db = normalizeDatabase(JSON.parse(localStorage.getItem(STORAGE_KEY)) || seedDB()); } catch { db = seedDB(); }
    if (publicBooks.length) db.books = publicBooks;
  }
  if (serverSessionUser) {
    const stateUser = db.users.find(item => item.ra === serverSessionUser.ra && item.active);
    if (stateUser) mergeServerUser(stateUser, serverSessionUser);
  }
  if (IS_HTTP_BACKEND && !serverSessionUser) sessionStorage.removeItem(SESSION_KEY);
  const beforeNormalization = JSON.stringify(db);
  removeDemoData();
  lastLocalSnapshot = JSON.stringify(db);
  localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
  if (beforeNormalization !== JSON.stringify(db) && currentUser()) await saveDatabase();
}

async function refreshCsrfToken() {
  const response = await fetch(`${API_STATE_URL}?action=session`, { credentials: 'include', cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (response.ok && typeof result.csrfToken === 'string') csrfToken = result.csrfToken;
  return result;
}

async function apiRequest(action, { method = 'GET', body: requestBody, headers = {}, retryCsrf = true } = {}) {
  const payload = requestBody === undefined || typeof requestBody === 'string' ? requestBody : JSON.stringify(requestBody);
  const run = () => fetch(`${API_STATE_URL}?action=${action}`, {
    method, credentials: 'include', cache: method === 'GET' ? 'no-store' : undefined,
    headers: { ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}), ...headers },
    body: payload,
  });
  let response = await run();
  if (retryCsrf && response.status === 403) {
    const error = await response.clone().json().catch(() => ({}));
    if (/token|segurança|csrf/i.test(String(error.error || ''))) {
      await refreshCsrfToken();
      response = await run();
    }
  }
  return response;
}

function saveDatabase() {
  const snapshot = JSON.stringify(db);
  lastLocalSnapshot = snapshot;
  localStorage.setItem(STORAGE_KEY, snapshot);
  if (!IS_HTTP_BACKEND) return Promise.resolve(true);
  if (!currentUser()) return Promise.resolve(false);
  if (!remoteAvailable) return Promise.resolve(false);

  remoteWritesPending += 1;
  remoteWriteQueue = remoteWriteQueue.then(async () => {
    const response = await apiRequest('save_state', { method: 'POST', body: snapshot });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    remoteAvailable = true;
    remoteSaveErrorShown = false;
    return true;
  }).catch(error => {
    if (!remoteSaveErrorShown) {
      remoteSaveErrorShown = true;
      toast('Não foi possível sincronizar os dados com o servidor. Tente novamente em alguns segundos.', 'error');
    }
    console.error('TecHUB sincronização:', error);
    return false;
  }).finally(() => {
    remoteWritesPending = Math.max(0, remoteWritesPending - 1);
  });
  return remoteWriteQueue;
}

async function refreshDatabaseFromServer() {
  // Não reconstrói formulários enquanto o usuário está digitando ou salvando.
  // Isso evita que a sincronização periódica apague alterações ainda não enviadas.
  if (!IS_HTTP_BACKEND || syncInProgress || remoteWritesPending > 0 || profileSaveInProgress || ui.modal) return;
  syncInProgress = true;
  try {
    const response = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) return;
    const remote = await response.json();
    if (!remote.db) return;
    remoteAvailable = true;
    const previous = JSON.stringify(db);
    db = normalizeDatabase({ ...remote.db, teacherRequests: remote.teacherRequests || [] });
    removeDemoData();
    const incoming = JSON.stringify(db);
    if (incoming === lastLocalSnapshot || incoming === previous) return;
    lastLocalSnapshot = incoming;
    localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    if (!currentUser()) sessionStorage.removeItem(SESSION_KEY);
    render();
    if (ui.view !== 'profile') {
      toast('Painel atualizado com uma nova movimentação.', 'success');
    }
  } catch {
    // A próxima leitura automática tentará novamente sem interromper o uso do site.
  } finally {
    syncInProgress = false;
  }
}

function startRealtimeSync() {
  if (realtimeTimer || !IS_HTTP_BACKEND) return;
  realtimeTimer = window.setInterval(refreshDatabaseFromServer, 4000);
}

function stopRealtimeSync() {
  if (!realtimeTimer) return;
  window.clearInterval(realtimeTimer);
  realtimeTimer = null;
}

function currentUser() {
  const id = sessionStorage.getItem(SESSION_KEY);
  return db?.users.find(user => user.id === id && user.active) || null;
}

function mergeServerUser(target, serverUser = {}) {
  if (!target || !serverUser) return target;
  target.name = serverUser.name || serverUser.nome || target.name;
  target.email = serverUser.email ?? target.email;
  target.role = serverUser.role || serverUser.tipo || target.role;
  target.classroom = CLASSROOMS.includes(serverUser.classroom) ? serverUser.classroom : '';
  target.bio = String(serverUser.bio || '').slice(0, 240);
  target.favoriteBookId = serverUser.favoriteBookId === null || serverUser.favoriteBookId === undefined ? '' : String(serverUser.favoriteBookId);
  target.favoriteBookIds = normalizeIdList(serverUser.favoriteBookIds || target.favoriteBookIds || (target.favoriteBookId ? [target.favoriteBookId] : []));
  target.favoriteBookEvents = normalizeActivityEvents(serverUser.favoriteBookEvents || target.favoriteBookEvents);
  target.viewedBookIds = normalizeIdList(serverUser.viewedBookIds || target.viewedBookIds);
  target.viewedBookEvents = normalizeActivityEvents(serverUser.viewedBookEvents || target.viewedBookEvents);
  target.profileTheme = PROFILE_THEMES.includes(serverUser.profileTheme) ? serverUser.profileTheme : 'blue';
  target.teacherRequestStatus = ['PENDENTE', 'APROVADA', 'RECUSADA'].includes(serverUser.teacherRequestStatus) ? serverUser.teacherRequestStatus : (serverUser.teacherRequestStatus || null);
  return target;
}

function getBook(id) { return db.books.find(book => String(book.id) === String(id)); }
function getUser(id) { return db.users.find(user => String(user.id) === String(id)); }
function bookOrPlaceholder(id) {
  return getBook(id) || normalizeBook({
    id,
    code: id || '—',
    title: 'Livro não cadastrado',
    authorFirst: '',
    authorLast: '',
    publisher: 'Registro antigo',
    subject: 'Não informado',
    year: '',
    pages: '',
    total: 0,
    description: 'Este registro de movimentação veio do banco atual, mas o cadastro do livro não está disponível no catálogo.'
  });
}
function userRoleLabel(role) { return ({ ALUNO: 'Aluno', PROFESSOR: 'Professor', EXTERNO: 'Externo', ADM: 'Bibliotecária / ADM' }[role] || 'Usuário'); }
function canBorrow(user = currentUser()) { return ['ALUNO', 'PROFESSOR', 'EXTERNO'].includes(user?.role); }
function activeReservationStatuses() { return ['RESERVADO', 'RETIRADO']; }
function activeReservationsForBook(bookId) { return db.reservations.filter(res => res.bookId === bookId && activeReservationStatuses().includes(res.status)); }
function availableCopies(book) { return Math.max(0, Number(book.total) - activeReservationsForBook(book.id).length); }
function waitingForBook(bookId) { return db.reservations.filter(res => res.bookId === bookId && res.status === 'AGUARDANDO').sort((a, b) => new Date(a.reservedAt) - new Date(b.reservedAt)); }
function reservationsForUser(userId) { return db.reservations.filter(res => res.userId === userId).sort((a, b) => new Date(b.reservedAt) - new Date(a.reservedAt)); }
function statusLabel(status) { return ({ RESERVADO: 'Reservado', AGUARDANDO: 'Aguardando', RETIRADO: 'Retirado', DEVOLVIDO: 'Devolvido', CANCELADO: 'Cancelado' }[status] || status); }
function statusClass(status) { return ({ RESERVADO: 'blue', AGUARDANDO: 'yellow', RETIRADO: 'green', DEVOLVIDO: 'gray', CANCELADO: 'red' }[status] || 'gray'); }
function userNotifications() { return db.notifications.filter(item => item.userId === currentUser()?.id).sort((a, b) => new Date(b.date) - new Date(a.date)); }
function unreadCount() { return userNotifications().filter(item => item.unread).length; }

function scheduleLabels(schedule = db?.librarySchedule) {
  const enabled = WEEK_DAYS.filter(day => schedule?.[day.key]).map(day => day.label);
  return enabled.length ? enabled : ['nenhum dia configurado'];
}

function renderPickupNotice() {
  const days = scheduleLabels().join(', ').replace(/, ([^,]*)$/, ' e $1');
  return `<div class="notice-banner schedule-notice"><span>◷</span><div><strong>Retirada de livros</strong>A bibliotecária estará na escola em <b>${esc(days)}</b>. Vá buscar seu livro em um desses dias.</div></div>`;
}

function renderPagination(page, totalItems, pageSize, action) {
  const totalPages = Math.ceil(totalItems / pageSize);
  if (totalPages <= 1) return '';
  return `<div class="pagination" aria-label="Paginação">${Array.from({ length: totalPages }, (_, index) => index + 1).map(number => `<button class="${number === page ? 'active' : ''}" data-action="${action}" data-page="${number}">${number}</button>`).join('')}</div>`;
}

function toast(message, type = 'success') {
  const root = $('#toast-root');
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.innerHTML = `<span>${type === 'error' ? '!' : '✓'}</span><div>${esc(message)}</div>`;
  root.appendChild(item);
  setTimeout(() => item.classList.add('leaving'), 2800);
  setTimeout(() => item.remove(), 3300);
}

function render() {
  $$('.modal-backdrop').forEach(modal => modal.remove());
  const user = currentUser();
  $('#app').innerHTML = user ? renderApp(user) : renderLogin();
  if (user) startRealtimeSync();
  else stopRealtimeSync();
  if (ui.modal) document.body.insertAdjacentHTML('beforeend', renderModal(ui.modal));
  bindModalForms();
  bindFocusEnhancements();
}

function renderLogin() {
  return `<div class="login-shell">
    <section class="login-art">
      <div class="brand"><span class="brand-mark">✦</span><div>TecHUB<small>Biblioteca escolar</small></div></div>
      <div class="art-copy"><p class="eyebrow" style="color:#ffbd86">Conhecimento ao seu alcance</p><h1>Encontre sua próxima <span>história.</span></h1><p>Um espaço digital para consultar o acervo, reservar livros e acompanhar cada etapa do seu empréstimo na biblioteca da ETEC.</p></div>
      <div class="feature-row"><span><b>✓</b> Catálogo completo</span><span><b>✓</b> Reservas simples</span><span><b>✓</b> Fila inteligente</span></div>
    </section>
    <section class="login-panel"><div class="login-card">
      <h2>Bem-vindo de volta</h2><p>Entre com seu RA e RM para acessar sua biblioteca.</p>
      <form id="login-form">
        <div class="field"><label for="login-ra">RA</label><input id="login-ra" name="ra" inputmode="numeric" maxlength="8" placeholder="Digite seu RA" required></div>
        <div class="field"><label for="login-password">RM</label><div class="password-wrap"><input id="login-password" name="password" data-rm-field maxlength="9" minlength="9" pattern="[A-Za-z0-9]{9}" title="O RM deve ter exatamente 9 caracteres alfanuméricos e no máximo 1 letra." type="password" autocomplete="current-password" placeholder="Digite seu RM" required><button class="password-toggle" type="button" data-action="toggle-password" aria-label="Mostrar RM">◉</button></div></div>
        <div class="form-error" id="login-error"></div>
        <button class="primary-btn wide" type="submit">Entrar na biblioteca <span>→</span></button>
      </form>
      <button class="recovery-btn" type="button" data-action="open-recovery-form">
        <span class="recovery-btn-icon" aria-hidden="true">?</span>
        <span class="recovery-btn-copy"><strong>Esqueci meu RM</strong><small>Receber um código no e-mail institucional</small></span>
        <span class="recovery-btn-arrow" aria-hidden="true">→</span>
      </button>
      <button class="secondary-btn wide" style="margin-top:14px" type="button" data-action="open-register-form">＋ Criar usuário</button>
      <div class="login-footer">TecHUB Biblioteca Escolar · sistema de biblioteca escolar online</div>
    </div></section>
  </div>`;
}

function navItem(view, icon, label, count = '') {
  return `<button class="nav-item ${ui.view === view ? 'active' : ''}" data-view="${view}"><span>${icon}</span>${label}${count ? `<span class="count">${count}</span>` : ''}</button>`;
}

function profileThemeClass(user) {
  return `profile-theme-${PROFILE_THEMES.includes(user?.profileTheme) ? user.profileTheme : 'blue'}`;
}

function renderApp(user) {
  const admin = user.role === 'ADM';
  const unread = unreadCount();
  return `<div class="app-shell">
    <aside class="sidebar ${ui.sidebarOpen ? 'open' : ''}">
      <div class="brand"><span class="brand-mark">✦</span><div>TecHUB<small>Biblioteca escolar</small></div></div>
      <div class="nav-label">Principal</div>
      ${navItem('home', '⌂', admin ? 'Visão geral' : 'Início')}
      ${navItem('catalog', '▤', 'Catálogo')}
      ${!admin ? navItem('reservations', '▣', 'Minhas reservas', reservationsForUser(user.id).filter(res => ['RESERVADO', 'AGUARDANDO'].includes(res.status)).length || '') : ''}
      ${!admin ? navItem('history', '◷', 'Meu histórico') : ''}
      ${user.role === 'ALUNO' ? navItem('profile', '☺', 'Meu perfil') : ''}
      ${admin ? `<div class="nav-label">Administração</div>${navItem('admin-books', '▦', 'Gerenciar livros')}${navItem('admin-reservations', '▣', 'Reservas')}${navItem('admin-queues', '⇄', 'Filas de espera', db.reservations.filter(res => res.status === 'AGUARDANDO').length || '')}${navItem('admin-users', '♙', 'Usuários')}${navItem('admin-teacher-requests', '✓', 'Solicitações de professores', db.teacherRequests.filter(item => item.status === 'PENDENTE').length || '')}` : ''}
      <div class="sidebar-bottom"><div class="user-mini"><span class="avatar ${admin ? 'orange' : profileThemeClass(user)}">${initials(user.name)}</span><div><strong>${esc(user.name)}</strong><span>${admin ? 'Bibliotecária · ADM' : `${user.classroom ? `${esc(user.classroom)} · ` : ''}${userRoleLabel(user.role)} · RA ${esc(user.ra)}`}</span></div></div><button class="nav-item" data-action="logout"><span>↪</span>Sair</button></div>
    </aside>
    <section class="content">
      <header class="topbar"><div style="display:flex;align-items:center;gap:11px"><button class="icon-btn mobile-menu" data-action="toggle-sidebar">☰</button><div class="breadcrumb">TecHUB / <strong>${esc(viewLabel(ui.view))}</strong></div></div><div class="top-actions"><div class="notification-wrap"><button class="icon-btn notification-btn" data-action="toggle-notifications">♢${unread ? '<i class="notification-dot"></i>' : ''}</button><div class="notification-menu ${ui.notificationsOpen ? 'show' : ''}">${renderNotificationMenu()}</div></div>${user.role === 'ALUNO' ? `<button class="avatar avatar-button ${profileThemeClass(user)}" data-view="profile" aria-label="Abrir meu perfil">${initials(user.name)}</button>` : `<span class="avatar ${admin ? 'orange' : ''}">${initials(user.name)}</span>`}</div></header>
      <main class="page">${renderView(user)}</main>
    </section>
  </div>`;
}

function viewLabel(view) {
  return ({ home: 'Início', catalog: 'Catálogo', reservations: 'Minhas reservas', history: 'Meu histórico', profile: 'Meu perfil', 'admin-books': 'Gerenciar livros', 'admin-reservations': 'Reservas', 'admin-queues': 'Filas de espera', 'admin-users': 'Usuários', 'admin-teacher-requests': 'Solicitações de professores' }[view] || 'Início');
}

function renderNotificationMenu() {
  const notifications = userNotifications();
  return `<h4>Notificações</h4>${notifications.length ? notifications.slice(0, 5).map(item => `<div class="notification ${item.unread ? 'unread' : ''}"><strong>${esc(item.title)}</strong><div>${esc(item.message)}</div><small>${formatDate(item.date, true)}</small></div>`).join('') : '<div class="empty" style="min-height:80px;padding:10px;font-size:12px">Nenhuma notificação nova.</div>'}`;
}

function renderView(user) {
  if (ui.view === 'home') return user.role === 'ADM' ? renderAdminDashboard() : renderStudentHome(user);
  if (ui.view === 'catalog') return renderCatalog();
  if (ui.view === 'reservations') return renderStudentReservations(user);
  if (ui.view === 'history') return renderStudentHistory(user);
  if (ui.view === 'profile' && user.role === 'ALUNO') return renderStudentProfile(user);
  if (ui.view === 'admin-books' && user.role === 'ADM') return renderAdminBooks();
  if (ui.view === 'admin-reservations' && user.role === 'ADM') return renderAdminReservations();
  if (ui.view === 'admin-queues' && user.role === 'ADM') return renderAdminQueues();
  if (ui.view === 'admin-users' && user.role === 'ADM') return renderAdminUsers();
  if (ui.view === 'admin-teacher-requests' && user.role === 'ADM') return renderAdminTeacherRequests();
  ui.view = 'home';
  return renderView(user);
}

function readingLevelName(level) {
  if (level >= 8) return 'Lenda da biblioteca';
  if (level >= 6) return 'Mestre das histórias';
  if (level >= 4) return 'Devorador de livros';
  if (level >= 2) return 'Explorador literário';
  return 'Leitor iniciante';
}

function readingStats(user, reservationSource = null) {
  const all = Array.isArray(reservationSource) ? reservationSource : reservationsForUser(user.id);
  const picked = all.filter(item => ['RETIRADO', 'DEVOLVIDO'].includes(item.status));
  const returned = picked.filter(item => item.status === 'DEVOLVIDO');
  const readingNow = picked.filter(item => item.status === 'RETIRADO');
  const counts = new Map();
  picked.forEach(item => counts.set(String(item.bookId), (counts.get(String(item.bookId)) || 0) + 1));
  const mostReadEntry = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const mostReadBook = mostReadEntry ? getBook(mostReadEntry[0]) : null;
  const uniqueSubjects = new Set(picked.map(item => getBook(item.bookId)?.subject).filter(Boolean)).size;
  const onTime = returned.filter(item => item.returnDate && item.dueDate && new Date(item.returnDate) <= new Date(item.dueDate)).length;
  const xp = returned.length * 120 + readingNow.length * 60;
  const level = Math.floor(xp / 300) + 1;
  const levelXp = xp % 300;
  const favoriteIds = new Set(normalizeIdList(user.favoriteBookIds || []).concat(user.favoriteBookId ? [String(user.favoriteBookId)] : []));
  const favoriteEvents = normalizeActivityEvents(user.favoriteBookEvents);
  favoriteEvents.forEach(item => favoriteIds.add(item.bookId));
  const favoriteUniqueEvents = favoriteEvents.filter((item, index, list) => list.findIndex(other => other.bookId === item.bookId) === index);
  const viewedIds = new Set(normalizeIdList(user.viewedBookIds));
  const viewedEvents = normalizeActivityEvents(user.viewedBookEvents);
  viewedEvents.forEach(item => viewedIds.add(item.bookId));
  const eventDate = item => item?.returnDate || item?.pickupDate || item?.reservedAt || null;
  const chronologicalPicked = [...picked].sort((a, b) => new Date(eventDate(a) || 0) - new Date(eventDate(b) || 0));
  const completionDates = returned.map(eventDate).filter(Boolean).map(value => new Date(value)).filter(value => !Number.isNaN(value.getTime())).sort((a, b) => a - b);
  const activityDateTimes = new Map();
  const addActivityDate = value => {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return;
    const key = date.toISOString().slice(0, 10);
    if (!activityDateTimes.has(key)) activityDateTimes.set(key, date);
  };
  picked.forEach(item => ['reservedAt', 'pickupDate', 'returnDate'].forEach(field => addActivityDate(item?.[field])));
  [...favoriteEvents, ...viewedEvents].forEach(item => addActivityDate(item?.at));
  const favoriteBook = user.favoriteBookId ? getBook(user.favoriteBookId) : (favoriteIds.size ? getBook([...favoriteIds][0]) : null);
  const favoriteCount = favoriteIds.size;
  const activityDays = activityDateTimes.size;
  const viewedCount = viewedIds.size;
  const categories = uniqueSubjects;
  const marathon = completionDates.some((start, index) => completionDates.slice(index + 2).some(end => end - start <= 7 * 24 * 60 * 60 * 1000));
  const marathonAt = (() => { for (let index = 0; index < completionDates.length - 2; index += 1) if (completionDates[index + 2] - completionDates[index] <= 7 * 24 * 60 * 60 * 1000) return completionDates[index + 2].toISOString(); return null; })();
  const speedReader = returned.some(item => {
    const started = item.pickupDate || item.reservedAt;
    const finished = item.returnDate;
    if (!started || !finished) return false;
    const elapsed = new Date(finished) - new Date(started);
    return elapsed >= 0 && elapsed <= 3 * 24 * 60 * 60 * 1000;
  });
  const speedReaderAt = returned.find(item => {
    const started = item.pickupDate || item.reservedAt; const finished = item.returnDate;
    if (!started || !finished) return false;
    const elapsed = new Date(finished) - new Date(started);
    return elapsed >= 0 && elapsed <= 3 * 24 * 60 * 60 * 1000;
  })?.returnDate || null;
  // O estado atual não possui uma coluna de pausa. Duas conclusões do mesmo livro
  // representam, de forma retrocompatível, uma retomada após uma leitura parada.
  const resumedBook = [...new Set(returned.map(item => String(item.bookId)))].some(bookId => returned.filter(item => String(item.bookId) === bookId).length >= 2);
  const resumedAt = chronologicalPicked.find((item, index, list) => item.status === 'DEVOLVIDO' && list.slice(0, index).some(previous => previous.status === 'DEVOLVIDO' && String(previous.bookId) === String(item.bookId)))?.returnDate || null;
  const categoryUnlockAt = target => { const seen = new Set(); for (const item of chronologicalPicked) { const subject = getBook(item.bookId)?.subject; if (!subject) continue; seen.add(subject); if (seen.size >= target) return eventDate(item); } return null; };
  const activityUnlockAt = target => [...activityDateTimes.entries()].sort((a, b) => a[1] - b[1])[target - 1]?.[1]?.toISOString() || null;
  const viewedUniqueEvents = viewedEvents.filter((item, index, list) => list.findIndex(other => other.bookId === item.bookId) === index);
  const viewedUnlockAt = target => viewedUniqueEvents[target - 1]?.at || null;
  const nthDate = (items, target, mapper = eventDate) => {
    const dates = items.map(mapper).filter(Boolean).map(value => new Date(value)).filter(value => !Number.isNaN(value.getTime())).sort((a, b) => a - b);
    return dates[target - 1]?.toISOString() || null;
  };
  const badge = (icon, name, description, current, target, unlockedAt = null) => {
    const progressValue = Math.max(0, Math.min(target, Number(current) || 0));
    return { icon, name, description, progress: progressValue, target, progressLabel: `${progressValue}/${target}`, unlocked: progressValue >= target, unlockedAt: progressValue >= target ? unlockedAt : null };
  };
  const badges = [
    badge('✦', 'Primeiro capítulo', 'Pegou o primeiro livro', picked.length, 1, nthDate(picked, 1)),
    badge('✓', 'No prazo', 'Fez 3 devoluções pontuais', onTime, 3, nthDate(returned.filter(item => item.returnDate && item.dueDate && new Date(item.returnDate) <= new Date(item.dueDate)), 3)),
    badge('♥', 'Perfil completo', 'Escolheu turma e favorito', user.classroom && favoriteBook ? 1 : 0, 1),
    badge('→', 'Primeiros Passos', 'Finalizar a leitura de 1 livro.', returned.length, 1, nthDate(returned, 1)),
    badge('↗', 'Leitor Iniciante', 'Finalizar 3 livros.', returned.length, 3, nthDate(returned, 3)),
    badge('⚡', 'Pegando o Ritmo', 'Finalizar 5 livros.', returned.length, 5, nthDate(returned, 5)),
    badge('★', 'Leitor Dedicado', 'Finalizar 10 livros.', returned.length, 10, nthDate(returned, 10)),
    badge('♛', 'Devorador de Livros', 'Finalizar 20 livros.', returned.length, 20, nthDate(returned, 20)),
    badge('✹', 'Mestre da Leitura', 'Finalizar 50 livros.', returned.length, 50, nthDate(returned, 50)),
    badge('♥', 'Biblioteca Particular', 'Adicionar 10 livros aos favoritos.', favoriteCount, 10, favoriteUniqueEvents[9]?.at || null),
    badge('♡', 'Colecionador', 'Adicionar 25 livros aos favoritos.', favoriteCount, 25, favoriteUniqueEvents[24]?.at || null),
    badge('❦', 'Favorito dos Favoritos', 'Adicionar 50 livros aos favoritos.', favoriteCount, 50, favoriteUniqueEvents[49]?.at || null),
    badge('⌁', 'Explorador Literário', 'Ler livros de 3 categorias diferentes.', categories, 3, categoryUnlockAt(3)),
    badge('✧', 'Sem Fronteiras', 'Ler livros de 5 categorias diferentes.', categories, 5, categoryUnlockAt(5)),
    badge('◎', 'Aventureiro Literário', 'Ler livros de 10 categorias diferentes.', categories, 10, categoryUnlockAt(10)),
    badge('◷', 'Leitor Frequente', 'Registrar atividade de leitura em 3 dias diferentes.', activityDays, 3, activityUnlockAt(3)),
    badge('▣', 'Semana Literária', 'Registrar atividade de leitura em 7 dias diferentes.', activityDays, 7, activityUnlockAt(7)),
    badge('▦', 'Leitura é Hábito', 'Registrar atividade de leitura em 30 dias diferentes.', activityDays, 30, activityUnlockAt(30)),
    badge('⟷', 'Maratona Literária', 'Finalizar 3 livros em um período de 7 dias.', marathon ? 1 : 0, 1, marathonAt),
    badge('◉', 'Velocista Literário', 'Finalizar um livro em até 3 dias após iniciá-lo.', speedReader ? 1 : 0, 1, speedReaderAt),
    badge('↺', 'Dando Outra Chance', 'Retomar e finalizar um livro que estava parado.', resumedBook ? 1 : 0, 1, resumedAt),
    badge('⌕', 'Explorador da Biblioteca', 'Visualizar 25 livros diferentes.', viewedCount, 25, viewedUnlockAt(25)),
    badge('☄', 'Lenda da Biblioteca', 'Finalizar 100 livros.', returned.length, 100, nthDate(returned, 100))
  ];
  return { picked, returned, readingNow, mostReadBook, mostReadCount: mostReadEntry?.[1] || 0, uniqueSubjects, onTime, favoriteCount, viewedCount, activityDays, xp, level, levelXp, progress: Math.round((levelXp / 300) * 100), favoriteBook, badges };
}

function renderReadingPulse(user) {
  if (user.role !== 'ALUNO') return '';
  const stats = readingStats(user);
  return `<button class="reading-pulse ${profileThemeClass(user)}" data-view="profile"><span class="reading-pulse-level">Nível ${stats.level}</span><span class="reading-pulse-main"><strong>${esc(readingLevelName(stats.level))}</strong><small>${stats.levelXp} de 300 XP para o próximo nível</small><span class="xp-track"><i style="width:${stats.progress}%"></i></span></span><span class="reading-pulse-xp">${stats.xp}<small>XP total</small></span><span class="reading-pulse-arrow">→</span></button>`;
}

function renderStudentProfile(user, options = {}) {
  const readOnly = options.readOnly === true;
  const allReservations = Array.isArray(options.reservations) ? options.reservations : reservationsForUser(user.id);
  const stats = readingStats(user, allReservations);
  const unlocked = stats.badges.filter(item => item.unlocked).length;
  const favorite = stats.favoriteBook;
  const mostRead = stats.mostReadBook;
  return `<div class="profile-page">
    <section class="social-profile-hero ${profileThemeClass(user)}">
      <div class="profile-pattern" aria-hidden="true">✦</div>
      <div class="social-profile-main"><span class="social-avatar">${initials(user.name)}</span><div class="social-identity"><div class="profile-kicker">${readOnly ? 'Perfil do aluno · visualização administrativa' : 'Meu perfil de leitor'}</div><h1>${esc(user.name)}</h1><div class="profile-tags"><span>${user.classroom ? esc(user.classroom) : 'Turma não informada'}</span><span>RA ${esc(user.ra)}</span><span>Nível ${stats.level}</span></div><p>${esc(user.bio || 'Conte um pouco sobre sua vibe literária e os tipos de história que você curte.')}</p></div><div class="profile-actions">${readOnly ? '<span class="profile-save-confirm">Somente leitura</span>' : `${ui.profileSavedAt ? '<span class="profile-save-confirm">✓ Alterações salvas</span>' : ''}<button class="profile-edit-btn" data-action="open-profile-form">✎ Editar perfil</button>`}</div></div>
      <div class="hero-xp"><div><strong>${esc(readingLevelName(stats.level))}</strong><span>${stats.levelXp} / 300 XP neste nível</span></div><div class="hero-xp-track"><i style="width:${stats.progress}%"></i></div><b>${stats.xp} XP</b></div>
    </section>
    <div class="profile-stat-grid">
      <article><span class="profile-stat-icon">↗</span><div><strong>${stats.picked.length}</strong><small>livros pegos</small></div></article>
      <article><span class="profile-stat-icon">✓</span><div><strong>${stats.returned.length}</strong><small>leituras concluídas</small></div></article>
      <article><span class="profile-stat-icon">⌁</span><div><strong>${stats.uniqueSubjects}</strong><small>assuntos explorados</small></div></article>
      <article><span class="profile-stat-icon">◆</span><div><strong>${unlocked}/${stats.badges.length}</strong><small>conquistas</small></div></article>
    </div>
    <p class="profile-activity-summary">${stats.favoriteCount} favoritos · ${stats.viewedCount} livros visualizados · ${stats.activityDays} dias de atividade de leitura</p>
    <div class="profile-content-grid">
      <section class="profile-panel favorite-panel"><div class="profile-panel-head"><div><span class="panel-eyebrow">♥ Sua estante</span><h2>Livro favorito</h2></div>${favorite ? `<button class="profile-text-btn" data-action="open-book-detail" data-book-id="${esc(favorite.id)}">Ver livro →</button>` : ''}</div>${favorite ? `<div class="featured-profile-book"><img src="${esc(favorite.cover)}" alt="Capa de ${esc(favorite.title)}"><div><span class="book-subject-pill">${esc(favorite.subject)}</span><h3>${esc(favorite.title)}</h3><p>${esc(authorLabel(favorite.authorFirst, favorite.authorLast))}</p><small>O livro que representa seu gosto por histórias.</small></div></div>` : `<div class="profile-empty"><span>♡</span><div><strong>Sua estante ainda está vazia</strong><p>Edite o perfil e escolha um livro favorito do catálogo.</p></div></div>`}</section>
      <section class="profile-panel"><div class="profile-panel-head"><div><span class="panel-eyebrow">◷ Retrospectiva</span><h2>Livro mais lido</h2></div></div>${mostRead ? `<div class="most-read-book"><img src="${esc(mostRead.cover)}" alt="Capa de ${esc(mostRead.title)}"><div><span class="mini-ranking">#1 no seu histórico</span><h3>${esc(mostRead.title)}</h3><p>${stats.mostReadCount} ${stats.mostReadCount === 1 ? 'retirada registrada' : 'retiradas registradas'}</p></div></div>` : `<div class="profile-empty"><span>◷</span><div><strong>A história começa agora</strong><p>Seu livro mais lido aparecerá depois da primeira retirada.</p></div></div>`}</section>
    </div>
    <section class="profile-panel achievements-panel"><div class="profile-panel-head"><div><span class="panel-eyebrow">✦ Desafios</span><h2>Conquistas de leitura</h2><p>Continue lendo para liberar novos selos.</p></div><span class="achievement-count">${unlocked} desbloqueadas</span></div><div class="badge-grid">${stats.badges.map(badge => `<article class="reader-badge ${badge.unlocked ? 'unlocked' : 'locked'}"><span>${badge.icon}</span><div><strong>${esc(badge.name)}</strong><small>${esc(badge.description)}</small><small class="badge-progress">Progresso: ${esc(badge.progressLabel)}</small></div>${badge.unlocked ? `<i>Conquistado${badge.unlockedAt ? ` · ${esc(formatDate(badge.unlockedAt))}` : ''}</i>` : '<i>Bloqueado</i>'}</article>`).join('')}</div></section>
     ${readOnly ? `<section class="profile-panel admin-profile-account"><div class="profile-panel-head"><div><span class="panel-eyebrow">♙ Cadastro</span><h2>Informações da conta</h2><p>Dados registrados no sistema da biblioteca.</p></div><span class="tag ${user.active ? 'green' : 'red'}">${user.active ? 'Ativo' : 'Bloqueado'}</span></div><div class="admin-profile-account-grid"><div><span>E-mail</span><strong>${esc(user.email || 'Não informado')}</strong></div><div><span>Perfil</span><strong>${esc(userRoleLabel(user.role))}</strong></div><div><span>RA / login</span><strong>${esc(user.ra || '—')}</strong></div><div><span>Cadastro</span><strong>${formatDate(user.createdAt || user.criado_em, true)}</strong></div>${user.teacherRequestStatus ? `<div><span>Solicitação de professor</span><strong>${esc(teacherRequestStatusLabel(user.teacherRequestStatus))}</strong></div>` : ''}</div></section>${renderAdminStudentHistory(user, allReservations)}` : '<section class="xp-guide"><span>⚡</span><div><strong>Como ganhar XP?</strong><p>Cada livro retirado vale 60 XP. Quando a devolução é concluída, ele passa a valer 120 XP. Reservas e cancelamentos não geram pontos.</p></div></section>'}
   </div>`;
}

function renderAdminStudentHistory(user, reservations) {
  const history = reservations.filter(item => ['RETIRADO', 'DEVOLVIDO'].includes(item.status));
  return `<section class="profile-panel admin-profile-history"><div class="profile-panel-head"><div><span class="panel-eyebrow">◷ Histórico</span><h2>Livros e empréstimos</h2><p>${history.length} registro${history.length === 1 ? '' : 's'} de retirada ou devolução.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Livro</th><th>Retirada</th><th>Devolução prevista</th><th>Devolução</th><th>Status</th></tr></thead><tbody>${history.length ? history.map(item => { const book = bookOrPlaceholder(item.bookId); return `<tr><td><div class="table-book"><img class="table-cover" src="${esc(book.cover)}" alt=""><div><strong>${esc(book.title)}</strong><span style="display:block;color:var(--muted);font-size:11px">${esc(authorLabel(book.authorFirst, book.authorLast))}</span></div></div></td><td>${formatDate(item.pickupDate)}</td><td>${formatDate(item.dueDate)}</td><td>${formatDate(item.returnDate)}</td><td><span class="tag ${statusClass(item.status)}">${statusLabel(item.status)}</span></td></tr>`; }).join('') : `<tr><td colspan="5">${renderEmpty('◷', 'Nenhum empréstimo registrado.')}</td></tr>`}</tbody></table></div></section>`;
}

function renderStudentHome(user) {
  const active = reservationsForUser(user.id).filter(res => ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status));
  const waiting = active.filter(res => res.status === 'AGUARDANDO');
  const history = reservationsForUser(user.id).filter(res => ['RETIRADO', 'DEVOLVIDO'].includes(res.status));
  return `<div class="hero"><div class="hero-content"><p class="eyebrow" style="color:#a9cbff">Olá, ${esc(user.name.split(' ')[0])}!</p><h1>Que história você quer <span>descobrir</span> hoje?</h1><p>Pesquise no acervo da biblioteca, confira a disponibilidade e reserve seu próximo livro.</p><form class="hero-search" id="hero-search"><input name="query" placeholder="Pesquise por título, autor, assunto ou editora..."><button class="primary-btn" type="submit">Pesquisar</button></form></div></div>
    ${renderStudentNotices(user)}${renderReadingPulse(user)}${renderPickupNotice()}
    <div class="section-head"><h2>Livros em destaque</h2><a href="#" data-view="catalog">Ver catálogo completo →</a></div><div class="book-grid">${db.books.slice(0, 4).map(renderBookCard).join('')}</div>
    <div style="margin-top:32px" class="stat-grid"><div class="stat-card"><div class="stat-top"><span>Reservas ativas</span><span class="stat-icon">▣</span></div><div class="stat-value">${active.filter(res => ['RESERVADO', 'RETIRADO'].includes(res.status)).length}</div><div class="stat-note">livros reservados ou retirados</div></div><div class="stat-card"><div class="stat-top"><span>Na fila de espera</span><span class="stat-icon">⇄</span></div><div class="stat-value">${waiting.length}</div><div class="stat-note">aguardando sua vez</div></div><div class="stat-card"><div class="stat-top"><span>Histórico</span><span class="stat-icon">◷</span></div><div class="stat-value">${history.length}</div><div class="stat-note">empréstimos registrados</div></div><div class="stat-card"><div class="stat-top"><span>Acervo total</span><span class="stat-icon">▤</span></div><div class="stat-value">${db.books.reduce((sum, book) => sum + Number(book.total), 0)}</div><div class="stat-note">exemplares na biblioteca</div></div></div>`;
}

function renderStudentNotices(user) {
  const notices = userNotifications().filter(item => item.unread).slice(0, 2);
  const requestNotice = user.teacherRequestStatus === 'PENDENTE'
    ? '<div class="notice-banner"><span>⏳</span><div><strong>Solicitação de professor em análise</strong>A administração recebeu seu pedido. Enquanto estiver pendente, sua conta continua com as permissões de aluno.</div></div>'
    : user.teacherRequestStatus === 'RECUSADA'
      ? '<div class="notice-banner"><span>!</span><div><strong>Solicitação de professor recusada</strong>Você pode continuar usando sua conta de aluno normalmente.</div></div>'
      : '';
  return requestNotice + notices.map(item => `<div class="notice-banner"><span>◉</span><div><strong>${esc(item.title)}</strong>${esc(item.message)}</div></div>`).join('');
}

function renderAdminDashboard() {
  const totalCopies = db.books.reduce((sum, book) => sum + Number(book.total), 0);
  const available = db.books.reduce((sum, book) => sum + availableCopies(book), 0);
  const pending = db.reservations.filter(res => ['RESERVADO', 'AGUARDANDO'].includes(res.status));
  const queues = db.reservations.filter(res => res.status === 'AGUARDANDO');
  const loans = db.reservations.filter(res => res.status === 'RETIRADO');
  const recent = [...db.reservations].sort((a, b) => new Date(b.reservedAt) - new Date(a.reservedAt)).slice(0, 5);
  return `<div class="page-title-row"><div><p class="eyebrow">Painel da biblioteca</p><h1>Visão geral</h1><p class="subtitle">Acompanhe o funcionamento do acervo em um só lugar.</p></div><button class="primary-btn" data-action="open-book-form">＋ Cadastrar livro</button></div>
    <div class="stat-grid"><div class="stat-card"><div class="stat-top"><span>Livros cadastrados</span><span class="stat-icon">▤</span></div><div class="stat-value">${db.books.length}</div><div class="stat-note">${totalCopies} exemplares no acervo</div></div><div class="stat-card"><div class="stat-top"><span>Disponíveis agora</span><span class="stat-icon">◫</span></div><div class="stat-value">${available}</div><div class="stat-note">de ${totalCopies} exemplares</div></div><div class="stat-card"><div class="stat-top"><span>Reservas pendentes</span><span class="stat-icon">▣</span></div><div class="stat-value">${pending.length}</div><div class="stat-note">${queues.length} aguardando na fila</div></div><div class="stat-card"><div class="stat-top"><span>Empréstimos ativos</span><span class="stat-icon">↗</span></div><div class="stat-value">${loans.length}</div><div class="stat-note">acompanhe as devoluções</div></div></div>
    <div class="dashboard-grid"><section class="panel"><div class="panel-header"><div><h3>Atividade recente</h3><p>Últimas reservas e movimentações</p></div><a href="#" data-view="admin-reservations">Ver todas →</a></div>${recent.length ? recent.map(res => renderRecentReservation(res)).join('') : renderEmpty('▣', 'Nenhuma movimentação ainda.')}</section><section class="panel"><div class="panel-header"><div><h3>Fila de espera</h3><p>Livros aguardando atendimento</p></div><a href="#" data-view="admin-queues">Gerenciar →</a></div>${queues.length ? renderQueueSummary() : renderEmpty('⇄', 'Nenhuma pessoa na fila.')}</section></div>
    <section class="panel schedule-panel"><div class="panel-header"><div><h3>Dias de atendimento</h3><p>Informe quando a bibliotecária estará na escola para retirada dos livros.</p></div></div><div class="schedule-options">${WEEK_DAYS.map(day => `<label class="schedule-day"><input type="checkbox" data-schedule-day="${day.key}" ${db.librarySchedule?.[day.key] ? 'checked' : ''}><span>${day.label}</span></label>`).join('')}</div></section>`;
}

function renderRecentReservation(res) {
  const book = getBook(res.bookId); const user = getUser(res.userId);
  return `<div class="list-row"><span class="avatar">${initials(user?.name)}</span><div class="row-main"><strong>${esc(user?.name || 'Usuário removido')}</strong><span>${esc(book?.title || 'Livro removido')} · ${formatDate(res.reservedAt)}</span></div><span class="tag ${statusClass(res.status)}">${statusLabel(res.status)}</span></div>`;
}

function renderQueueSummary() {
  const groups = [...new Set(db.reservations.filter(res => res.status === 'AGUARDANDO').map(res => res.bookId))];
  return groups.slice(0, 4).map(bookId => { const book = bookOrPlaceholder(bookId); const count = waitingForBook(bookId).length; return `<div class="list-row"><span class="stat-icon">⇄</span><div class="row-main"><strong>${esc(book.title)}</strong><span>${count} ${count === 1 ? 'pessoa' : 'pessoas'} aguardando</span></div><span class="tag yellow">${count}</span></div>`; }).join('');
}

function bookMatches(book, query) {
  const haystack = [book.title, authorLabel(book.authorFirst, book.authorLast), book.subject, book.publisher, book.registrationNumber, book.isbn].join(' ').toLowerCase();
  return !query || haystack.includes(query.toLowerCase());
}

function filteredBooks(query = ui.catalogQuery, genre = ui.catalogGenre, availability = ui.catalogAvailability) {
  return db.books.filter(book => bookMatches(book, query) && (genre === 'Todos' || book.subject === genre) && (availability === 'Todos' || (availability === 'Disponíveis' ? availableCopies(book) > 0 : availableCopies(book) === 0)));
}

function renderCatalog() {
  const subjects = [...new Set(db.books.map(book => book.subject))].sort();
  const books = filteredBooks();
  const start = (ui.catalogPage - 1) * CATALOG_PAGE_SIZE;
  const visibleBooks = books.slice(start, start + CATALOG_PAGE_SIZE);
  if (ui.catalogPage > Math.max(1, Math.ceil(books.length / CATALOG_PAGE_SIZE))) ui.catalogPage = 1;
  return `<div class="page-title-row"><div><p class="eyebrow">Explore o acervo</p><h1>Catálogo de livros</h1><p class="subtitle">Encontre por título, autor, assunto, editora ou número de tombo.</p></div></div>
    <div class="catalog-layout"><aside class="filter-box"><h3>Filtros</h3><div class="field"><label for="catalog-subject">Assunto</label><select id="catalog-subject" data-catalog-filter="subject"><option>Todos</option>${subjects.map(subject => `<option ${ui.catalogGenre === subject ? 'selected' : ''}>${esc(subject)}</option>`).join('')}</select></div><div class="field"><label for="catalog-availability">Disponibilidade</label><select id="catalog-availability" data-catalog-filter="availability"><option ${ui.catalogAvailability === 'Todos' ? 'selected' : ''}>Todos</option><option ${ui.catalogAvailability === 'Disponíveis' ? 'selected' : ''}>Disponíveis</option><option ${ui.catalogAvailability === 'Indisponíveis' ? 'selected' : ''}>Indisponíveis</option></select></div></aside><section><form class="toolbar" id="catalog-search"><input class="search-input" name="query" value="${esc(ui.catalogQuery)}" placeholder="Pesquisar livros..."><button class="primary-btn" type="submit">Pesquisar</button></form><p class="results-line">${books.length} ${books.length === 1 ? 'livro encontrado' : 'livros encontrados'}</p><div class="book-grid">${visibleBooks.length ? visibleBooks.map(renderBookCard).join('') : renderEmpty('⌕', 'Nenhum livro encontrado', 'Tente mudar os termos ou filtros da pesquisa.')}</div>${renderPagination(ui.catalogPage, books.length, CATALOG_PAGE_SIZE, 'catalog-page')}</section></div>`;
}

function renderBookCard(book) {
  const available = availableCopies(book);
  return `<article class="book-card"><div class="cover-wrap"><img src="${esc(book.cover)}" alt="Capa de ${esc(book.title)}"><span class="availability ${available === 0 ? 'wait' : ''}">${available > 0 ? `${available} ${available > 1 ? 'disponíveis' : 'disponível'}` : 'Indisponível'}</span></div><div class="book-info"><h3 title="${esc(book.title)}">${esc(book.title)}</h3><div class="author">${esc(authorLabel(book.authorFirst, book.authorLast))}</div><div class="book-meta"><span>${esc(book.subject)}</span><strong>${book.year || '—'}</strong></div></div><button class="secondary-btn card-action" data-action="open-book-detail" data-book-id="${esc(book.id)}">Ver detalhes</button></article>`;
}

function renderEmpty(icon, title, subtitle = '') { return `<div class="empty"><div><div class="empty-icon">${icon}</div><strong>${esc(title)}</strong>${subtitle ? `<div style="margin-top:4px;font-size:12px">${esc(subtitle)}</div>` : ''}</div></div>`; }

function renderStudentReservations(user) {
  const reservations = reservationsForUser(user.id).filter(res => ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status));
  return `<div class="page-title-row"><div><p class="eyebrow">Área do usuário</p><h1>Minhas reservas</h1><p class="subtitle">Acompanhe reservas, retiradas e sua posição nas filas.</p></div><button class="secondary-btn" data-view="catalog">＋ Encontrar um livro</button></div>${renderPickupNotice()}<section class="panel">${reservations.length ? reservations.map(renderStudentReservation).join('') : renderEmpty('▣', 'Você não possui reservas ativas.', 'Explore o catálogo para encontrar uma nova leitura.')}</section>`;
}

function renderStudentReservation(res) {
  const book = bookOrPlaceholder(res.bookId); const waiting = res.status === 'AGUARDANDO' ? waitingForBook(res.bookId) : []; const position = waiting.findIndex(item => item.id === res.id) + 1;
  return `<div class="reservation-card"><img src="${esc(book.cover)}" alt="Capa de ${esc(book.title)}"><div class="row-main"><strong>${esc(book.title)}</strong><span>${esc(authorLabel(book.authorFirst, book.authorLast))} · ${esc(book.registrationNumber)}</span><div style="margin-top:8px"><span class="tag ${statusClass(res.status)}">${statusLabel(res.status)}</span>${res.status === 'AGUARDANDO' ? `<span style="margin-left:7px;color:var(--muted);font-size:11px">${position - 1} ${position - 1 === 1 ? 'pessoa' : 'pessoas'} na sua frente</span>` : ''}</div></div><div class="res-side">${res.status === 'RETIRADO' ? `<strong style="font-size:12px">Devolver até</strong><small>${formatDate(res.dueDate)}</small>` : `<strong style="font-size:12px">${formatDate(res.reservedAt)}</strong><small>${res.status === 'AGUARDANDO' ? `posição ${position}` : 'data da reserva'}</small>`}${['RESERVADO', 'AGUARDANDO'].includes(res.status) ? `<button class="danger-btn" style="margin-top:8px;padding:6px 8px;font-size:10px" data-action="cancel-reservation" data-res-id="${esc(res.id)}">Cancelar</button>` : ''}</div></div>`;
}

function renderStudentHistory(user) {
  const history = reservationsForUser(user.id).filter(res => ['RETIRADO', 'DEVOLVIDO'].includes(res.status));
  return `<div class="page-title-row"><div><p class="eyebrow">Área do usuário</p><h1>Meu histórico</h1><p class="subtitle">Todos os empréstimos que você já realizou.</p></div></div><section class="panel"><div class="panel-header"><div><h3>Histórico de empréstimos</h3><p>${history.length} registros encontrados</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Livro</th><th>Retirada</th><th>Devolução prevista</th><th>Devolução</th><th>Status</th></tr></thead><tbody>${history.length ? history.map(res => { const book = bookOrPlaceholder(res.bookId); return `<tr><td><div class="table-book"><img class="table-cover" src="${esc(book.cover)}" alt=""><div><strong>${esc(book.title)}</strong><span style="display:block;color:var(--muted);font-size:11px">${esc(authorLabel(book.authorFirst, book.authorLast))}</span></div></div></td><td>${formatDate(res.pickupDate)}</td><td>${formatDate(res.dueDate)}</td><td>${formatDate(res.returnDate)}</td><td><span class="tag ${statusClass(res.status)}">${statusLabel(res.status)}</span></td></tr>`; }).join('') : `<tr><td colspan="5">${renderEmpty('◷', 'Seu histórico ainda está vazio.')}</td></tr>`}</tbody></table></div></section>`;
}

function renderAdminBooks() {
  const books = db.books.filter(book => bookMatches(book, ui.adminBookQuery));
  const start = (ui.adminBookPage - 1) * ADMIN_BOOK_PAGE_SIZE;
  const visibleBooks = books.slice(start, start + ADMIN_BOOK_PAGE_SIZE);
  if (ui.adminBookPage > Math.max(1, Math.ceil(books.length / ADMIN_BOOK_PAGE_SIZE))) ui.adminBookPage = 1;
  return `<div class="page-title-row"><div><p class="eyebrow">Administração</p><h1>Gerenciar livros</h1><p class="subtitle">Cadastre, edite e acompanhe os exemplares do acervo.</p></div><button class="primary-btn" data-action="open-book-form">＋ Cadastrar livro</button></div><div class="toolbar"><input class="search-input" data-admin-book-search value="${esc(ui.adminBookQuery)}" placeholder="Pesquisar por título, autor, tombo ou assunto..."><span class="tag gray">${books.length} livros</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Livro</th><th>Número de tombo</th><th>Assunto</th><th>Disponíveis</th><th>Ações</th></tr></thead><tbody>${books.length ? visibleBooks.map(book => { const available = availableCopies(book); return `<tr><td><div class="table-book"><img class="table-cover" src="${esc(book.cover)}" alt=""><div><strong>${esc(book.title)}</strong><span style="display:block;color:var(--muted);font-size:11px">${esc(authorLabel(book.authorFirst, book.authorLast))} · ${esc(book.publisher)}</span></div></div></td><td><strong>${esc(book.registrationNumber || '—')}</strong><span style="display:block;color:var(--muted);font-size:11px">ISBN: ${esc(book.isbn || 'não informado')}</span></td><td>${esc(book.subject)}</td><td><span class="tag ${available ? 'green' : 'yellow'}">${available}/${book.total}</span></td><td><div class="actions"><button data-action="open-book-form" data-book-id="${esc(book.id)}">Editar</button><button class="danger" data-action="delete-book" data-book-id="${esc(book.id)}">Excluir</button></div></td></tr>`; }).join('') : `<tr><td colspan="5">${renderEmpty('▦', 'Nenhum livro encontrado.')}</td></tr>`}</tbody></table></div>${renderPagination(ui.adminBookPage, books.length, ADMIN_BOOK_PAGE_SIZE, 'admin-book-page')}`;
}

function renderAdminReservations() {
  const status = ui.reservationStatus;
  const reservations = [...db.reservations].filter(res => status === 'TODOS' || res.status === status).sort((a, b) => new Date(b.reservedAt) - new Date(a.reservedAt));
  return `<div class="page-title-row"><div><p class="eyebrow">Administração</p><h1>Reservas e empréstimos</h1><p class="subtitle">Registre retiradas e devoluções dos usuários.</p></div><button class="primary-btn" data-action="open-admin-loan-form">＋ Registrar por usuário</button></div><div class="toolbar"><select class="filter-select" data-reservation-filter><option value="TODOS" ${status === 'TODOS' ? 'selected' : ''}>Todos os status</option><option value="RESERVADO" ${status === 'RESERVADO' ? 'selected' : ''}>Reservado</option><option value="AGUARDANDO" ${status === 'AGUARDANDO' ? 'selected' : ''}>Aguardando</option><option value="RETIRADO" ${status === 'RETIRADO' ? 'selected' : ''}>Retirado</option><option value="DEVOLVIDO" ${status === 'DEVOLVIDO' ? 'selected' : ''}>Devolvido</option></select><span class="tag gray">${reservations.length} registros</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Usuário</th><th>Livro</th><th>Reserva</th><th>Status</th><th>Datas</th><th>Ações</th></tr></thead><tbody>${reservations.length ? reservations.map(res => { const user = getUser(res.userId); const book = bookOrPlaceholder(res.bookId); const isOverdue = res.status === 'RETIRADO' && res.dueDate && new Date(res.dueDate) < new Date(); return `<tr><td><strong>${esc(user?.name || 'Usuário removido')}</strong><span style="display:block;color:var(--muted);font-size:11px">RA ${esc(user?.ra || '—')}</span></td><td><div class="table-book"><img class="table-cover" src="${esc(book.cover)}" alt=""><div><strong>${esc(book.title)}</strong><span style="display:block;color:var(--muted);font-size:11px">${esc(book.registrationNumber || '—')}</span></div></div></td><td>${formatDate(res.reservedAt)}</td><td><span class="tag ${statusClass(res.status)}">${statusLabel(res.status)}</span>${isOverdue ? '<span class="tag red" style="margin-left:5px">Atrasado</span>' : ''}</td><td><span style="display:block">Retirada: ${formatDate(res.pickupDate)}</span><span style="display:block;color:var(--muted);font-size:11px">Devolução: ${formatDate(res.returnDate || res.dueDate)}</span></td><td><div class="actions">${res.status === 'RESERVADO' ? `<button class="green" data-action="pickup-reservation" data-res-id="${res.id}">Registrar retirada</button>` : ''}${res.status === 'RETIRADO' ? `<button class="green" data-action="return-reservation" data-res-id="${res.id}">Registrar devolução</button>` : ''}${res.status === 'AGUARDANDO' ? `<button data-action="open-queue" data-book-id="${res.bookId}">Ver fila</button>` : ''}</div></td></tr>`; }).join('') : `<tr><td colspan="6">${renderEmpty('▣', 'Nenhuma reserva neste filtro.')}</td></tr>`}</tbody></table></div>`;
}

function renderAdminQueues() {
  const bookIds = [...new Set(db.reservations.filter(res => res.status === 'AGUARDANDO').map(res => res.bookId))];
  return `<div class="page-title-row"><div><p class="eyebrow">Administração</p><h1>Filas de espera</h1><p class="subtitle">A ordem é definida automaticamente pela data de solicitação.</p></div></div>${bookIds.length ? bookIds.map(bookId => { const book = bookOrPlaceholder(bookId); const queue = waitingForBook(bookId); const available = availableCopies(book); return `<section class="queue-card"><div class="queue-book"><img src="${esc(book.cover)}" alt=""><div><strong>${esc(book.title)}</strong><span>${queue.length} ${queue.length === 1 ? 'pessoa aguardando' : 'pessoas aguardando'} · ${available} exemplar${available === 1 ? '' : 'es'} disponível${available === 1 ? '' : 'is'}</span></div>${available > 0 ? `<button class="secondary-btn" style="margin-left:auto" data-action="promote-next" data-book-id="${book.id}">Promover próximo</button>` : ''}</div><div class="queue-list">${queue.map((res, index) => { const user = getUser(res.userId); return `<div class="queue-person"><span class="position">${index + 1}</span><strong>${esc(user?.name || 'Usuário removido')}</strong><span style="color:var(--muted)">RA ${esc(user?.ra || '—')}</span><small>${formatDate(res.reservedAt, true)}</small></div>`; }).join('')}</div></section>`; }).join('') : `<section class="panel">${renderEmpty('⇄', 'Nenhuma fila de espera ativa.')}</section>`}`;
}

function renderAdminUsers() {
  const query = ui.userQuery.toLowerCase();
  const users = db.users.filter(user => !query || `${user.name} ${user.ra} ${user.email}`.toLowerCase().includes(query));
  return `<div class="page-title-row"><div><p class="eyebrow">Administração</p><h1>Usuários cadastrados</h1><p class="subtitle">Consulte alunos, professores e externos com acesso à biblioteca.</p></div><button class="primary-btn" data-action="open-user-form">＋ Criar usuário</button></div><div class="toolbar"><input class="search-input" data-user-search value="${esc(ui.userQuery)}" placeholder="Pesquisar por nome, RA ou e-mail..."><span class="tag gray">${users.length} usuários</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Usuário</th><th>RA / Perfil</th><th>Contato</th><th>Movimentações</th><th>Status</th><th>Ações</th></tr></thead><tbody>${users.map(user => { const movements = db.reservations.filter(res => res.userId === user.id).length; const profileButton = user.role === 'ALUNO' ? `<button class="green" data-action="open-admin-student-profile" data-user-id="${esc(user.id)}">Ver perfil</button>` : ''; const management = user.id !== currentUser().id ? `<button class="${user.active ? '' : 'green'}" data-action="toggle-user" data-user-id="${esc(user.id)}">${user.active ? 'Bloquear' : 'Reativar'}</button><button class="danger" data-action="delete-user" data-user-id="${esc(user.id)}">Excluir</button>` : '<span style="color:var(--muted);font-size:11px">Conta atual</span>'; return `<tr><td><div class="table-book"><span class="avatar ${user.role === 'ADM' ? 'orange' : ''}">${initials(user.name)}</span><div><strong>${esc(user.name)}</strong><span style="display:block;color:var(--muted);font-size:11px">${userRoleLabel(user.role)}</span></div></div></td><td><strong>${esc(user.ra)}</strong><span style="display:block;color:var(--muted);font-size:11px">${userRoleLabel(user.role)}</span></td><td>${esc(user.email || '—')}</td><td>${movements} registro${movements === 1 ? '' : 's'}</td><td><span class="tag ${user.active ? 'green' : 'red'}">${user.active ? 'Ativo' : 'Bloqueado'}</span></td><td><div class="actions">${profileButton}${management}</div></td></tr>`; }).join('')}</tbody></table></div>`;
}

function teacherRequestStatusLabel(status) {
  return ({ PENDENTE: 'Pendente', APROVADA: 'Aprovada', RECUSADA: 'Recusada' }[status] || status || '—');
}

function teacherRequestStatusClass(status) {
  return ({ PENDENTE: 'yellow', APROVADA: 'green', RECUSADA: 'red' }[status] || 'gray');
}

function renderAdminTeacherRequests() {
  const requests = Array.isArray(db.teacherRequests) ? db.teacherRequests : [];
  return `<div class="page-title-row"><div><p class="eyebrow">Administração</p><h1>Solicitações de professores</h1><p class="subtitle">Revise pedidos antes de liberar permissões de professor.</p></div></div><section class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>Usuário</th><th>E-mail</th><th>Data da solicitação</th><th>Status</th><th>Ações</th></tr></thead><tbody>${requests.length ? requests.map(request => { const requestedUser = getUser(request.userId) || getUser(`mysql-user-${request.userId}`); return `<tr><td><strong>${esc(request.name)}</strong><span style="display:block;color:var(--muted);font-size:11px">RA ${esc(requestedUser?.ra || '—')}</span></td><td>${esc(request.email)}</td><td>${formatDate(request.requestedAt, true)}</td><td><span class="tag ${teacherRequestStatusClass(request.status)}">${teacherRequestStatusLabel(request.status)}</span></td><td><div class="actions">${request.status === 'PENDENTE' ? `<button class="green" data-action="approve-teacher-request" data-request-id="${esc(request.id)}">Aprovar</button><button class="danger" data-action="reject-teacher-request" data-request-id="${esc(request.id)}">Recusar</button>` : '<span style="color:var(--muted);font-size:11px">Decidida</span>'}</div></td></tr>`; }).join('') : `<tr><td colspan="5">${renderEmpty('✓', 'Nenhuma solicitação de professor.')}</td></tr>`}</tbody></table></div></section>`;
}

function renderAdminStudentProfileModal(modal) {
  if (modal.loading) return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal large" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Administração</p><h2>Carregando perfil</h2><p>Consultando os dados protegidos do aluno.</p></div><button class="icon-btn" data-action="close-modal" aria-label="Fechar">×</button></div><div class="modal-body">${renderEmpty('◌', 'Carregando perfil…')}</div></div></div>`;
  const profile = modal.profile;
  if (!profile?.user) return '';
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal large admin-student-profile-modal" role="dialog" aria-modal="true" aria-labelledby="admin-student-profile-title"><div class="modal-header"><div><p class="eyebrow">Administração · perfil do aluno</p><h2 id="admin-student-profile-title">${esc(profile.user.name)}</h2><p>Consulta protegida para a equipe da biblioteca.</p></div><button class="icon-btn" data-action="close-modal" aria-label="Fechar">×</button></div><div class="modal-body">${renderStudentProfile(profile.user, { readOnly: true, reservations: profile.reservations || [] })}</div><div class="modal-footer"><button class="ghost-btn" type="button" data-action="close-modal">Fechar perfil</button><button class="primary-btn" type="button" data-action="open-admin-student-profile-edit">✎ Editar perfil</button></div></div></div>`;
}

function renderAdminStudentProfileFormModal(modal) {
  const profile = modal.profile;
  const user = profile?.user;
  if (!user || user.role !== 'ALUNO') return '';
  const books = db.books.slice().sort((a, b) => a.title.localeCompare(b.title));
  const favoriteIds = new Set(normalizeIdList(user.favoriteBookIds || []).concat(user.favoriteBookId ? [String(user.favoriteBookId)] : []));
  const themes = [['blue', 'Azul'], ['violet', 'Violeta'], ['orange', 'Laranja'], ['green', 'Verde'], ['rose', 'Rosa'], ['cyan', 'Ciano']];
  return `<div class="modal-backdrop show"><div class="modal large" role="dialog" aria-modal="true" aria-labelledby="admin-student-profile-form-title"><div class="modal-header"><div><p class="eyebrow">Administração · editar perfil</p><h2 id="admin-student-profile-form-title">${esc(user.name)}</h2><p>As alterações serão aplicadas ao perfil do aluno.</p></div><button class="icon-btn" data-action="close-modal" aria-label="Fechar">×</button></div><form id="admin-student-profile-form" data-user-id="${esc(user.id)}"><div class="modal-body"><div class="form-grid"><div class="field"><label for="admin-profile-classroom">Sala / turma *</label><select id="admin-profile-classroom" name="classroom" required><option value="">Selecione a turma</option>${CLASSROOMS.map(room => `<option value="${room}" ${user.classroom === room ? 'selected' : ''}>${room}</option>`).join('')}</select></div><div class="field"><label for="admin-profile-favorite">Livro favorito em destaque</label><select id="admin-profile-favorite" name="favoriteBookId"><option value="">Ainda não escolheu</option>${books.map(book => `<option value="${esc(book.id)}" ${String(user.favoriteBookId) === String(book.id) ? 'selected' : ''}>${esc(book.title)}</option>`).join('')}</select></div><div class="field full"><fieldset class="favorite-field"><legend>Livros favoritos</legend><p class="inline-help">Marque vários livros se desejar. O destaque deve estar entre os marcados.</p><div class="favorite-multi-grid">${books.length ? books.map(book => `<label class="favorite-choice"><input type="checkbox" name="favoriteBookIds" value="${esc(book.id)}" ${favoriteIds.has(String(book.id)) ? 'checked' : ''}><span>${esc(book.title)}</span></label>`).join('') : '<p class="inline-help">Nenhum livro cadastrado.</p>'}</div></fieldset></div><div class="field full"><label for="admin-profile-bio">Informações do perfil</label><textarea id="admin-profile-bio" name="bio" maxlength="240" placeholder="Descrição do perfil">${esc(user.bio || '')}</textarea><p class="inline-help">Até 240 caracteres.</p></div><fieldset class="theme-field full"><legend>Tema do perfil</legend><div class="theme-options">${themes.map(([value, label]) => `<label class="theme-choice profile-theme-${value}"><input type="radio" name="profileTheme" value="${value}" ${user.profileTheme === value ? 'checked' : ''}><span aria-hidden="true"></span><b>${label}</b></label>`).join('')}</div></fieldset></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Salvar alterações</button></div></form></div></div>`;
}

function renderModal(modal) {
  if (modal.type === 'detail') return renderDetailModal(getBook(modal.bookId));
  if (modal.type === 'book-form') return renderBookFormModal(modal.bookId ? getBook(modal.bookId) : null);
  if (modal.type === 'user-form') return renderUserFormModal();
  if (modal.type === 'register-form') return renderRegisterFormModal();
  if (modal.type === 'recovery-form') return renderRecoveryModal();
  if (modal.type === 'admin-loan-form') return renderAdminLoanFormModal();
  if (modal.type === 'profile-form') return renderProfileFormModal();
  if (modal.type === 'admin-student-profile') return renderAdminStudentProfileModal(modal);
  if (modal.type === 'admin-student-profile-form') return renderAdminStudentProfileFormModal(modal);
  return '';
}

function renderDetailModal(book) {
  if (!book) return '';
  const user = currentUser(); const available = availableCopies(book); const ownActive = user && db.reservations.find(res => res.userId === user.id && res.bookId === book.id && ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status)); const position = ownActive?.status === 'AGUARDANDO' ? waitingForBook(book.id).findIndex(res => res.id === ownActive.id) + 1 : 0;
  const favoriteIds = new Set(normalizeIdList(user?.favoriteBookIds || []).concat(user?.favoriteBookId ? [String(user.favoriteBookId)] : []));
  const isFavorite = favoriteIds.has(String(book.id));
  const favoriteAction = user?.role === 'ALUNO' ? `<button class="secondary-btn" data-action="toggle-favorite" data-book-id="${esc(book.id)}">${isFavorite ? '♥ Remover dos favoritos' : '♡ Adicionar aos favoritos'}</button>` : '';
  let action = '';
  if (canBorrow(user)) {
    if (ownActive?.status === 'AGUARDANDO') action = `<button class="secondary-btn" disabled>Você está na fila · posição ${position}</button>`;
    else if (ownActive) action = `<button class="secondary-btn" disabled>Você já possui este livro</button>`;
    else action = `<button class="primary-btn" data-action="reserve-book" data-book-id="${book.id}">${available > 0 ? 'Reservar livro' : 'Entrar na fila'}</button>`;
  }
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal large" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Detalhes do livro</p><h2>${esc(book.title)}</h2><p>${esc(book.registrationNumber)} · ${esc(book.publisher)}</p></div><button class="icon-btn" data-action="close-modal">×</button></div><div class="modal-body"><div class="detail-layout"><img class="detail-cover" src="${esc(book.cover)}" alt="Capa de ${esc(book.title)}"><div><h2>${esc(book.title)}</h2><p class="detail-author">${esc(authorLabel(book.authorFirst, book.authorLast))}</p><p class="detail-description">${esc(book.description || 'Sem descrição cadastrada.')}</p><div class="detail-specs"><div class="detail-spec"><span>Assunto</span><strong>${esc(book.subject)}</strong></div><div class="detail-spec"><span>Ano</span><strong>${book.year || '—'}</strong></div><div class="detail-spec"><span>Páginas</span><strong>${book.pages || '—'}</strong></div><div class="detail-spec"><span>Exemplares</span><strong>${book.total}</strong></div><div class="detail-spec"><span>Disponíveis</span><strong style="color:${available ? 'var(--green)' : 'var(--yellow)'}">${available || '0 · aguarde'}</strong></div></div><div class="book-detail-actions">${favoriteAction}${action}<button class="ghost-btn" data-action="close-modal">Fechar</button></div></div></div></div></div></div>`;
}

function renderBookFormModal(book) {
  const editing = Boolean(book);
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal large" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Catálogo</p><h2>${editing ? 'Editar livro' : 'Cadastrar novo livro'}</h2><p>Preencha as informações do acervo.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="book-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="book-title">Título *</label><input id="book-title" name="title" value="${esc(book?.title || '')}" required></div><div class="field"><label for="book-author-first">Nome do autor *</label><input id="book-author-first" name="authorFirst" value="${esc(book?.authorFirst || '')}" required></div><div class="field"><label for="book-author-last">Sobrenome do autor *</label><input id="book-author-last" name="authorLast" value="${esc(book?.authorLast || '')}" required></div><div class="field"><label for="book-publisher">Editora *</label><input id="book-publisher" name="publisher" value="${esc(book?.publisher || '')}" required></div><div class="field"><label for="book-subject">Assunto do livro *</label><input id="book-subject" name="subject" list="subject-options" value="${esc(book?.subject || '')}" required><datalist id="subject-options"><option>Literatura inglesa</option><option>Literatura brasileira</option><option>Administração pessoal</option><option>Fantasia</option><option>Biografia</option><option>Ciências</option></datalist></div><div class="field"><label for="book-isbn">ISBN <span class="optional-label">(opcional e não exibido aos usuários)</span></label><input id="book-isbn" name="isbn" value="${esc(book?.isbn || '')}"></div><div class="field"><label for="book-code">Número de registro / tombo *</label><input id="book-code" name="code" value="${esc(book?.registrationNumber || '')}" placeholder="TOM-0009" required></div><div class="field"><label for="book-year">Ano de publicação *</label><input id="book-year" name="year" type="number" min="1000" max="2100" value="${book?.year || ''}" required></div><div class="field"><label for="book-pages">Quantidade de páginas *</label><input id="book-pages" name="pages" type="number" min="1" value="${book?.pages || ''}" required></div><div class="field"><label for="book-total">Quantidade de exemplares *</label><input id="book-total" name="total" type="number" min="1" value="${book?.total || 1}" required></div><div class="field full"><label for="book-cover-file">Capa do livro</label><input id="book-cover-file" name="coverFile" type="file" accept="image/png,image/jpeg,image/webp"><input type="hidden" name="cover" value="${esc(book?.cover || '')}"><p class="inline-help">Selecione uma imagem PNG, JPEG ou WebP do próprio dispositivo. ${editing ? 'Se não selecionar outra, a capa atual será mantida.' : ''}</p></div><div class="field full"><label for="book-description">Descrição / sinopse *</label><textarea id="book-description" name="description" required>${esc(book?.description || '')}</textarea></div></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">${editing ? 'Salvar alterações' : 'Cadastrar livro'}</button></div><input type="hidden" name="id" value="${book?.id || ''}"></form></div></div>`;
}

function renderUserFormModal() {
   return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Usuários</p><h2>Criar usuário</h2><p>Contas criadas pela administração são validadas pela equipe da biblioteca.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="user-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="user-name">Nome completo *</label><input id="user-name" name="name" autocomplete="name" required></div><div class="field"><label for="user-ra">RA / Login (5 dígitos) *</label><input id="user-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div><div class="field"><label for="user-password">RM provisório *</label><input id="user-password" name="password" data-rm-field type="password" minlength="9" maxlength="9" pattern="[A-Za-z0-9]{9}" title="O RM deve ter exatamente 9 caracteres alfanuméricos e no máximo 1 letra." autocomplete="new-password" required><p class="inline-help">Ex.: 123456789 ou 12345A789.</p></div><div class="field"><label for="user-email">E-mail institucional</label><input id="user-email" name="email" type="email" autocomplete="email"></div><div class="field"><label for="user-role">Tipo de usuário</label><select id="user-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option><option value="EXTERNO">Externo</option><option value="ADM">Bibliotecária / ADM</option></select></div></div><p class="inline-help">Aluno: @aluno.cps.sp.gov.br. Professor ou ADM: @cps.sp.gov.br. Contas externas podem ficar sem e-mail.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

function renderRegisterFormModal() {
   return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Primeiro acesso</p><h2>Criar usuário</h2><p>Cadastre seu RA, RM e e-mail institucional.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="register-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="register-name">Nome completo *</label><input id="register-name" name="name" autocomplete="name" maxlength="180" required></div><div class="field"><label for="register-ra">RA (5 dígitos) *</label><input id="register-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" placeholder="Ex.: 12345" required></div><div class="field"><label for="register-email">E-mail institucional *</label><input id="register-email" name="email" type="email" autocomplete="email" maxlength="180" required></div><div class="field"><label for="register-role">Perfil *</label><select id="register-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option></select></div><div class="field"><label for="register-password">RM *</label><input id="register-password" name="password" data-rm-field type="password" minlength="9" maxlength="9" pattern="[A-Za-z0-9]{9}" title="O RM deve ter exatamente 9 caracteres alfanuméricos e no máximo 1 letra." autocomplete="new-password" placeholder="Ex.: 12345A789" required></div><div class="field"><label for="register-password-confirm">Confirmar RM *</label><input id="register-password-confirm" name="passwordConfirm" data-rm-field type="password" minlength="9" maxlength="9" pattern="[A-Za-z0-9]{9}" title="O RM deve ter exatamente 9 caracteres alfanuméricos e no máximo 1 letra." autocomplete="new-password" placeholder="Repita o RM" required></div></div><p class="inline-help">O RM deve ter exatamente 9 caracteres, usando apenas números e no máximo 1 letra.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

// A turma é definida no cadastro; o aluno pode personalizar apenas os demais campos do perfil.
function renderProfileFormModalWithNoClassroom() {
  const user = currentUser();
  if (!user || user.role !== 'ALUNO') return '';
  const books = db.books.slice().sort((a, b) => a.title.localeCompare(b.title));
  const favoriteIds = new Set(normalizeIdList(user.favoriteBookIds || []).concat(user.favoriteBookId ? [String(user.favoriteBookId)] : []));
  const themes = [['blue', 'Oceano'], ['violet', 'Lavanda'], ['orange', 'Pôr do sol'], ['green', 'Folha'], ['rose', 'Rosa'], ['cyan', 'Piscina']];
  return `<div class="modal-backdrop show"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="profile-form-title"><div class="modal-header"><div><p class="eyebrow">Personalize seu espaço</p><h2 id="profile-form-title">Editar perfil de leitor</h2><p>Sua turma é definida no cadastro e só pode ser alterada pela administração.</p></div><button class="icon-btn" data-action="close-modal" aria-label="Fechar">×</button></div><form id="profile-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="profile-favorite">Livro favorito em destaque</label><select id="profile-favorite" name="favoriteBookId"><option value="">Ainda não escolhi</option>${books.map(book => `<option value="${esc(book.id)}" ${String(user.favoriteBookId) === String(book.id) ? 'selected' : ''}>${esc(book.title)}</option>`).join('')}</select></div><div class="field full"><fieldset class="favorite-field"><legend>Meus livros favoritos</legend><p class="inline-help">Você pode adicionar vários livros. Marque todos os títulos que quiser; o livro em destaque acima é opcional.</p><div class="favorite-multi-grid">${books.length ? books.map(book => `<label class="favorite-choice"><input type="checkbox" name="favoriteBookIds" value="${esc(book.id)}" ${favoriteIds.has(String(book.id)) ? 'checked' : ''}><span>${esc(book.title)}</span></label>`).join('') : '<p class="inline-help">Nenhum livro disponível no catálogo.</p>'}</div></fieldset></div><div class="field full"><label for="profile-bio">Minha vibe literária</label><textarea id="profile-bio" name="bio" maxlength="240" placeholder="Ex.: Curto fantasia, mistério e histórias que viram assunto no intervalo...">${esc(user.bio || '')}</textarea><p class="inline-help">Até 240 caracteres. Não coloque telefone, endereço ou outras informações pessoais.</p></div><fieldset class="theme-field full"><legend>Tema do perfil</legend><div class="theme-options">${themes.map(([value, label]) => `<label class="theme-choice profile-theme-${value}"><input type="radio" name="profileTheme" value="${value}" ${user.profileTheme === value ? 'checked' : ''}><span aria-hidden="true"></span><b>${label}</b></label>`).join('')}</div></fieldset></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Salvar meu perfil</button></div></form></div></div>`;
}

function renderRegisterFormModalWithClassroom() {
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Primeiro acesso</p><h2>Criar usuário</h2><p>Cadastre seu RA, RM, turma e e-mail institucional.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="register-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="register-name">Nome completo *</label><input id="register-name" name="name" autocomplete="name" maxlength="180" required></div><div class="field"><label for="register-ra">RA (5 dígitos) *</label><input id="register-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" placeholder="Ex.: 12345" required></div><div class="field"><label for="register-email">E-mail institucional *</label><input id="register-email" name="email" type="email" autocomplete="email" maxlength="180" required></div><div class="field"><label for="register-role">Perfil *</label><select id="register-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option></select></div><div class="field"><label for="register-classroom">Sala / turma *</label><select id="register-classroom" name="classroom" required><option value="">Selecione a turma</option>${CLASSROOMS.map(room => `<option value="${room}">${room}</option>`).join('')}</select></div><div class="field"><label for="register-password">RM *</label><input id="register-password" name="password" data-rm-field type="password" minlength="9" maxlength="9" pattern="[A-Za-z0-9]{9}" title="O RM deve ter exatamente 9 caracteres alfanuméricos e no máximo 1 letra." autocomplete="new-password" placeholder="Ex.: 12345A789" required></div><div class="field"><label for="register-password-confirm">Confirmar RM *</label><input id="register-password-confirm" name="passwordConfirm" data-rm-field type="password" minlength="9" maxlength="9" pattern="[A-Za-z0-9]{9}" title="O RM deve ter exatamente 9 caracteres alfanuméricos e no máximo 1 letra." autocomplete="new-password" placeholder="Repita o RM" required></div></div><p class="inline-help">O RM deve ter exatamente 9 caracteres, usando apenas números e no máximo 1 letra. A turma poderá ser alterada somente pela administração.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

function renderRecoveryModal() {
  const modal = ui.modal || {};
  if (modal.step === 'verify') {
    return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Recuperar acesso</p><h2>Digite o código</h2><p>Se os dados estiverem corretos, enviamos um código para ${esc(modal.maskedEmail || 'o e-mail informado')}.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="recovery-verify-form"><div class="modal-body"><div class="field"><label for="recovery-code">Código de 6 dígitos *</label><input id="recovery-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus></div><p class="inline-help">Por segurança, a mensagem é a mesma mesmo quando a conta não existe.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Validar código</button></div></form></div></div>`;
  }
  if (modal.step === 'choice') {
    return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Código confirmado</p><h2>Acesso autorizado</h2><p>Continue para entrar. Seu RM permanecerá exatamente igual.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><div class="modal-body"><button class="primary-btn wide" type="button" data-action="recovery-login">Entrar na biblioteca</button></div></div></div>`;
  }
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Recuperar acesso</p><h2>Esqueci meu RM</h2><p>Informe o RA e o e-mail institucional cadastrado.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="recovery-request-form"><div class="modal-body"><div class="form-grid"><div class="field"><label for="recovery-ra">RA *</label><input id="recovery-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div><div class="field"><label for="recovery-email">E-mail institucional *</label><input id="recovery-email" name="email" type="email" autocomplete="email" maxlength="180" required></div></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Enviar código</button></div></form></div></div>`;
}

function renderAdminLoanFormModal() {
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Atendimento administrativo</p><h2>Registrar livro por usuário</h2><p>Informe o RA de uma conta já cadastrada e ativa.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="admin-loan-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="loan-book">Livro *</label><select id="loan-book" name="bookId" required><option value="">Selecione um livro</option>${db.books.slice().sort((a, b) => a.title.localeCompare(b.title)).map(book => `<option value="${esc(book.id)}">${esc(book.title)} — ${esc(book.registrationNumber || 'sem tombo')}</option>`).join('')}</select></div><div class="field full"><label for="loan-ra">RA do usuário *</label><input id="loan-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div></div><p class="inline-help">A equipe nunca deve pedir ou digitar a senha do usuário. Cadastros novos precisam ser concluídos antes desta operação.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Registrar retirada</button></div></form></div></div>`;
}

function renderProfileFormModal() {
  const user = currentUser();
  if (!user || user.role !== 'ALUNO') return '';
  const books = db.books.slice().sort((a, b) => a.title.localeCompare(b.title));
  const themes = [
    ['blue', 'Azul'], ['violet', 'Violeta'], ['orange', 'Laranja'], ['green', 'Verde'], ['rose', 'Rosa'], ['cyan', 'Ciano']
  ];
  const favoriteIds = new Set(normalizeIdList(user.favoriteBookIds || []).concat(user.favoriteBookId ? [String(user.favoriteBookId)] : []));
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true" aria-labelledby="profile-form-title"><div class="modal-header"><div><p class="eyebrow">Personalize seu espaço</p><h2 id="profile-form-title">Editar perfil de leitor</h2><p>Mostre sua turma e um pouco do seu gosto literário.</p></div><button class="icon-btn" data-action="close-modal" aria-label="Fechar">×</button></div><form id="profile-form"><div class="modal-body"><div class="form-grid"><div class="field"><label for="profile-classroom">Sua turma *</label><select id="profile-classroom" name="classroom" required><option value="">Selecione a turma</option>${CLASSROOMS.map(room => `<option value="${room}" ${user.classroom === room ? 'selected' : ''}>${room}</option>`).join('')}</select></div><div class="field"><label for="profile-favorite">Livro favorito em destaque</label><select id="profile-favorite" name="favoriteBookId"><option value="">Ainda não escolhi</option>${books.map(book => `<option value="${esc(book.id)}" ${String(user.favoriteBookId) === String(book.id) ? 'selected' : ''}>${esc(book.title)}</option>`).join('')}</select></div><div class="field full"><fieldset class="favorite-field"><legend>Meus livros favoritos</legend><p class="inline-help">Você pode adicionar vários livros. Marque todos os títulos que quiser; o livro em destaque acima é opcional.</p><div class="favorite-multi-grid">${books.length ? books.map(book => `<label class="favorite-choice"><input type="checkbox" name="favoriteBookIds" value="${esc(book.id)}" ${favoriteIds.has(String(book.id)) ? 'checked' : ''}><span>${esc(book.title)}</span></label>`).join('') : '<p class="inline-help">Nenhum livro disponível no catálogo.</p>'}</div></fieldset></div><div class="field full"><label for="profile-bio">Minha vibe literária</label><textarea id="profile-bio" name="bio" maxlength="240" placeholder="Ex.: Curto fantasia, mistério e histórias que viram assunto no intervalo...">${esc(user.bio || '')}</textarea><p class="inline-help">Até 240 caracteres. Não coloque telefone, endereço ou outras informações pessoais.</p></div><fieldset class="theme-field full"><legend>Tema do perfil</legend><div class="theme-options">${themes.map(([value, label]) => `<label class="theme-choice profile-theme-${value}"><input type="radio" name="profileTheme" value="${value}" ${user.profileTheme === value ? 'checked' : ''}><span aria-hidden="true"></span><b>${label}</b></label>`).join('')}</div></fieldset></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Salvar meu perfil</button></div></form></div></div>`;
}

// O formulário ativo do aluno não contém turma; essa informação é definida no cadastro.
renderProfileFormModal = renderProfileFormModalWithNoClassroom;
renderRegisterFormModal = renderRegisterFormModalWithClassroom;

function bindFocusEnhancements() {
  // Atualiza o preview da capa quando o formulário está aberto.
  const cover = $('#book-cover');
  if (cover) cover.addEventListener('input', () => {});
}

function bindModalForms() {
  const bookForm = $('#book-form');
  if (bookForm) bookForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleBookForm(bookForm);
  });
  const userForm = $('#user-form');
  if (userForm) userForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleUserForm(userForm);
  });
  const registerForm = $('#register-form');
  if (registerForm) registerForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleRegisterForm(registerForm);
  });
  const recoveryRequestForm = $('#recovery-request-form');
  if (recoveryRequestForm) recoveryRequestForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleRecoveryRequest(recoveryRequestForm);
  });
  const recoveryVerifyForm = $('#recovery-verify-form');
  if (recoveryVerifyForm) recoveryVerifyForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleRecoveryVerify(recoveryVerifyForm);
  });
  const adminLoanForm = $('#admin-loan-form');
  if (adminLoanForm) adminLoanForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleAdminLoanForm(adminLoanForm);
  });
  const profileForm = $('#profile-form');
  if (profileForm) profileForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleProfileForm(profileForm);
  });
  const adminStudentProfileForm = $('#admin-student-profile-form');
  if (adminStudentProfileForm) adminStudentProfileForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleAdminStudentProfileForm(adminStudentProfileForm);
  });
}

async function handleLogin(form) {
  const error = $('#login-error');
  const data = new FormData(form); const ra = String(data.get('ra')).trim(); const password = String(data.get('password'));
  const rmError = rmFormatError(password);
  // Credenciais antigas de 9 caracteres continuam aceitas para não invalidar
  // contas já existentes; novos cadastros exigem o formato estrito.
  if (rmError && !/^[A-Za-z0-9]{9}$/.test(password)) { error.textContent = rmError; return; }
  if (IS_HTTP_BACKEND) {
    try {
      if (!csrfToken) await refreshCsrfToken();
      const response = await apiRequest('login', { method: 'POST', body: { ra, password } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { error.textContent = result.error || 'Não foi possível entrar no banco MySQL.'; return; }
      if (rmError && !result.legacyRm) { error.textContent = rmError; return; }
      if (typeof result.csrfToken === 'string') csrfToken = result.csrfToken;
      const stateResponse = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
      const stateResult = await stateResponse.json().catch(() => ({}));
      if (!stateResponse.ok || !stateResult.db) {
        error.textContent = stateResult.error || 'Login realizado, mas o banco não enviou os dados. Tente novamente.';
        return;
      }
      db = normalizeDatabase({ ...stateResult.db, teacherRequests: stateResult.teacherRequests || [] });
      remoteAvailable = true;
      let serverUser = db.users.find(item => item.ra === ra && item.active);
      if (!serverUser) { serverUser = { id: `mysql-user-${result.user?.id || Date.now()}`, name: result.user?.name || ra, ra, role: result.user?.role || 'ALUNO', email: result.user?.email || '', active: true, passwordHash: '' }; db.users.push(serverUser); }
      mergeServerUser(serverUser, result.user);
      sessionStorage.setItem(SESSION_KEY, serverUser.id); lastLocalSnapshot = JSON.stringify(db); localStorage.setItem(STORAGE_KEY, lastLocalSnapshot); ui.view = 'home'; ui.notificationsOpen = false; render(); toast(`Olá, ${serverUser.name.split(' ')[0]}!`); return;
    } catch (requestError) {
      console.error('TecHUB login MySQL:', requestError);
      error.textContent = 'O servidor MySQL não respondeu. Verifique o XAMPP.';
      return;
    }
  }
  const user = db.users.find(item => item.ra === ra);
  if (!user || !user.active || (await hashPassword(password)) !== user.passwordHash) { error.textContent = 'RA ou senha inválidos. Confira os dados e tente novamente.'; return; }
  sessionStorage.setItem(SESSION_KEY, user.id); ui.view = user.role === 'ADM' ? 'home' : 'home'; ui.notificationsOpen = false; render(); toast(`Olá, ${user.name.split(' ')[0]}!`);
}

async function toggleFavorite(bookId) {
  const user = currentUser();
  const book = getBook(bookId);
  if (!user || user.role !== 'ALUNO' || !book) return;
  const beforeChange = JSON.stringify(db);
  const ids = new Set(normalizeIdList(user.favoriteBookIds || []).concat(user.favoriteBookId ? [String(user.favoriteBookId)] : []));
  const key = String(book.id);
  const wasFavorite = ids.has(key);
  if (wasFavorite) ids.delete(key);
  else {
    ids.add(key);
    user.favoriteBookEvents = normalizeActivityEvents(user.favoriteBookEvents);
    if (!user.favoriteBookEvents.some(item => item.bookId === key)) user.favoriteBookEvents.push({ bookId: key, at: todayISO() });
    if (!user.favoriteBookId) user.favoriteBookId = key;
  }
  user.favoriteBookIds = [...ids];
  if (wasFavorite && String(user.favoriteBookId || '') === key) user.favoriteBookId = user.favoriteBookIds[0] || '';
  if (IS_HTTP_BACKEND) {
    try {
      const response = await apiRequest('favorites_update', { method: 'POST', body: { favoriteBookIds: user.favoriteBookIds, favoriteBookId: user.favoriteBookId || null } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível atualizar os favoritos.');
      user.favoriteBookIds = normalizeIdList(result.favoriteBookIds || user.favoriteBookIds);
      user.favoriteBookEvents = normalizeActivityEvents(result.favoriteBookEvents || user.favoriteBookEvents);
      lastLocalSnapshot = JSON.stringify(db);
      localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    } catch (error) {
      restoreDatabase(beforeChange);
      toast(error instanceof Error ? error.message : 'Não foi possível atualizar os favoritos.', 'error');
      return;
    }
  } else if (!(await saveDatabase())) {
    restoreDatabase(beforeChange);
    toast('Os favoritos não foram salvos.', 'error');
    return;
  }
  if (ui.modal?.type === 'detail') render();
  toast(wasFavorite ? 'Livro removido dos favoritos.' : 'Livro adicionado aos favoritos.');
}

async function recordBookView(bookId) {
  const user = currentUser();
  const book = getBook(bookId);
  if (!user || user.role !== 'ALUNO' || !book) return;
  const key = String(book.id);
  const viewedIds = new Set(normalizeIdList(user.viewedBookIds));
  if (viewedIds.has(key)) return;
  const beforeChange = JSON.stringify(db);
  viewedIds.add(key);
  user.viewedBookIds = [...viewedIds];
  user.viewedBookEvents = normalizeActivityEvents(user.viewedBookEvents);
  user.viewedBookEvents.push({ bookId: key, at: todayISO() });
  if (IS_HTTP_BACKEND) {
    try {
      const response = await apiRequest('activity_book_view', { method: 'POST', body: { bookId: key } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível registrar a atividade.');
      user.viewedBookIds = normalizeIdList(result.viewedBookIds || user.viewedBookIds);
      user.viewedBookEvents = normalizeActivityEvents(result.viewedBookEvents || user.viewedBookEvents);
      lastLocalSnapshot = JSON.stringify(db);
      localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    } catch (error) {
      restoreDatabase(beforeChange);
      console.warn('TecHUB atividade de leitura:', error);
    }
  } else if (!(await saveDatabase())) restoreDatabase(beforeChange);
}

function openBookDetail(bookId) { ui.modal = { type: 'detail', bookId }; render(); recordBookView(bookId); }
function openBookForm(bookId = '') { ui.modal = { type: 'book-form', bookId }; render(); }
function closeModal() { ui.modal = null; render(); }

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Não foi possível ler a capa selecionada.'));
    reader.readAsDataURL(file);
  });
}

async function handleReserve(bookId) {
  const user = currentUser(); const book = getBook(bookId); if (!user || !canBorrow(user) || !book) return;
  const own = db.reservations.find(res => res.userId === user.id && res.bookId === bookId && ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status));
  if (own) { toast('Você já possui uma reserva ou empréstimo deste livro.', 'error'); return; }
  const beforeChange = JSON.stringify(db);
  const available = availableCopies(book);
  db.reservations.push({ id: `res-${Date.now()}`, userId: user.id, bookId, status: available > 0 ? 'RESERVADO' : 'AGUARDANDO', reservedAt: todayISO() });
  if (!(await saveDatabase())) { restoreDatabase(beforeChange); toast('A reserva não foi sincronizada. Verifique a conexão e tente novamente.', 'error'); return; }
  closeModal(); toast(available > 0 ? 'Livro reservado com sucesso.' : 'Você entrou na fila de espera.');
}

async function cancelReservation(resId) {
  const res = db.reservations.find(item => item.id === resId); if (!res || res.userId !== currentUser()?.id) return;
  if (!window.confirm('Cancelar esta reserva?')) return;
  const beforeChange = JSON.stringify(db);
  const bookId = res.bookId; res.status = 'CANCELADO'; res.cancelledAt = todayISO(); promoteWaiting(bookId);
  if (!(await saveDatabase())) { restoreDatabase(beforeChange); render(); toast('O cancelamento não foi sincronizado. Verifique a conexão e tente novamente.', 'error'); return; }
  render(); toast('Reserva cancelada.');
}

function promoteWaiting(bookId) {
  const book = getBook(bookId); if (!book || availableCopies(book) <= 0) return false;
  const next = waitingForBook(bookId)[0]; if (!next) return false;
  next.status = 'RESERVADO'; next.promotedAt = todayISO();
  db.notifications.unshift({ id: `not-${Date.now()}`, userId: next.userId, title: 'Livro disponível para empréstimo', message: `O livro ${book.title} está disponível para você retirar.`, date: todayISO(), unread: true });
  return true;
}

async function pickupReservation(resId) {
  const res = db.reservations.find(item => item.id === resId); if (!res || res.status !== 'RESERVADO') return;
  const beforeChange = JSON.stringify(db);
  res.status = 'RETIRADO'; res.pickupDate = todayISO(); res.dueDate = addDaysISO(14);
  if (!(await saveDatabase())) { restoreDatabase(beforeChange); render(); toast('A retirada não foi sincronizada. Verifique a conexão e tente novamente.', 'error'); return; }
  render(); toast('Retirada registrada. Prazo de devolução: 14 dias.');
}

async function returnReservation(resId) {
  const res = db.reservations.find(item => item.id === resId); if (!res || res.status !== 'RETIRADO') return;
  const beforeChange = JSON.stringify(db);
  const book = getBook(res.bookId); res.status = 'DEVOLVIDO'; res.returnDate = todayISO(); const promoted = promoteWaiting(res.bookId);
  if (!(await saveDatabase())) { restoreDatabase(beforeChange); render(); toast('A devolução não foi sincronizada. Verifique a conexão e tente novamente.', 'error'); return; }
  render(); toast(promoted ? `Devolução registrada. O próximo aluno foi avisado sobre ${book.title}.` : 'Devolução registrada e exemplar liberado.');
}

async function manualPromote(bookId) {
  const beforeChange = JSON.stringify(db);
  if (promoteWaiting(bookId)) {
    if (!(await saveDatabase())) { restoreDatabase(beforeChange); render(); toast('A promoção não foi sincronizada. Verifique a conexão e tente novamente.', 'error'); return; }
    render(); toast('Próximo aluno promovido e notificado.');
  } else toast('Não há exemplar disponível para promover agora.', 'error');
}

async function handleBookForm(form) {
  const data = new FormData(form); const id = String(data.get('id') || '');
  const title = String(data.get('title')).trim(); const authorFirst = String(data.get('authorFirst')).trim(); const authorLast = String(data.get('authorLast')).trim();
  const existing = id ? getBook(id) : null; const author = authorLabel(authorFirst, authorLast);
  const total = Math.max(1, Number(data.get('total')) || 1);
  if (existing && total < activeReservationsForBook(id).length) { toast(`A quantidade não pode ser menor que ${activeReservationsForBook(id).length}, pois há empréstimos/reservas ativos.`, 'error'); return; }
  const registrationNumber = String(data.get('code') || '').trim();
  const duplicateCode = db.books.find(book => book.registrationNumber === registrationNumber && book.id !== id);
  if (duplicateCode) { toast('Já existe um livro com este número de tombo.', 'error'); return; }
  const coverFile = data.get('coverFile');
  let cover = String(data.get('cover') || '').trim();
  if (coverFile instanceof File && coverFile.size > 0) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(coverFile.type)) { toast('A capa precisa ser PNG, JPEG ou WebP.', 'error'); return; }
    if (coverFile.size > 2 * 1024 * 1024) { toast('A capa deve ter no máximo 2 MB.', 'error'); return; }
    try { cover = await readFileAsDataUrl(coverFile); } catch (error) { toast(error.message, 'error'); return; }
  }
  const beforeChange = JSON.stringify(db);
  const book = normalizeBook({ id: id || `book-${Date.now()}`, code: registrationNumber, title, authorFirst, authorLast, author, publisher: String(data.get('publisher')).trim(), subject: String(data.get('subject')).trim(), isbn: String(data.get('isbn') || '').trim(), year: Number(data.get('year')), pages: Number(data.get('pages')), total, description: String(data.get('description')).trim(), cover: cover || makeCover(title, author, '#315c99', '#f5bd72') });
  if (existing) Object.assign(existing, book); else db.books.unshift(book);
  if (!(await saveDatabase())) {
    restoreDatabase(beforeChange);
    toast('O livro não foi sincronizado. Verifique a conexão e tente novamente.', 'error');
    return;
  }
  // Evita que uma pesquisa/filtro anterior esconda o livro recém-cadastrado.
  ui.adminBookQuery = '';
  ui.adminBookPage = 1;
  ui.catalogQuery = '';
  ui.catalogPage = 1;
  ui.catalogGenre = 'Todos';
  ui.catalogAvailability = 'Todos';
  ui.view = 'admin-books';
  closeModal();
  toast(existing ? 'Livro atualizado com sucesso.' : 'Livro cadastrado com sucesso.');
}

async function deleteBook(bookId) {
  const book = getBook(bookId); if (!book) return;
  if (db.reservations.some(res => res.bookId === bookId && ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status))) { toast('Não é possível excluir um livro com reservas ou empréstimos ativos.', 'error'); return; }
  if (!window.confirm(`Excluir “${book.title}” do catálogo?`)) return;
  const beforeChange = JSON.stringify(db);
  db.books = db.books.filter(item => item.id !== bookId);
  if (!(await saveDatabase())) { restoreDatabase(beforeChange); render(); toast('O livro não foi excluído. Verifique a conexão e tente novamente.', 'error'); return; }
  render(); toast('Livro excluído do catálogo.');
}

async function handleUserForm(form) {
  const data = new FormData(form); const ra = String(data.get('ra')).replace(/\D/g, ''); const password = String(data.get('password'));
  if (!/^\d{5}$/.test(ra)) { toast('O RA deve ter exatamente 5 dígitos.', 'error'); return; }
  const rmError = rmFormatError(password);
  if (rmError) { toast(rmError, 'error'); return; }
  if (db.users.some(user => user.ra === ra)) { toast('Já existe um usuário com este RA.', 'error'); return; }
  const name = String(data.get('name')).trim();
  const role = ['ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM'].includes(String(data.get('role'))) ? String(data.get('role')) : 'ALUNO';
  const email = String(data.get('email')).trim().toLowerCase();
  if (name.length < 3) { toast('Informe o nome completo do usuário.', 'error'); return; }
  if (role !== 'EXTERNO' && !institutionalEmailIsValid(email, role === 'ALUNO' ? 'ALUNO' : 'PROFESSOR')) {
    toast(role === 'ALUNO' ? 'Use um e-mail @aluno.cps.sp.gov.br.' : 'Use um e-mail @cps.sp.gov.br.', 'error'); return;
  }
  if (IS_HTTP_BACKEND) {
    try {
      const response = await apiRequest('admin_user_create', { method: 'POST', body: { name, ra, password, role, email } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível cadastrar o usuário.', 'error'); return; }
      db.users.push({ id: result.stateUserId || `mysql-user-${Date.now()}`, name, ra, role, email, active: true, passwordHash: '' });
      if (!(await saveDatabase())) { toast('Usuário criado, mas não foi possível atualizar a tela. Recarregue a página.', 'error'); return; }
      closeModal(); toast('Usuário cadastrado com senha protegida.'); return;
    } catch { toast('O servidor MySQL não respondeu. Verifique o XAMPP.', 'error'); return; }
  }
  const beforeChange = JSON.stringify(db);
  db.users.push({ id: `user-${Date.now()}`, name, ra, role, email, active: true, passwordHash: await hashPassword(password) });
  if (!(await saveDatabase())) {
    restoreDatabase(beforeChange);
    toast('O usuário não foi sincronizado. Verifique a conexão e tente novamente.', 'error');
    return;
  }
  closeModal(); toast('Usuário cadastrado com senha protegida.');
}

async function handleRegisterForm(form) {
  const data = new FormData(form);
  const name = String(data.get('name')).trim();
  const ra = String(data.get('ra')).replace(/\D/g, '');
  const password = String(data.get('password'));
  const passwordConfirm = String(data.get('passwordConfirm'));
  const role = String(data.get('role')) === 'PROFESSOR' ? 'PROFESSOR' : 'ALUNO';
  const classroom = String(data.get('classroom') || '');
  const email = String(data.get('email')).trim().toLowerCase();
  if (name.length < 3) { toast('Informe o nome completo do usuário.', 'error'); return; }
  if (!/^\d{5}$/.test(ra)) { toast('O RA deve ter exatamente 5 dígitos.', 'error'); return; }
  if (!CLASSROOMS.includes(classroom)) { toast('Selecione uma turma válida.', 'error'); return; }
  const rmError = rmFormatError(password);
  if (rmError) { toast(rmError, 'error'); return; }
  if (passwordConfirm !== password) { toast('A confirmação do RM não confere.', 'error'); return; }
  if (!institutionalEmailIsValid(email, role)) {
    toast(role === 'PROFESSOR' ? 'Professores devem usar @cps.sp.gov.br.' : 'Alunos devem usar @aluno.cps.sp.gov.br.', 'error'); return;
  }
  if (db.users.some(user => user.ra === ra)) { toast('Já existe um usuário com este RA.', 'error'); return; }
  if (!IS_HTTP_BACKEND) {
    const beforeChange = JSON.stringify(db);
    const userId = `user-${Date.now()}`;
    db.users.push({ id: userId, name, ra, role: 'ALUNO', email, classroom, active: true, passwordHash: await hashPassword(password), teacherRequestStatus: role === 'PROFESSOR' ? 'PENDENTE' : null });
    if (role === 'PROFESSOR') db.teacherRequests.push({ id: `request-${Date.now()}`, userId, name, email, status: 'PENDENTE', requestedAt: todayISO(), decidedAt: null });
    if (!(await saveDatabase())) { restoreDatabase(beforeChange); toast('Não foi possível salvar o cadastro.', 'error'); return; }
    closeModal();
    toast(role === 'PROFESSOR' ? 'Cadastro criado. Solicitação enviada para aprovação.' : 'Usuário criado. Entre com seu RA e RM.');
    return;
  }

  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const response = await apiRequest('register', { method: 'POST', body: { name, ra, password, role, email, classroom } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast(result.error || 'Não foi possível criar o usuário.', 'error'); return; }
    closeModal();
    toast(role === 'PROFESSOR' ? 'Cadastro criado. A solicitação de professor aguarda aprovação da administração.' : 'Usuário criado. Entre com seu RA e RM.');
  } catch {
    toast('O servidor não respondeu. Tente novamente.', 'error');
  } finally {
    if (submit && submit.isConnected) submit.disabled = false;
  }
}

async function handleRecoveryRequest(form) {
  const data = new FormData(form);
  const ra = String(data.get('ra') || '').replace(/\D/g, '');
  const email = String(data.get('email') || '').trim().toLowerCase();
  if (!/^\d{5}$/.test(ra) || !email.includes('@')) { toast('Informe RA e e-mail válidos.', 'error'); return; }
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const response = await apiRequest('password_recovery_request', { method: 'POST', body: { ra, email } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast(result.error || 'Não foi possível iniciar a recuperação.', 'error'); return; }
    ui.modal = { type: 'recovery-form', step: 'verify', recoveryId: result.recoveryId, maskedEmail: result.maskedEmail };
    render();
    toast('Se os dados estiverem corretos, o código chegará por e-mail.');
  } catch { toast('O servidor não respondeu. Tente novamente.', 'error'); }
  finally { if (submit && submit.isConnected) submit.disabled = false; }
}

async function handleRecoveryVerify(form) {
  const code = String(new FormData(form).get('code') || '').replace(/\D/g, '');
  const recoveryId = String(ui.modal?.recoveryId || '');
  if (!/^\d{6}$/.test(code)) { toast('Digite o código de 6 dígitos.', 'error'); return; }
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const response = await apiRequest('password_recovery_verify', { method: 'POST', body: { recoveryId, code } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast(result.error || 'Código inválido ou expirado.', 'error'); return; }
    ui.modal = { type: 'recovery-form', step: 'choice', recoveryId, recoveryToken: result.recoveryToken };
    render();
  } catch { toast('O servidor não respondeu. Tente novamente.', 'error'); }
  finally { if (submit && submit.isConnected) submit.disabled = false; }
}

async function finishRecoveryAuthentication(result) {
  if (typeof result.csrfToken === 'string') csrfToken = result.csrfToken;
  const response = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
  const stateResult = await response.json().catch(() => ({}));
  if (!response.ok || !stateResult.db) throw new Error('Estado indisponível após autenticação.');
  db = normalizeDatabase({ ...stateResult.db, teacherRequests: stateResult.teacherRequests || [] });
  let serverUser = db.users.find(item => item.ra === result.user?.ra && item.active);
  if (!serverUser) {
    serverUser = { id: `mysql-user-${result.user?.id || Date.now()}`, name: result.user?.name || result.user?.nome || result.user?.ra, ra: result.user?.ra, role: result.user?.role || result.user?.tipo || 'ALUNO', email: result.user?.email || '', active: true, passwordHash: '' };
    db.users.push(serverUser);
  }
  mergeServerUser(serverUser, result.user);
  sessionStorage.setItem(SESSION_KEY, serverUser.id);
  lastLocalSnapshot = JSON.stringify(db);
  localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
  ui.modal = null;
  ui.view = 'home';
  render();
}

async function handleRecoveryLogin() {
  const recoveryId = String(ui.modal?.recoveryId || '');
  const recoveryToken = String(ui.modal?.recoveryToken || '');
  try {
    const response = await apiRequest('password_recovery_login', { method: 'POST', body: { recoveryId, recoveryToken } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast(result.error || 'A autorização expirou.', 'error'); return; }
    await finishRecoveryAuthentication(result);
    toast('Acesso confirmado. Seu RM foi mantido.');
  } catch { toast('Não foi possível concluir o login. Tente novamente.', 'error'); }
}

async function handleProfileForm(form) {
  const user = currentUser();
  if (!user || user.role !== 'ALUNO') return;
  const userRa = user.ra;
  const data = new FormData(form);
  const classroom = String(user.classroom || '');
  const bio = String(data.get('bio') || '').trim();
  const favoriteBookId = String(data.get('favoriteBookId') || '');
  const selectedFavoriteIds = normalizeIdList(data.getAll('favoriteBookIds'));
  const favoriteBookIds = normalizeIdList(selectedFavoriteIds.concat(favoriteBookId ? [favoriteBookId] : []));
  const profileTheme = String(data.get('profileTheme') || 'blue');
  if (classroom && !CLASSROOMS.includes(classroom)) { toast('A turma cadastrada é inválida. Fale com a administração.', 'error'); return; }
  if (bio.length > 240) { toast('A descrição deve ter no máximo 240 caracteres.', 'error'); return; }
  if (favoriteBookIds.some(bookId => !getBook(bookId))) { toast('Um dos livros favoritos selecionados não está mais disponível.', 'error'); return; }
  if (!PROFILE_THEMES.includes(profileTheme)) { toast('Escolha um tema de perfil válido.', 'error'); return; }
  const profile = { bio, favoriteBookId: favoriteBookId || null, profileTheme };
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  profileSaveInProgress = true;
  try {
    if (IS_HTTP_BACKEND) {
      const response = await apiRequest('profile_update', { method: 'POST', body: profile });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível salvar o perfil.', 'error'); return; }
      const stateResponse = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
      const stateResult = await stateResponse.json().catch(() => ({}));
      if (!stateResponse.ok || !stateResult.db) throw new Error('O servidor salvou o perfil, mas não confirmou o estado atualizado.');
      db = normalizeDatabase({ ...stateResult.db, teacherRequests: stateResult.teacherRequests || [] });
      const savedUser = db.users.find(item => item.ra === userRa && item.active);
      if (!savedUser) throw new Error('O perfil salvo não foi encontrado no estado atualizado.');
      mergeServerUser(savedUser, result.user);
      const favoritesResponse = await apiRequest('favorites_update', { method: 'POST', body: { favoriteBookIds, favoriteBookId: favoriteBookId || null } });
      const favoritesResult = await favoritesResponse.json().catch(() => ({}));
      if (!favoritesResponse.ok) throw new Error(favoritesResult.error || 'Não foi possível sincronizar os favoritos.');
      savedUser.favoriteBookIds = normalizeIdList(favoritesResult.favoriteBookIds || favoriteBookIds);
      savedUser.favoriteBookEvents = normalizeActivityEvents(favoritesResult.favoriteBookEvents || savedUser.favoriteBookEvents);
      sessionStorage.setItem(SESSION_KEY, savedUser.id);
    } else {
      const previousFavoriteEvents = normalizeActivityEvents(user.favoriteBookEvents);
      mergeServerUser(user, profile);
      user.favoriteBookIds = favoriteBookIds;
      user.favoriteBookEvents = previousFavoriteEvents;
      const knownFavoriteEvents = new Set(previousFavoriteEvents.map(item => item.bookId));
      for (const bookId of favoriteBookIds) {
        if (!knownFavoriteEvents.has(bookId)) {
          user.favoriteBookEvents.push({ bookId, at: todayISO() });
          knownFavoriteEvents.add(bookId);
        }
      }
      await saveDatabase();
    }
    lastLocalSnapshot = JSON.stringify(db);
    localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    ui.modal = null;
    ui.view = 'profile';
    ui.profileSavedAt = Date.now();
    render();
    toast('Alterações salvas no seu perfil.');
  } catch {
    toast('Não foi possível confirmar as alterações. Tente novamente.', 'error');
  } finally {
    profileSaveInProgress = false;
    if (submit && submit.isConnected) submit.disabled = false;
  }
}

async function handleAdminLoanForm(form) {
  const data = new FormData(form);
  const bookId = String(data.get('bookId') || '');
  const ra = String(data.get('ra') || '').replace(/\D/g, '');
  const book = getBook(bookId);
  if (!book || !/^\d{5}$/.test(ra)) { toast('Informe o livro e um RA com 5 dígitos.', 'error'); return; }
  const user = db.users.find(item => item.ra === ra);
  if (!user) { toast('Usuário não encontrado. Conclua o cadastro antes da retirada.', 'error'); return; }
  if (!user.active) { toast('Este usuário está bloqueado.', 'error'); return; }
  const available = availableCopies(book);
  const now = todayISO();
  db.reservations.push({ id: `res-${Date.now()}`, userId: user.id, bookId, status: available > 0 ? 'RETIRADO' : 'AGUARDANDO', reservedAt: now, pickupDate: available > 0 ? now : undefined, dueDate: available > 0 ? addDaysISO(14) : undefined });
  await saveDatabase();
  closeModal();
  toast(available > 0 ? 'Retirada registrada para o usuário.' : 'Não há exemplar disponível; o usuário entrou na fila.');
}

function normalizeAdminProfileUser(value, fallback) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    ...(fallback || {}),
    ...source,
    id: fallback?.id || (source.id !== undefined ? `mysql-user-${source.id}` : ''),
    name: source.name || source.nome || fallback?.name || '',
    ra: String(source.ra ?? fallback?.ra ?? ''),
    email: String(source.email ?? fallback?.email ?? ''),
    role: source.role || source.tipo || fallback?.role || 'ALUNO',
    active: source.active !== undefined ? Boolean(source.active) : Boolean(source.ativo ?? fallback?.active),
    classroom: source.classroom || source.turma || fallback?.classroom || '',
    bio: String(source.bio ?? fallback?.bio ?? '').slice(0, 240),
    favoriteBookId: source.favoriteBookId === null || source.favoriteBookId === undefined ? (fallback?.favoriteBookId || '') : String(source.favoriteBookId),
    favoriteBookIds: normalizeIdList(source.favoriteBookIds ?? fallback?.favoriteBookIds ?? []),
    favoriteBookEvents: normalizeActivityEvents(source.favoriteBookEvents ?? fallback?.favoriteBookEvents),
    profileTheme: PROFILE_THEMES.includes(source.profileTheme) ? source.profileTheme : (fallback?.profileTheme || 'blue'),
    teacherRequestStatus: source.teacherRequestStatus || fallback?.teacherRequestStatus || null,
    createdAt: source.createdAt || source.criado_em || fallback?.createdAt || null
  };
}

async function openAdminStudentProfile(userId) {
  if (currentUser()?.role !== 'ADM') return;
  const fallback = getUser(userId);
  if (!fallback || fallback.role !== 'ALUNO') return;
  ui.modal = { type: 'admin-student-profile', loading: true };
  render();

  try {
    let profile = { user: fallback, reservations: reservationsForUser(fallback.id) };
    if (IS_HTTP_BACKEND) {
      const numericId = String(fallback.id).match(/^mysql-user-(\d+)$/)?.[1];
      const targetQuery = numericId ? `userId=${encodeURIComponent(numericId)}` : `ra=${encodeURIComponent(fallback.ra)}`;
      const response = await apiRequest(`admin_student_profile&${targetQuery}`, { method: 'GET' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível carregar o perfil do aluno.');
      profile = {
        user: normalizeAdminProfileUser(result.user, fallback),
        reservations: Array.isArray(result.reservations) ? result.reservations : []
      };
      profile.user.favoriteBookIds = normalizeIdList(result.favoriteBookIds || profile.user.favoriteBookIds);
      profile.user.favoriteBookEvents = normalizeActivityEvents(result.favoriteBookEvents || profile.user.favoriteBookEvents);
    }
    if (ui.modal?.type === 'admin-student-profile') {
      ui.modal = { type: 'admin-student-profile', profile };
      render();
    }
  } catch (error) {
    ui.modal = null;
    render();
    toast(error instanceof Error ? error.message : 'Não foi possível carregar o perfil do aluno.', 'error');
  }
}

async function handleAdminStudentProfileForm(form) {
  if (currentUser()?.role !== 'ADM') return;
  const target = getUser(form.dataset.userId);
  if (!target || target.role !== 'ALUNO') { toast('Aluno não encontrado.', 'error'); return; }
  const data = new FormData(form);
  const classroom = String(data.get('classroom') || '');
  const bio = String(data.get('bio') || '').trim();
  const favoriteBookId = String(data.get('favoriteBookId') || '');
  const favoriteBookIds = normalizeIdList(data.getAll('favoriteBookIds').concat(favoriteBookId ? [favoriteBookId] : []));
  const profileTheme = String(data.get('profileTheme') || 'blue');
  if (!CLASSROOMS.includes(classroom)) { toast('Selecione uma turma válida.', 'error'); return; }
  if (bio.length > 240) { toast('A descrição deve ter no máximo 240 caracteres.', 'error'); return; }
  if (favoriteBookIds.some(bookId => !getBook(bookId))) { toast('Um dos livros favoritos selecionados não está disponível.', 'error'); return; }
  if (!PROFILE_THEMES.includes(profileTheme)) { toast('Escolha um tema de perfil válido.', 'error'); return; }
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    if (IS_HTTP_BACKEND) {
      const response = await apiRequest('admin_student_profile_update', { method: 'POST', body: { ra: target.ra, classroom, bio, favoriteBookId: favoriteBookId || null, favoriteBookIds, profileTheme } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível salvar o perfil do aluno.', 'error'); return; }
      mergeServerUser(target, result.user);
      target.favoriteBookIds = normalizeIdList(result.favoriteBookIds || favoriteBookIds);
      target.favoriteBookEvents = normalizeActivityEvents(result.favoriteBookEvents || target.favoriteBookEvents);
      lastLocalSnapshot = JSON.stringify(db); localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    } else {
      const beforeChange = JSON.stringify(db);
      const previousEvents = normalizeActivityEvents(target.favoriteBookEvents);
      target.classroom = classroom; target.bio = bio; target.favoriteBookId = favoriteBookId; target.profileTheme = profileTheme; target.favoriteBookIds = favoriteBookIds; target.favoriteBookEvents = previousEvents;
      const known = new Set(previousEvents.map(item => item.bookId));
      for (const bookId of favoriteBookIds) if (!known.has(bookId)) { target.favoriteBookEvents.push({ bookId, at: todayISO() }); known.add(bookId); }
      if (!(await saveDatabase())) { restoreDatabase(beforeChange); toast('O perfil não foi sincronizado.', 'error'); return; }
    }
    ui.modal = { type: 'admin-student-profile', profile: { user: target, reservations: reservationsForUser(target.id) } };
    render();
    toast('Perfil do aluno atualizado com sucesso.');
  } catch { toast('Não foi possível confirmar as alterações do perfil.', 'error'); }
  finally { if (submit && submit.isConnected) submit.disabled = false; }
}

async function toggleUser(userId) {
  const user = getUser(userId); if (!user || user.id === currentUser().id) return;
  const nextActive = !user.active;
  if (IS_HTTP_BACKEND) {
    try {
      const response = await apiRequest('admin_user_toggle', { method: 'POST', body: { ra: user.ra, active: nextActive } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível alterar o status do usuário.', 'error'); return; }
    } catch { toast('O servidor MySQL não respondeu. Verifique o XAMPP.', 'error'); return; }
  }
  user.active = nextActive;
  await saveDatabase(); render(); toast(user.active ? 'Usuário reativado.' : 'Usuário bloqueado.');
}

async function deleteUser(userId) {
  const user = getUser(userId);
  if (!user || user.id === currentUser()?.id) return;
  const activeMovements = db.reservations.some(res => res.userId === userId && ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status));
  if (activeMovements) { toast('Não é possível excluir um usuário com reserva, fila ou empréstimo ativo.', 'error'); return; }
  if (!window.confirm(`Remover o acesso de “${user.name}”? O acesso será desativado e o histórico preservado no banco.`)) return;
  if (IS_HTTP_BACKEND) {
    try {
      const response = await apiRequest('admin_user_delete', { method: 'POST', body: { ra: user.ra } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível excluir o usuário.', 'error'); return; }
    } catch { toast('O servidor MySQL não respondeu. Verifique o XAMPP.', 'error'); return; }
  }
  db.users = db.users.filter(item => item.id !== userId);
  db.reservations = db.reservations.filter(res => res.userId !== userId);
  db.notifications = db.notifications.filter(item => item.userId !== userId);
  await saveDatabase();
  render();
  toast('Usuário excluído com sucesso.');
}

async function decideTeacherRequest(requestId, decision) {
  const request = (db.teacherRequests || []).find(item => String(item.id) === String(requestId));
  if (!request || request.status !== 'PENDENTE' || currentUser()?.role !== 'ADM') return;
  if (decision === 'RECUSADA' && !window.confirm(`Recusar a solicitação de “${request.name}”?`)) return;
  if (IS_HTTP_BACKEND) {
    try {
      const action = decision === 'APROVADA' ? 'teacher_request_approve' : 'teacher_request_reject';
      const response = await apiRequest(action, { method: 'POST', body: { requestId: Number(request.id) } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível decidir esta solicitação.', 'error'); return; }
      request.status = decision;
      request.decidedAt = todayISO();
      const localUser = db.users.find(item => String(item.id) === `mysql-user-${request.userId}`);
      if (localUser) { localUser.teacherRequestStatus = decision; if (decision === 'APROVADA') localUser.role = 'PROFESSOR'; }
      render();
      toast(decision === 'APROVADA' ? 'Professor aprovado com sucesso.' : 'Solicitação recusada.');
      return;
    } catch { toast('O servidor não respondeu. Tente novamente.', 'error'); return; }
  }
  request.status = decision;
  request.decidedAt = todayISO();
  const localUser = db.users.find(item => String(item.id) === String(request.userId));
  if (localUser) { localUser.teacherRequestStatus = decision; if (decision === 'APROVADA') localUser.role = 'PROFESSOR'; }
  await saveDatabase();
  render();
  toast(decision === 'APROVADA' ? 'Professor aprovado com sucesso.' : 'Solicitação recusada.');
}

async function markNotificationsRead() {
  const beforeChange = JSON.stringify(db);
  userNotifications().forEach(item => { item.unread = false; });
  if (!(await saveDatabase())) { restoreDatabase(beforeChange); render(); toast('As notificações não foram sincronizadas.', 'error'); }
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'login-form') { event.preventDefault(); await handleLogin(form); }
  if (form.id === 'hero-search') { event.preventDefault(); ui.catalogQuery = String(new FormData(form).get('query') || '').trim(); ui.view = 'catalog'; render(); }
  if (form.id === 'catalog-search') { event.preventDefault(); ui.catalogQuery = String(new FormData(form).get('query') || '').trim(); render(); }
});

function renderPreservingFocus(selector, stateKey, value, selectionStart, selectionEnd) {
  ui[stateKey] = value;
  render();
  const refreshed = $(selector);
  if (!refreshed) return;
  refreshed.focus();
  if (typeof refreshed.setSelectionRange === 'function') refreshed.setSelectionRange(selectionStart, selectionEnd);
}

document.addEventListener('input', event => {
  if (event.target.matches('[data-admin-book-search]')) {
    ui.adminBookPage = 1;
    renderPreservingFocus('[data-admin-book-search]', 'adminBookQuery', event.target.value, event.target.selectionStart ?? event.target.value.length, event.target.selectionEnd ?? event.target.value.length);
  }
  if (event.target.matches('[data-user-search]')) {
    renderPreservingFocus('[data-user-search]', 'userQuery', event.target.value, event.target.selectionStart ?? event.target.value.length, event.target.selectionEnd ?? event.target.value.length);
  }
});

document.addEventListener('change', event => {
  if (event.target.matches('[data-catalog-filter="subject"]')) { ui.catalogGenre = event.target.value; ui.catalogPage = 1; render(); }
  if (event.target.matches('[data-catalog-filter="availability"]')) { ui.catalogAvailability = event.target.value; ui.catalogPage = 1; render(); }
  if (event.target.matches('[data-reservation-filter]')) { ui.reservationStatus = event.target.value; render(); }
  if (event.target.matches('[data-schedule-day]')) { db.librarySchedule[event.target.dataset.scheduleDay] = event.target.checked; saveDatabase(); render(); toast('Dias de atendimento atualizados.'); }
});

document.addEventListener('click', event => {
  const view = event.target.closest('[data-view]');
  if (view) { event.preventDefault(); ui.view = view.dataset.view; ui.sidebarOpen = false; render(); return; }
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const type = action.dataset.action;
  if (type === 'toggle-password') { const input = $('#login-password'); input.type = input.type === 'password' ? 'text' : 'password'; return; }
  if (type === 'logout') {
    if (IS_HTTP_BACKEND) apiRequest('logout', { method: 'POST' }).catch(() => {});
    sessionStorage.removeItem(SESSION_KEY); ui.modal = null; render(); return;
  }
  if (type === 'toggle-sidebar') { ui.sidebarOpen = !ui.sidebarOpen; render(); return; }
  if (type === 'toggle-notifications') { ui.notificationsOpen = !ui.notificationsOpen; if (ui.notificationsOpen) markNotificationsRead(); render(); return; }
  if (type === 'close-modal' || event.target.matches('[data-modal-backdrop]')) { closeModal(); return; }
  if (type === 'open-book-detail') { openBookDetail(action.dataset.bookId); return; }
  if (type === 'toggle-favorite') { toggleFavorite(action.dataset.bookId); return; }
  if (type === 'reserve-book') { handleReserve(action.dataset.bookId); return; }
  if (type === 'cancel-reservation') { cancelReservation(action.dataset.resId); return; }
  if (type === 'open-book-form') { openBookForm(action.dataset.bookId || ''); return; }
  if (type === 'delete-book') { deleteBook(action.dataset.bookId); return; }
  if (type === 'pickup-reservation') { pickupReservation(action.dataset.resId); return; }
  if (type === 'return-reservation') { returnReservation(action.dataset.resId); return; }
  if (type === 'open-queue') { ui.view = 'admin-queues'; render(); return; }
  if (type === 'promote-next') { manualPromote(action.dataset.bookId); return; }
  if (type === 'catalog-page') { ui.catalogPage = Number(action.dataset.page) || 1; render(); return; }
  if (type === 'admin-book-page') { ui.adminBookPage = Number(action.dataset.page) || 1; render(); return; }
  if (type === 'open-user-form') { ui.modal = { type: 'user-form' }; render(); return; }
  if (type === 'open-register-form') { ui.modal = { type: 'register-form' }; render(); return; }
  if (type === 'open-recovery-form') { ui.modal = { type: 'recovery-form', step: 'request' }; render(); return; }
  if (type === 'recovery-login') { handleRecoveryLogin(); return; }
  if (type === 'open-admin-loan-form') { ui.modal = { type: 'admin-loan-form' }; render(); return; }
  if (type === 'open-profile-form') { ui.profileSavedAt = 0; ui.modal = { type: 'profile-form' }; render(); return; }
  if (type === 'open-admin-student-profile') { openAdminStudentProfile(action.dataset.userId); return; }
  if (type === 'open-admin-student-profile-edit') { if (ui.modal?.profile) { ui.modal = { type: 'admin-student-profile-form', profile: ui.modal.profile }; render(); } return; }
  if (type === 'toggle-user') { toggleUser(action.dataset.userId); }
  if (type === 'delete-user') { deleteUser(action.dataset.userId); }
  if (type === 'approve-teacher-request') { decideTeacherRequest(action.dataset.requestId, 'APROVADA'); }
  if (type === 'reject-teacher-request') { decideTeacherRequest(action.dataset.requestId, 'RECUSADA'); }
});

(async function boot() {
  // Mostra a tela imediatamente usando o cache local. Assim uma falha ou
  // demora do MySQL não deixa o #app vazio enquanto o servidor responde.
  try { db = normalizeDatabase(JSON.parse(localStorage.getItem(STORAGE_KEY)) || seedDB()); } catch { db = seedDB(); }
  render();
  await loadDatabase();
  render();
})();
