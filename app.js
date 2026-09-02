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
<<<<<<< HEAD
const CLASSROOMS = ['1MTEC', '1EMIF', '2MTEC', '2EMIF', '3MTEC', '3EMIF'];
const PROFILE_THEMES = ['blue', 'violet', 'orange', 'green', 'rose', 'cyan'];
=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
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
  sidebarOpen: false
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

<<<<<<< HEAD
function institutionalEmailIsValid(email, role) {
  const normalized = String(email || '').trim().toLowerCase();
  const separator = normalized.lastIndexOf('@');
  if (separator <= 0) return false;
  const domain = normalized.slice(separator + 1);
  return role === 'PROFESSOR' ? domain === 'cps.sp.gov.br' : domain === 'aluno.cps.sp.gov.br';
}

=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
function seedBook(data) {
  return normalizeBook(data);
}

function seedDB() {
  return {
<<<<<<< HEAD
    users: [],
=======
    users: [{ id: 'admin-1', name: 'Haidê Augusta Rosa', ra: '99999', role: 'ADM', email: 'haide.rosa@etec.sp.gov.br', active: true, passwordHash: '' }],
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
    books: [],
    reservations: [],
    notifications: []
  };

<<<<<<< HEAD
=======
  /* Dados de demonstração antigos mantidos apenas como referência histórica.
     O sistema não os utiliza mais. */
  const books = [
    seedBook({ id: 'book-1', code: 'LIV-0001', title: 'O Pequeno Príncipe', authorFirst: 'Antoine de', authorLast: 'Saint-Exupéry', publisher: 'HarperCollins', genre: 'Literatura', isbn: '9788522031447', year: 1943, pages: 96, total: 3, description: 'Um piloto perdido no deserto conhece um pequeno príncipe que viaja por diferentes planetas. Uma história sobre amizade, amor, solidão e o verdadeiro valor das coisas.', color: '#315c99', accent: '#f5bd72' }),
    seedBook({ id: 'book-2', code: 'LIV-0002', title: 'Dom Casmurro', authorFirst: 'Machado de', authorLast: 'Assis', publisher: 'Penguin-Companhia', genre: 'Romance', isbn: '9788563560382', year: 1899, pages: 256, total: 4, description: 'Bentinho narra sua vida, suas memórias e a relação com Capitu em uma das obras mais importantes da literatura brasileira.', color: '#70435b', accent: '#d99b9d' }),
    seedBook({ id: 'book-3', code: 'LIV-0003', title: 'O Hobbit', authorFirst: 'J. R. R.', authorLast: 'Tolkien', publisher: 'HarperCollins', genre: 'Fantasia', isbn: '9788595084742', year: 1937, pages: 336, total: 2, description: 'Bilbo Bolseiro deixa o conforto de sua toca para acompanhar anões e um mago em uma aventura até a Montanha Solitária.', color: '#3b644f', accent: '#e5b657' }),
    seedBook({ id: 'book-4', code: 'LIV-0004', title: 'Harry Potter e a Pedra Filosofal', authorFirst: 'J. K.', authorLast: 'Rowling', publisher: 'Rocco', genre: 'Fantasia', isbn: '9788532530783', year: 1997, pages: 264, total: 3, description: 'Harry descobre que é um bruxo e começa seus estudos em Hogwarts, onde encontra novos amigos e um mistério perigoso.', color: '#3c4e83', accent: '#d5ad45' }),
    seedBook({ id: 'book-5', code: 'LIV-0005', title: 'Torto Arado', authorFirst: 'Itamar', authorLast: 'Vieira Junior', publisher: 'Todavia', genre: 'Literatura Brasileira', isbn: '9786580309312', year: 2019, pages: 264, total: 2, description: 'Duas irmãs vivem em uma fazenda no sertão baiano e enfrentam as marcas da terra, da família e da desigualdade.', color: '#805139', accent: '#d8a26c' }),
    seedBook({ id: 'book-6', code: 'LIV-0006', title: 'Extraordinário', authorFirst: 'R. J.', authorLast: 'Palacio', publisher: 'Intrínseca', genre: 'Juvenil', isbn: '9788580573015', year: 2012, pages: 320, total: 2, description: 'Auggie nasceu com uma deformidade facial e, aos dez anos, vai pela primeira vez a uma escola regular. Uma história sobre empatia e coragem.', color: '#537b87', accent: '#f3c26b' }),
    seedBook({ id: 'book-7', code: 'LIV-0007', title: 'Coraline', authorFirst: 'Neil', authorLast: 'Gaiman', publisher: 'Intrínseca', genre: 'Fantasia', isbn: '9788551001133', year: 2002, pages: 224, total: 1, description: 'Ao explorar uma porta secreta, Coraline encontra uma versão aparentemente perfeita de sua casa — e uma ameaça que não esperava.', color: '#303c70', accent: '#d87572' }),
    seedBook({ id: 'book-8', code: 'LIV-0008', title: 'Capitães da Areia', authorFirst: 'Jorge', authorLast: 'Amado', publisher: 'Companhia das Letras', genre: 'Literatura Brasileira', isbn: '9788535911695', year: 1937, pages: 280, total: 2, description: 'A vida de um grupo de meninos abandonados que vivem em um trapiche de Salvador e constroem laços de amizade e resistência.', color: '#77523c', accent: '#e3a365' })
  ];

  const users = [
    { id: 'user-1', name: 'Ana Clara Souza', ra: '12345', role: 'ALUNO', email: 'ana.souza@etec.sp.gov.br', cpf: '123.456.789-00', active: true, passwordHash: '' },
    { id: 'user-2', name: 'Bruno Oliveira', ra: '23456', role: 'ALUNO', email: 'bruno.oliveira@etec.sp.gov.br', cpf: '234.567.890-11', active: true, passwordHash: '' },
    { id: 'user-3', name: 'Camila Santos', ra: '34567', role: 'ALUNO', email: 'camila.santos@etec.sp.gov.br', cpf: '345.678.901-22', active: true, passwordHash: '' },
    { id: 'user-4', name: 'Diego Lima', ra: '45678', role: 'ALUNO', email: 'diego.lima@etec.sp.gov.br', cpf: '456.789.012-33', active: true, passwordHash: '' },
    { id: 'user-5', name: 'Julia Martins', ra: '56789', role: 'ALUNO', email: 'julia.martins@etec.sp.gov.br', cpf: '567.890.123-44', active: true, passwordHash: '' },
    { id: 'user-6', name: 'Lucas Ferreira', ra: '67890', role: 'ALUNO', email: 'lucas.ferreira@etec.sp.gov.br', cpf: '678.901.234-55', active: true, passwordHash: '' },
    { id: 'admin-1', name: 'Haidê Augusta Rosa', ra: '99999', role: 'ADM', email: 'haide.rosa@etec.sp.gov.br', cpf: '999.999.999-99', active: true, passwordHash: '' }
  ];

  const ago = days => { const d = new Date(); d.setDate(d.getDate() - days); return d.toISOString(); };
  const reservations = [
    { id: 'res-1', userId: 'user-1', bookId: 'book-4', status: 'AGUARDANDO', reservedAt: ago(2) },
    { id: 'res-2', userId: 'user-2', bookId: 'book-4', status: 'AGUARDANDO', reservedAt: ago(1) },
    { id: 'res-3', userId: 'user-6', bookId: 'book-4', status: 'AGUARDANDO', reservedAt: ago(0) },
    { id: 'res-4', userId: 'user-3', bookId: 'book-4', status: 'RETIRADO', reservedAt: ago(14), pickupDate: ago(12), dueDate: addDaysISO(2) },
    { id: 'res-5', userId: 'user-4', bookId: 'book-4', status: 'RETIRADO', reservedAt: ago(13), pickupDate: ago(11), dueDate: addDaysISO(-1) },
    { id: 'res-6', userId: 'user-5', bookId: 'book-4', status: 'RETIRADO', reservedAt: ago(12), pickupDate: ago(10), dueDate: addDaysISO(4) },
    { id: 'res-7', userId: 'user-2', bookId: 'book-1', status: 'RESERVADO', reservedAt: ago(1) },
    { id: 'res-8', userId: 'user-1', bookId: 'book-3', status: 'RETIRADO', reservedAt: ago(8), pickupDate: ago(6), dueDate: addDaysISO(8) },
    { id: 'res-9', userId: 'user-1', bookId: 'book-5', status: 'DEVOLVIDO', reservedAt: ago(30), pickupDate: ago(28), dueDate: ago(14), returnDate: ago(16) },
    { id: 'res-10', userId: 'user-3', bookId: 'book-2', status: 'DEVOLVIDO', reservedAt: ago(55), pickupDate: ago(52), dueDate: ago(38), returnDate: ago(40) }
  ];

  return {
    users,
    books,
    reservations,
    notifications: [
      { id: 'not-1', userId: 'user-1', title: 'Você está na fila', message: 'Harry Potter e a Pedra Filosofal: há 3 pessoas na sua frente.', date: ago(2), unread: true },
      { id: 'not-2', userId: 'admin-1', title: 'Painel pronto', message: 'Acompanhe reservas, filas e empréstimos pelo painel administrativo.', date: ago(0), unread: true }
    ]
  };
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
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
<<<<<<< HEAD
      role: ['ADM', 'PROFESSOR', 'EXTERNO'].includes(user.role) ? user.role : 'ALUNO',
      classroom: CLASSROOMS.includes(user.classroom) ? user.classroom : '',
      bio: String(user.bio || '').slice(0, 240),
      favoriteBookId: user.favoriteBookId === null || user.favoriteBookId === undefined ? '' : String(user.favoriteBookId),
      profileTheme: PROFILE_THEMES.includes(user.profileTheme) ? user.profileTheme : 'blue'
=======
      role: ['ADM', 'PROFESSOR', 'EXTERNO'].includes(user.role) ? user.role : 'ALUNO'
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
    })) : [],
    books: Array.isArray(source.books) ? source.books.map(normalizeBook) : [],
    reservations: Array.isArray(source.reservations) ? source.reservations : [],
    notifications: Array.isArray(source.notifications) ? source.notifications : [],
    librarySchedule: schedule
  };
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
    try {
      const catalogResponse = await fetch(`${API_STATE_URL}?action=books&limit=10000`, { credentials: 'include', cache: 'no-store' });
      if (catalogResponse.ok) {
        const catalog = await catalogResponse.json();
        publicBooks = Array.isArray(catalog.books) ? catalog.books.map(normalizeBook) : [];
      }
    } catch (error) {
      console.error('TecHUB catálogo MySQL:', error);
    }
    try {
      const sessionResponse = await fetch(`${API_STATE_URL}?action=session`, { credentials: 'include', cache: 'no-store' });
      if (sessionResponse.ok) {
        const sessionResult = await sessionResponse.json();
        serverSessionUser = sessionResult.user || null;
        csrfToken = typeof sessionResult.csrfToken === 'string' ? sessionResult.csrfToken : '';
      }
    } catch (error) {
      console.error('TecHUB sessão MySQL:', error);
    }
    try {
      const response = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) {
        if (response.status !== 401) console.error(`TecHUB estado MySQL: HTTP ${response.status}`);
        throw new Error(`HTTP ${response.status}`);
      }
      const remote = await response.json();
      remoteAvailable = true;
      if (remote.db) { db = normalizeDatabase(remote.db); loadedFromServer = true; }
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
<<<<<<< HEAD
  if (serverSessionUser) {
    const stateUser = db.users.find(item => item.ra === serverSessionUser.ra && item.active);
    if (stateUser) mergeServerUser(stateUser, serverSessionUser);
  }
  if (IS_HTTP_BACKEND && !serverSessionUser) sessionStorage.removeItem(SESSION_KEY);
  const beforeNormalization = JSON.stringify(db);
  removeDemoData();
=======
  if (IS_HTTP_BACKEND && !serverSessionUser) sessionStorage.removeItem(SESSION_KEY);
  const beforeNormalization = JSON.stringify(db);
  removeDemoData();
  const administrator = db.users.find(user => user.id === 'admin-1' && user.role === 'ADM');
  if (administrator) {
    administrator.name = 'Haidê Augusta Rosa';
    administrator.email = administrator.email === 'marina.alves@etec.sp.gov.br' ? 'haide.rosa@etec.sp.gov.br' : administrator.email;
  }
  for (const user of db.users) {
    if (!user.passwordHash) user.passwordHash = await hashPassword(user.id === 'admin-1' ? '111111111' : 'techub123');
  }
  // Corrige a conta administrativa criada pela versão que usava a senha padrão.
  if (administrator && administrator.passwordHash === await hashPassword('techub123')) {
    administrator.passwordHash = await hashPassword('111111111');
  }
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  lastLocalSnapshot = JSON.stringify(db);
  localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
  if (beforeNormalization !== JSON.stringify(db) && currentUser()) await saveDatabase();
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
    const response = await fetch(`${API_STATE_URL}?action=save_state`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: snapshot
    });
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
  if (!IS_HTTP_BACKEND || syncInProgress || remoteWritesPending > 0) return;
  syncInProgress = true;
  try {
    const response = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
    if (!response.ok) return;
    const remote = await response.json();
    if (!remote.db) return;
    remoteAvailable = true;
    const incoming = JSON.stringify(remote.db);
    if (incoming === lastLocalSnapshot || incoming === JSON.stringify(db)) return;
    db = normalizeDatabase(remote.db);
    removeDemoData();
    lastLocalSnapshot = JSON.stringify(db);
    localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    if (!currentUser()) sessionStorage.removeItem(SESSION_KEY);
    render();
    toast('Painel atualizado com uma nova movimentação.', 'success');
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

<<<<<<< HEAD
function mergeServerUser(target, serverUser = {}) {
  if (!target || !serverUser) return target;
  target.name = serverUser.name || serverUser.nome || target.name;
  target.email = serverUser.email ?? target.email;
  target.role = serverUser.role || serverUser.tipo || target.role;
  target.classroom = CLASSROOMS.includes(serverUser.classroom) ? serverUser.classroom : '';
  target.bio = String(serverUser.bio || '').slice(0, 240);
  target.favoriteBookId = serverUser.favoriteBookId === null || serverUser.favoriteBookId === undefined ? '' : String(serverUser.favoriteBookId);
  target.profileTheme = PROFILE_THEMES.includes(serverUser.profileTheme) ? serverUser.profileTheme : 'blue';
  return target;
}

function getBook(id) { return db.books.find(book => String(book.id) === String(id)); }
function getUser(id) { return db.users.find(user => String(user.id) === String(id)); }
=======
function getBook(id) { return db.books.find(book => book.id === id); }
function getUser(id) { return db.users.find(user => user.id === id); }
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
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
      <div class="brand"><span class="brand-mark">✦</span><div>TecHUB<small>Biblioteca escolar</small></div></div>
<<<<<<< HEAD
      <h2>Bem-vindo de volta</h2><p>Entre com seu RA e RM/senha para acessar sua biblioteca.</p>
      <form id="login-form">
        <div class="field"><label for="login-ra">RA</label><input id="login-ra" name="ra" inputmode="numeric" maxlength="8" placeholder="Digite seu RA" required></div>
        <div class="field"><label for="login-password">RM / senha</label><div class="password-wrap"><input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Digite seu RM ou senha" required><button class="password-toggle" type="button" data-action="toggle-password" aria-label="Mostrar senha">◉</button></div></div>
        <div class="form-error" id="login-error"></div>
        <button class="primary-btn wide" type="submit">Entrar na biblioteca <span>→</span></button>
      </form>
      <button class="recovery-btn wide" type="button" data-action="open-recovery-form">
        <span class="recovery-btn-icon" aria-hidden="true">?</span>
        <span class="recovery-btn-copy"><strong>Esqueci meu RM / senha</strong><small>Receber um código no e-mail institucional</small></span>
        <span class="recovery-btn-arrow" aria-hidden="true">→</span>
      </button>
=======
      <h2>Bem-vindo de volta</h2><p>Entre com seu RA e senha para acessar sua biblioteca.</p>
      <form id="login-form">
        <div class="field"><label for="login-ra">RA</label><input id="login-ra" name="ra" inputmode="numeric" maxlength="8" placeholder="Digite seu RA" required></div>
        <div class="field"><label for="login-password">Senha / RG</label><div class="password-wrap"><input id="login-password" name="password" type="password" placeholder="Digite sua senha" required><button class="password-toggle" type="button" data-action="toggle-password" aria-label="Mostrar senha">◉</button></div></div>
        <div class="form-error" id="login-error"></div>
        <button class="primary-btn wide" type="submit">Entrar na biblioteca <span>→</span></button>
      </form>
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
      <button class="secondary-btn wide" style="margin-top:14px" type="button" data-action="open-register-form">＋ Criar usuário</button>
      <div class="login-footer">TecHUB Biblioteca Escolar · protótipo local para demonstração</div>
    </div></section>
  </div>`;
}

function navItem(view, icon, label, count = '') {
  return `<button class="nav-item ${ui.view === view ? 'active' : ''}" data-view="${view}"><span>${icon}</span>${label}${count ? `<span class="count">${count}</span>` : ''}</button>`;
}

<<<<<<< HEAD
function profileThemeClass(user) {
  return `profile-theme-${PROFILE_THEMES.includes(user?.profileTheme) ? user.profileTheme : 'blue'}`;
}

=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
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
<<<<<<< HEAD
      ${user.role === 'ALUNO' ? navItem('profile', '☺', 'Meu perfil') : ''}
      ${admin ? `<div class="nav-label">Administração</div>${navItem('admin-books', '▦', 'Gerenciar livros')}${navItem('admin-reservations', '▣', 'Reservas')}${navItem('admin-queues', '⇄', 'Filas de espera', db.reservations.filter(res => res.status === 'AGUARDANDO').length || '')}${navItem('admin-users', '♙', 'Usuários')}` : ''}
      <div class="sidebar-bottom"><div class="user-mini"><span class="avatar ${admin ? 'orange' : profileThemeClass(user)}">${initials(user.name)}</span><div><strong>${esc(user.name)}</strong><span>${admin ? 'Bibliotecária · ADM' : `${user.classroom ? `${esc(user.classroom)} · ` : ''}${userRoleLabel(user.role)} · RA ${esc(user.ra)}`}</span></div></div><button class="nav-item" data-action="logout"><span>↪</span>Sair</button></div>
    </aside>
    <section class="content">
      <header class="topbar"><div style="display:flex;align-items:center;gap:11px"><button class="icon-btn mobile-menu" data-action="toggle-sidebar">☰</button><div class="breadcrumb">TecHUB / <strong>${esc(viewLabel(ui.view))}</strong></div></div><div class="top-actions"><div class="notification-wrap"><button class="icon-btn notification-btn" data-action="toggle-notifications">♢${unread ? '<i class="notification-dot"></i>' : ''}</button><div class="notification-menu ${ui.notificationsOpen ? 'show' : ''}">${renderNotificationMenu()}</div></div>${user.role === 'ALUNO' ? `<button class="avatar avatar-button ${profileThemeClass(user)}" data-view="profile" aria-label="Abrir meu perfil">${initials(user.name)}</button>` : `<span class="avatar ${admin ? 'orange' : ''}">${initials(user.name)}</span>`}</div></header>
=======
      ${admin ? `<div class="nav-label">Administração</div>${navItem('admin-books', '▦', 'Gerenciar livros')}${navItem('admin-reservations', '▣', 'Reservas')}${navItem('admin-queues', '⇄', 'Filas de espera', db.reservations.filter(res => res.status === 'AGUARDANDO').length || '')}${navItem('admin-users', '♙', 'Usuários')}` : ''}
      <div class="sidebar-bottom"><div class="user-mini"><span class="avatar ${admin ? 'orange' : ''}">${initials(user.name)}</span><div><strong>${esc(user.name)}</strong><span>${admin ? 'Bibliotecária · ADM' : `${userRoleLabel(user.role)} · RA ${esc(user.ra)}`}</span></div></div><button class="nav-item" data-action="logout"><span>↪</span>Sair</button></div>
    </aside>
    <section class="content">
      <header class="topbar"><div style="display:flex;align-items:center;gap:11px"><button class="icon-btn mobile-menu" data-action="toggle-sidebar">☰</button><div class="breadcrumb">TecHUB / <strong>${esc(viewLabel(ui.view))}</strong></div></div><div class="top-actions"><div class="notification-wrap"><button class="icon-btn notification-btn" data-action="toggle-notifications">♢${unread ? '<i class="notification-dot"></i>' : ''}</button><div class="notification-menu ${ui.notificationsOpen ? 'show' : ''}">${renderNotificationMenu()}</div></div><span class="avatar ${admin ? 'orange' : ''}">${initials(user.name)}</span></div></header>
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
      <main class="page">${renderView(user)}</main>
    </section>
  </div>`;
}

function viewLabel(view) {
<<<<<<< HEAD
  return ({ home: 'Início', catalog: 'Catálogo', reservations: 'Minhas reservas', history: 'Meu histórico', profile: 'Meu perfil', 'admin-books': 'Gerenciar livros', 'admin-reservations': 'Reservas', 'admin-queues': 'Filas de espera', 'admin-users': 'Usuários' }[view] || 'Início');
=======
  return ({ home: 'Início', catalog: 'Catálogo', reservations: 'Minhas reservas', history: 'Meu histórico', 'admin-books': 'Gerenciar livros', 'admin-reservations': 'Reservas', 'admin-queues': 'Filas de espera', 'admin-users': 'Usuários' }[view] || 'Início');
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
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
<<<<<<< HEAD
  if (ui.view === 'profile' && user.role === 'ALUNO') return renderStudentProfile(user);
=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  if (ui.view === 'admin-books' && user.role === 'ADM') return renderAdminBooks();
  if (ui.view === 'admin-reservations' && user.role === 'ADM') return renderAdminReservations();
  if (ui.view === 'admin-queues' && user.role === 'ADM') return renderAdminQueues();
  if (ui.view === 'admin-users' && user.role === 'ADM') return renderAdminUsers();
  ui.view = 'home';
  return renderView(user);
}

<<<<<<< HEAD
function readingLevelName(level) {
  if (level >= 8) return 'Lenda da biblioteca';
  if (level >= 6) return 'Mestre das histórias';
  if (level >= 4) return 'Devorador de livros';
  if (level >= 2) return 'Explorador literário';
  return 'Leitor iniciante';
}

function readingStats(user) {
  const all = reservationsForUser(user.id);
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
  const favoriteBook = user.favoriteBookId ? getBook(user.favoriteBookId) : null;
  const badges = [
    { icon: '✦', name: 'Primeiro capítulo', description: 'Pegou o primeiro livro', unlocked: picked.length >= 1 },
    { icon: '⚡', name: 'Ritmo de leitura', description: 'Concluiu 5 livros', unlocked: returned.length >= 5 },
    { icon: '♛', name: 'Devorador', description: 'Concluiu 10 livros', unlocked: returned.length >= 10 },
    { icon: '⌁', name: 'Explorador', description: 'Leu 3 assuntos diferentes', unlocked: uniqueSubjects >= 3 },
    { icon: '✓', name: 'No prazo', description: 'Fez 3 devoluções pontuais', unlocked: onTime >= 3 },
    { icon: '♥', name: 'Perfil completo', description: 'Escolheu turma e favorito', unlocked: Boolean(user.classroom && favoriteBook) }
  ];
  return { picked, returned, readingNow, mostReadBook, mostReadCount: mostReadEntry?.[1] || 0, uniqueSubjects, onTime, xp, level, levelXp, progress: Math.round((levelXp / 300) * 100), favoriteBook, badges };
}

function renderReadingPulse(user) {
  if (user.role !== 'ALUNO') return '';
  const stats = readingStats(user);
  return `<button class="reading-pulse ${profileThemeClass(user)}" data-view="profile"><span class="reading-pulse-level">Nível ${stats.level}</span><span class="reading-pulse-main"><strong>${esc(readingLevelName(stats.level))}</strong><small>${stats.levelXp} de 300 XP para o próximo nível</small><span class="xp-track"><i style="width:${stats.progress}%"></i></span></span><span class="reading-pulse-xp">${stats.xp}<small>XP total</small></span><span class="reading-pulse-arrow">→</span></button>`;
}

function renderStudentProfile(user) {
  const stats = readingStats(user);
  const unlocked = stats.badges.filter(item => item.unlocked).length;
  const favorite = stats.favoriteBook;
  const mostRead = stats.mostReadBook;
  return `<div class="profile-page">
    <section class="social-profile-hero ${profileThemeClass(user)}">
      <div class="profile-pattern" aria-hidden="true">✦</div>
      <div class="social-profile-main"><span class="social-avatar">${initials(user.name)}</span><div class="social-identity"><div class="profile-kicker">Meu perfil de leitor</div><h1>${esc(user.name)}</h1><div class="profile-tags"><span>${user.classroom ? esc(user.classroom) : 'Turma não informada'}</span><span>RA ${esc(user.ra)}</span><span>Nível ${stats.level}</span></div><p>${esc(user.bio || 'Conte um pouco sobre sua vibe literária e os tipos de história que você curte.')}</p></div><button class="profile-edit-btn" data-action="open-profile-form">✎ Editar perfil</button></div>
      <div class="hero-xp"><div><strong>${esc(readingLevelName(stats.level))}</strong><span>${stats.levelXp} / 300 XP neste nível</span></div><div class="hero-xp-track"><i style="width:${stats.progress}%"></i></div><b>${stats.xp} XP</b></div>
    </section>
    <div class="profile-stat-grid">
      <article><span class="profile-stat-icon">↗</span><div><strong>${stats.picked.length}</strong><small>livros pegos</small></div></article>
      <article><span class="profile-stat-icon">✓</span><div><strong>${stats.returned.length}</strong><small>leituras concluídas</small></div></article>
      <article><span class="profile-stat-icon">⌁</span><div><strong>${stats.uniqueSubjects}</strong><small>assuntos explorados</small></div></article>
      <article><span class="profile-stat-icon">◆</span><div><strong>${unlocked}/${stats.badges.length}</strong><small>conquistas</small></div></article>
    </div>
    <div class="profile-content-grid">
      <section class="profile-panel favorite-panel"><div class="profile-panel-head"><div><span class="panel-eyebrow">♥ Sua estante</span><h2>Livro favorito</h2></div>${favorite ? `<button class="profile-text-btn" data-action="open-book-detail" data-book-id="${esc(favorite.id)}">Ver livro →</button>` : ''}</div>${favorite ? `<div class="featured-profile-book"><img src="${esc(favorite.cover)}" alt="Capa de ${esc(favorite.title)}"><div><span class="book-subject-pill">${esc(favorite.subject)}</span><h3>${esc(favorite.title)}</h3><p>${esc(authorLabel(favorite.authorFirst, favorite.authorLast))}</p><small>O livro que representa seu gosto por histórias.</small></div></div>` : `<div class="profile-empty"><span>♡</span><div><strong>Sua estante ainda está vazia</strong><p>Edite o perfil e escolha um livro favorito do catálogo.</p></div></div>`}</section>
      <section class="profile-panel"><div class="profile-panel-head"><div><span class="panel-eyebrow">◷ Retrospectiva</span><h2>Livro mais lido</h2></div></div>${mostRead ? `<div class="most-read-book"><img src="${esc(mostRead.cover)}" alt="Capa de ${esc(mostRead.title)}"><div><span class="mini-ranking">#1 no seu histórico</span><h3>${esc(mostRead.title)}</h3><p>${stats.mostReadCount} ${stats.mostReadCount === 1 ? 'retirada registrada' : 'retiradas registradas'}</p></div></div>` : `<div class="profile-empty"><span>◷</span><div><strong>A história começa agora</strong><p>Seu livro mais lido aparecerá depois da primeira retirada.</p></div></div>`}</section>
    </div>
    <section class="profile-panel achievements-panel"><div class="profile-panel-head"><div><span class="panel-eyebrow">✦ Desafios</span><h2>Conquistas de leitura</h2><p>Continue lendo para liberar novos selos.</p></div><span class="achievement-count">${unlocked} desbloqueadas</span></div><div class="badge-grid">${stats.badges.map(badge => `<article class="reader-badge ${badge.unlocked ? 'unlocked' : 'locked'}"><span>${badge.icon}</span><div><strong>${esc(badge.name)}</strong><small>${esc(badge.description)}</small></div>${badge.unlocked ? '<i>Conquistado</i>' : '<i>Bloqueado</i>'}</article>`).join('')}</div></section>
    <section class="xp-guide"><span>⚡</span><div><strong>Como ganhar XP?</strong><p>Cada livro retirado vale 60 XP. Quando a devolução é concluída, ele passa a valer 120 XP. Reservas e cancelamentos não geram pontos.</p></div></section>
  </div>`;
}

=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
function renderStudentHome(user) {
  const active = reservationsForUser(user.id).filter(res => ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status));
  const waiting = active.filter(res => res.status === 'AGUARDANDO');
  const history = reservationsForUser(user.id).filter(res => ['RETIRADO', 'DEVOLVIDO'].includes(res.status));
  return `<div class="hero"><div class="hero-content"><p class="eyebrow" style="color:#a9cbff">Olá, ${esc(user.name.split(' ')[0])}!</p><h1>Que história você quer <span>descobrir</span> hoje?</h1><p>Pesquise no acervo da biblioteca, confira a disponibilidade e reserve seu próximo livro.</p><form class="hero-search" id="hero-search"><input name="query" placeholder="Pesquise por título, autor, assunto ou editora..."><button class="primary-btn" type="submit">Pesquisar</button></form></div></div>
<<<<<<< HEAD
    ${renderStudentNotices(user)}${renderReadingPulse(user)}${renderPickupNotice()}
=======
    ${renderStudentNotices(user)}${renderPickupNotice()}
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
    <div class="section-head"><h2>Livros em destaque</h2><a href="#" data-view="catalog">Ver catálogo completo →</a></div><div class="book-grid">${db.books.slice(0, 4).map(renderBookCard).join('')}</div>
    <div style="margin-top:32px" class="stat-grid"><div class="stat-card"><div class="stat-top"><span>Reservas ativas</span><span class="stat-icon">▣</span></div><div class="stat-value">${active.filter(res => ['RESERVADO', 'RETIRADO'].includes(res.status)).length}</div><div class="stat-note">livros reservados ou retirados</div></div><div class="stat-card"><div class="stat-top"><span>Na fila de espera</span><span class="stat-icon">⇄</span></div><div class="stat-value">${waiting.length}</div><div class="stat-note">aguardando sua vez</div></div><div class="stat-card"><div class="stat-top"><span>Histórico</span><span class="stat-icon">◷</span></div><div class="stat-value">${history.length}</div><div class="stat-note">empréstimos registrados</div></div><div class="stat-card"><div class="stat-top"><span>Acervo total</span><span class="stat-icon">▤</span></div><div class="stat-value">${db.books.reduce((sum, book) => sum + Number(book.total), 0)}</div><div class="stat-note">exemplares na biblioteca</div></div></div>`;
}

function renderStudentNotices(user) {
  const notices = userNotifications().filter(item => item.unread).slice(0, 2);
  return notices.map(item => `<div class="notice-banner"><span>◉</span><div><strong>${esc(item.title)}</strong>${esc(item.message)}</div></div>`).join('');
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
  return `<div class="page-title-row"><div><p class="eyebrow">Administração</p><h1>Usuários cadastrados</h1><p class="subtitle">Consulte alunos, professores e externos com acesso à biblioteca.</p></div><button class="primary-btn" data-action="open-user-form">＋ Criar usuário</button></div><div class="toolbar"><input class="search-input" data-user-search value="${esc(ui.userQuery)}" placeholder="Pesquisar por nome, RA ou e-mail..."><span class="tag gray">${users.length} usuários</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Usuário</th><th>RA / Perfil</th><th>Contato</th><th>Movimentações</th><th>Status</th><th>Ações</th></tr></thead><tbody>${users.map(user => { const movements = db.reservations.filter(res => res.userId === user.id).length; return `<tr><td><div class="table-book"><span class="avatar ${user.role === 'ADM' ? 'orange' : ''}">${initials(user.name)}</span><div><strong>${esc(user.name)}</strong><span style="display:block;color:var(--muted);font-size:11px">${userRoleLabel(user.role)}</span></div></div></td><td><strong>${esc(user.ra)}</strong><span style="display:block;color:var(--muted);font-size:11px">${userRoleLabel(user.role)}</span></td><td>${esc(user.email || '—')}</td><td>${movements} registro${movements === 1 ? '' : 's'}</td><td><span class="tag ${user.active ? 'green' : 'red'}">${user.active ? 'Ativo' : 'Bloqueado'}</span></td><td>${user.id !== currentUser().id ? `<div class="actions"><button class="${user.active ? '' : 'green'}" data-action="toggle-user" data-user-id="${user.id}">${user.active ? 'Bloquear' : 'Reativar'}</button><button class="danger" data-action="delete-user" data-user-id="${user.id}">Excluir</button></div>` : '<span style="color:var(--muted);font-size:11px">Conta atual</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
}

function renderModal(modal) {
  if (modal.type === 'detail') return renderDetailModal(getBook(modal.bookId));
  if (modal.type === 'book-form') return renderBookFormModal(modal.bookId ? getBook(modal.bookId) : null);
  if (modal.type === 'user-form') return renderUserFormModal();
  if (modal.type === 'register-form') return renderRegisterFormModal();
<<<<<<< HEAD
  if (modal.type === 'recovery-form') return renderRecoveryModal();
  if (modal.type === 'admin-loan-form') return renderAdminLoanFormModal();
  if (modal.type === 'profile-form') return renderProfileFormModal();
=======
  if (modal.type === 'admin-loan-form') return renderAdminLoanFormModal();
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  return '';
}

function renderDetailModal(book) {
  if (!book) return '';
  const user = currentUser(); const available = availableCopies(book); const ownActive = user && db.reservations.find(res => res.userId === user.id && res.bookId === book.id && ['RESERVADO', 'AGUARDANDO', 'RETIRADO'].includes(res.status)); const position = ownActive?.status === 'AGUARDANDO' ? waitingForBook(book.id).findIndex(res => res.id === ownActive.id) + 1 : 0;
  let action = '';
  if (canBorrow(user)) {
    if (ownActive?.status === 'AGUARDANDO') action = `<button class="secondary-btn" disabled>Você está na fila · posição ${position}</button>`;
    else if (ownActive) action = `<button class="secondary-btn" disabled>Você já possui este livro</button>`;
    else action = `<button class="primary-btn" data-action="reserve-book" data-book-id="${book.id}">${available > 0 ? 'Reservar livro' : 'Entrar na fila'}</button>`;
  }
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal large" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Detalhes do livro</p><h2>${esc(book.title)}</h2><p>${esc(book.registrationNumber)} · ${esc(book.publisher)}</p></div><button class="icon-btn" data-action="close-modal">×</button></div><div class="modal-body"><div class="detail-layout"><img class="detail-cover" src="${esc(book.cover)}" alt="Capa de ${esc(book.title)}"><div><h2>${esc(book.title)}</h2><p class="detail-author">${esc(authorLabel(book.authorFirst, book.authorLast))}</p><p class="detail-description">${esc(book.description || 'Sem descrição cadastrada.')}</p><div class="detail-specs"><div class="detail-spec"><span>Assunto</span><strong>${esc(book.subject)}</strong></div><div class="detail-spec"><span>Ano</span><strong>${book.year || '—'}</strong></div><div class="detail-spec"><span>Páginas</span><strong>${book.pages || '—'}</strong></div><div class="detail-spec"><span>Exemplares</span><strong>${book.total}</strong></div><div class="detail-spec"><span>Disponíveis</span><strong style="color:${available ? 'var(--green)' : 'var(--yellow)'}">${available || '0 · aguarde'}</strong></div></div><div class="book-detail-actions">${action}<button class="ghost-btn" data-action="close-modal">Fechar</button></div></div></div></div></div></div>`;
}

function renderBookFormModal(book) {
  const editing = Boolean(book);
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal large" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Catálogo</p><h2>${editing ? 'Editar livro' : 'Cadastrar novo livro'}</h2><p>Preencha as informações do acervo.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="book-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="book-title">Título *</label><input id="book-title" name="title" value="${esc(book?.title || '')}" required></div><div class="field"><label for="book-author-first">Nome do autor *</label><input id="book-author-first" name="authorFirst" value="${esc(book?.authorFirst || '')}" required></div><div class="field"><label for="book-author-last">Sobrenome do autor *</label><input id="book-author-last" name="authorLast" value="${esc(book?.authorLast || '')}" required></div><div class="field"><label for="book-publisher">Editora *</label><input id="book-publisher" name="publisher" value="${esc(book?.publisher || '')}" required></div><div class="field"><label for="book-subject">Assunto do livro *</label><input id="book-subject" name="subject" list="subject-options" value="${esc(book?.subject || '')}" required><datalist id="subject-options"><option>Literatura inglesa</option><option>Literatura brasileira</option><option>Administração pessoal</option><option>Fantasia</option><option>Biografia</option><option>Ciências</option></datalist></div><div class="field"><label for="book-isbn">ISBN <span class="optional-label">(opcional e não exibido aos usuários)</span></label><input id="book-isbn" name="isbn" value="${esc(book?.isbn || '')}"></div><div class="field"><label for="book-code">Número de registro / tombo *</label><input id="book-code" name="code" value="${esc(book?.registrationNumber || '')}" placeholder="TOM-0009" required></div><div class="field"><label for="book-year">Ano de publicação *</label><input id="book-year" name="year" type="number" min="1000" max="2100" value="${book?.year || ''}" required></div><div class="field"><label for="book-pages">Quantidade de páginas *</label><input id="book-pages" name="pages" type="number" min="1" value="${book?.pages || ''}" required></div><div class="field"><label for="book-total">Quantidade de exemplares *</label><input id="book-total" name="total" type="number" min="1" value="${book?.total || 1}" required></div><div class="field full"><label for="book-cover-file">Capa do livro</label><input id="book-cover-file" name="coverFile" type="file" accept="image/png,image/jpeg,image/webp"><input type="hidden" name="cover" value="${esc(book?.cover || '')}"><p class="inline-help">Selecione uma imagem PNG, JPEG ou WebP do próprio dispositivo. ${editing ? 'Se não selecionar outra, a capa atual será mantida.' : ''}</p></div><div class="field full"><label for="book-description">Descrição / sinopse *</label><textarea id="book-description" name="description" required>${esc(book?.description || '')}</textarea></div></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">${editing ? 'Salvar alterações' : 'Cadastrar livro'}</button></div><input type="hidden" name="id" value="${book?.id || ''}"></form></div></div>`;
}

function renderUserFormModal() {
<<<<<<< HEAD
   return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Usuários</p><h2>Criar usuário</h2><p>Contas criadas pela administração são validadas pela equipe da biblioteca.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="user-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="user-name">Nome completo *</label><input id="user-name" name="name" autocomplete="name" required></div><div class="field"><label for="user-ra">RA / Login (5 dígitos) *</label><input id="user-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div><div class="field"><label for="user-password">RM / senha provisória *</label><input id="user-password" name="password" type="password" minlength="5" maxlength="72" autocomplete="new-password" required></div><div class="field"><label for="user-email">E-mail institucional</label><input id="user-email" name="email" type="email" autocomplete="email"></div><div class="field"><label for="user-role">Tipo de usuário</label><select id="user-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option><option value="EXTERNO">Externo</option><option value="ADM">Bibliotecária / ADM</option></select></div></div><p class="inline-help">Aluno: @aluno.cps.sp.gov.br. Professor ou ADM: @cps.sp.gov.br. Contas externas podem ficar sem e-mail.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

function renderRegisterFormModal() {
   return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Primeiro acesso</p><h2>Criar usuário</h2><p>Cadastre seu RA, RM/senha e e-mail institucional.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="register-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="register-name">Nome completo *</label><input id="register-name" name="name" autocomplete="name" maxlength="180" required></div><div class="field"><label for="register-ra">RA (5 dígitos) *</label><input id="register-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" placeholder="Ex.: 12345" required></div><div class="field"><label for="register-email">E-mail institucional *</label><input id="register-email" name="email" type="email" autocomplete="email" maxlength="180" required></div><div class="field"><label for="register-role">Perfil *</label><select id="register-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option></select></div><div class="field"><label for="register-password">RM / senha *</label><input id="register-password" name="password" type="password" minlength="5" maxlength="72" autocomplete="new-password" placeholder="5 a 72 caracteres" required></div><div class="field"><label for="register-password-confirm">Confirmar RM / senha *</label><input id="register-password-confirm" name="passwordConfirm" type="password" minlength="5" maxlength="72" autocomplete="new-password" required></div></div><p class="inline-help">Aluno: @aluno.cps.sp.gov.br. Professor: @cps.sp.gov.br. O código por e-mail será solicitado somente se você usar “Esqueci meu RM / senha”.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

function renderRecoveryModal() {
  const modal = ui.modal || {};
  if (modal.step === 'verify') {
    return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Recuperar acesso</p><h2>Digite o código</h2><p>Se os dados estiverem corretos, enviamos um código para ${esc(modal.maskedEmail || 'o e-mail informado')}.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="recovery-verify-form"><div class="modal-body"><div class="field"><label for="recovery-code">Código de 6 dígitos *</label><input id="recovery-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required autofocus></div><p class="inline-help">Por segurança, a mensagem é a mesma mesmo quando a conta não existe.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Validar código</button></div></form></div></div>`;
  }
  if (modal.step === 'choice') {
    return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Código confirmado</p><h2>Acesso autorizado</h2><p>Continue para entrar. Seu RM/senha permanecerá exatamente igual.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><div class="modal-body"><button class="primary-btn wide" type="button" data-action="recovery-login">Entrar na biblioteca</button></div></div></div>`;
  }
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Recuperar acesso</p><h2>Esqueci meu RM / senha</h2><p>Informe o RA e o e-mail institucional cadastrado.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="recovery-request-form"><div class="modal-body"><div class="form-grid"><div class="field"><label for="recovery-ra">RA *</label><input id="recovery-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div><div class="field"><label for="recovery-email">E-mail institucional *</label><input id="recovery-email" name="email" type="email" autocomplete="email" maxlength="180" required></div></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Enviar código</button></div></form></div></div>`;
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
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true" aria-labelledby="profile-form-title"><div class="modal-header"><div><p class="eyebrow">Personalize seu espaço</p><h2 id="profile-form-title">Editar perfil de leitor</h2><p>Mostre sua turma e um pouco do seu gosto literário.</p></div><button class="icon-btn" data-action="close-modal" aria-label="Fechar">×</button></div><form id="profile-form"><div class="modal-body"><div class="form-grid"><div class="field"><label for="profile-classroom">Sua turma *</label><select id="profile-classroom" name="classroom" required><option value="">Selecione a turma</option>${CLASSROOMS.map(room => `<option value="${room}" ${user.classroom === room ? 'selected' : ''}>${room}</option>`).join('')}</select></div><div class="field"><label for="profile-favorite">Livro favorito</label><select id="profile-favorite" name="favoriteBookId"><option value="">Ainda não escolhi</option>${books.map(book => `<option value="${esc(book.id)}" ${String(user.favoriteBookId) === String(book.id) ? 'selected' : ''}>${esc(book.title)}</option>`).join('')}</select></div><div class="field full"><label for="profile-bio">Minha vibe literária</label><textarea id="profile-bio" name="bio" maxlength="240" placeholder="Ex.: Curto fantasia, mistério e histórias que viram assunto no intervalo...">${esc(user.bio || '')}</textarea><p class="inline-help">Até 240 caracteres. Não coloque telefone, endereço ou outras informações pessoais.</p></div><fieldset class="theme-field full"><legend>Tema do perfil</legend><div class="theme-options">${themes.map(([value, label]) => `<label class="theme-choice profile-theme-${value}"><input type="radio" name="profileTheme" value="${value}" ${user.profileTheme === value ? 'checked' : ''}><span aria-hidden="true"></span><b>${label}</b></label>`).join('')}</div></fieldset></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Salvar meu perfil</button></div></form></div></div>`;
=======
   return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Usuários</p><h2>Criar usuário</h2><p>Aluno, professor e externo possuem as mesmas permissões de empréstimo.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="user-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="user-name">Nome completo *</label><input id="user-name" name="name" required></div><div class="field"><label for="user-ra">RA / Login (5 dígitos) *</label><input id="user-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div><div class="field"><label for="user-password">RG / Senha *</label><input id="user-password" name="password" type="password" minlength="8" maxlength="128" required></div><div class="field"><label for="user-email">E-mail</label><input id="user-email" name="email" type="email"></div><div class="field"><label for="user-role">Tipo de usuário</label><select id="user-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option><option value="EXTERNO">Externo</option><option value="ADM">Bibliotecária / ADM</option></select></div></div></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

function renderRegisterFormModal() {
   return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Primeiro acesso</p><h2>Criar usuário</h2><p>Escolha seu perfil para acessar a biblioteca.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="register-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="register-name">Nome completo *</label><input id="register-name" name="name" autocomplete="name" required></div><div class="field"><label for="register-ra">RA (5 dígitos) *</label><input id="register-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" placeholder="Ex.: 12345" required></div><div class="field"><label for="register-rg">RG / senha *</label><input id="register-rg" name="rg" type="password" minlength="8" maxlength="128" placeholder="Mínimo de 8 caracteres" required></div><div class="field"><label for="register-rg-confirm">Confirmar RG *</label><input id="register-rg-confirm" name="rgConfirm" type="password" minlength="8" maxlength="128" required></div><div class="field"><label for="register-email">E-mail</label><input id="register-email" name="email" type="email" autocomplete="email"></div><div class="field"><label for="register-role">Tipo de usuário</label><select id="register-role" name="role"><option value="ALUNO">Aluno</option><option value="PROFESSOR">Professor</option><option value="EXTERNO">Externo</option></select></div></div><p class="inline-help">O RA será usado como login. A senha é armazenada protegida no banco e precisa ter entre 8 e 128 caracteres.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Criar usuário</button></div></form></div></div>`;
}

function renderAdminLoanFormModal() {
  return `<div class="modal-backdrop show" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true"><div class="modal-header"><div><p class="eyebrow">Atendimento administrativo</p><h2>Registrar livro por usuário</h2><p>Informe os dados do aluno, professor ou externo que está retirando o livro.</p></div><button class="icon-btn" data-action="close-modal">×</button></div><form id="admin-loan-form"><div class="modal-body"><div class="form-grid"><div class="field full"><label for="loan-book">Livro *</label><select id="loan-book" name="bookId" required><option value="">Selecione um livro</option>${db.books.slice().sort((a, b) => a.title.localeCompare(b.title)).map(book => `<option value="${esc(book.id)}">${esc(book.title)} — ${esc(book.registrationNumber || 'sem tombo')}</option>`).join('')}</select></div><div class="field full"><label for="loan-name">Nome completo *</label><input id="loan-name" name="name" required></div><div class="field"><label for="loan-ra">RA *</label><input id="loan-ra" name="ra" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" required></div><div class="field"><label for="loan-rg">RG *</label><input id="loan-rg" name="rg" type="password" required></div></div><p class="inline-help">Se o RA já existir, o RG será conferido. Se ainda não existir, o usuário será criado como aluno.</p></div><div class="modal-footer"><button type="button" class="ghost-btn" data-action="close-modal">Cancelar</button><button class="primary-btn" type="submit">Registrar retirada</button></div></form></div></div>`;
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
}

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
<<<<<<< HEAD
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
=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  const adminLoanForm = $('#admin-loan-form');
  if (adminLoanForm) adminLoanForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleAdminLoanForm(adminLoanForm);
  });
<<<<<<< HEAD
  const profileForm = $('#profile-form');
  if (profileForm) profileForm.addEventListener('submit', async event => {
    event.preventDefault();
    await handleProfileForm(profileForm);
  });
=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
}

async function handleLogin(form) {
  const error = $('#login-error');
  const data = new FormData(form); const ra = String(data.get('ra')).trim(); const password = String(data.get('password'));
  if (IS_HTTP_BACKEND) {
    try {
      if (!csrfToken) {
        const tokenResponse = await fetch(`${API_STATE_URL}?action=session`, { credentials: 'include', cache: 'no-store' });
        const tokenResult = await tokenResponse.json().catch(() => ({}));
        csrfToken = typeof tokenResult.csrfToken === 'string' ? tokenResult.csrfToken : '';
      }
      const response = await fetch(`${API_STATE_URL}?action=login`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ ra, password }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { error.textContent = result.error || 'Não foi possível entrar no banco MySQL.'; return; }
      if (typeof result.csrfToken === 'string') csrfToken = result.csrfToken;
      const stateResponse = await fetch(`${API_STATE_URL}?action=state`, { credentials: 'include', cache: 'no-store' });
      const stateResult = await stateResponse.json().catch(() => ({}));
      if (!stateResponse.ok || !stateResult.db) {
        error.textContent = stateResult.error || 'Login realizado, mas o banco não enviou os dados. Tente novamente.';
        return;
      }
      db = normalizeDatabase(stateResult.db);
      remoteAvailable = true;
      let serverUser = db.users.find(item => item.ra === ra && item.active);
      if (!serverUser) { serverUser = { id: `mysql-user-${result.user?.id || Date.now()}`, name: result.user?.name || ra, ra, role: result.user?.role || 'ALUNO', email: result.user?.email || '', active: true, passwordHash: '' }; db.users.push(serverUser); }
<<<<<<< HEAD
      mergeServerUser(serverUser, result.user);
=======
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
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

function openBookDetail(bookId) { ui.modal = { type: 'detail', bookId }; render(); }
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
    if (coverFile.size > 5 * 1024 * 1024) { toast('A capa deve ter no máximo 5 MB.', 'error'); return; }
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
<<<<<<< HEAD
  const data = new FormData(form); const ra = String(data.get('ra')).replace(/\D/g, ''); const password = String(data.get('password'));
  if (!/^\d{5}$/.test(ra)) { toast('O RA deve ter exatamente 5 dígitos.', 'error'); return; }
  if (password.length < 5 || password.length > 72) { toast('Use um RM/senha com 5 a 72 caracteres.', 'error'); return; }
  if (db.users.some(user => user.ra === ra)) { toast('Já existe um usuário com este RA.', 'error'); return; }
  const name = String(data.get('name')).trim();
  const role = ['ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM'].includes(String(data.get('role'))) ? String(data.get('role')) : 'ALUNO';
  const email = String(data.get('email')).trim().toLowerCase();
  if (name.length < 3) { toast('Informe o nome completo do usuário.', 'error'); return; }
  if (role !== 'EXTERNO' && !institutionalEmailIsValid(email, role === 'ALUNO' ? 'ALUNO' : 'PROFESSOR')) {
    toast(role === 'ALUNO' ? 'Use um e-mail @aluno.cps.sp.gov.br.' : 'Use um e-mail @cps.sp.gov.br.', 'error'); return;
  }
=======
  const data = new FormData(form); const ra = String(data.get('ra')).replace(/\D/g, ''); const password = String(data.get('password')).trim();
  if (!/^\d{5}$/.test(ra)) { toast('O RA deve ter exatamente 5 dígitos.', 'error'); return; }
  if (password.length < 8 || password.length > 128) { toast('Use uma senha com 8 a 128 caracteres.', 'error'); return; }
  if (db.users.some(user => user.ra === ra)) { toast('Já existe um usuário com este RA.', 'error'); return; }
  const name = String(data.get('name')).trim();
  const role = ['ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM'].includes(String(data.get('role'))) ? String(data.get('role')) : 'ALUNO';
  const email = String(data.get('email')).trim();
  if (name.length < 3) { toast('Informe o nome completo do usuário.', 'error'); return; }
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  if (IS_HTTP_BACKEND) {
    try {
      const response = await fetch(`${API_STATE_URL}?action=admin_user_create`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ name, ra, password, role, email }) });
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
<<<<<<< HEAD
  const password = String(data.get('password'));
  const passwordConfirm = String(data.get('passwordConfirm'));
  const role = String(data.get('role')) === 'PROFESSOR' ? 'PROFESSOR' : 'ALUNO';
  const email = String(data.get('email')).trim().toLowerCase();
  if (name.length < 3) { toast('Informe o nome completo do usuário.', 'error'); return; }
  if (!/^\d{5}$/.test(ra)) { toast('O RA deve ter exatamente 5 dígitos.', 'error'); return; }
  if (password.length < 5 || password.length > 72) { toast('Use um RM/senha com 5 a 72 caracteres.', 'error'); return; }
  if (password !== passwordConfirm) { toast('A confirmação da senha não confere.', 'error'); return; }
  if (!institutionalEmailIsValid(email, role)) {
    toast(role === 'PROFESSOR' ? 'Professores devem usar @cps.sp.gov.br.' : 'Alunos devem usar @aluno.cps.sp.gov.br.', 'error'); return;
  }
  if (db.users.some(user => user.ra === ra)) { toast('Já existe um usuário com este RA.', 'error'); return; }
  if (!IS_HTTP_BACKEND) { toast('A verificação por e-mail exige que o site seja aberto pelo Apache.', 'error'); return; }

  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const response = await fetch(`${API_STATE_URL}?action=register`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ name, ra, password, role, email }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast(result.error || 'Não foi possível criar o usuário.', 'error'); return; }
    closeModal();
    toast('Usuário criado. Entre com seu RA e RM/senha.');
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
    const response = await fetch(`${API_STATE_URL}?action=password_recovery_request`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ ra, email }) });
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
    const response = await fetch(`${API_STATE_URL}?action=password_recovery_verify`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ recoveryId, code }) });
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
  db = normalizeDatabase(stateResult.db);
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
    const response = await fetch(`${API_STATE_URL}?action=password_recovery_login`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ recoveryId, recoveryToken }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { toast(result.error || 'A autorização expirou.', 'error'); return; }
    await finishRecoveryAuthentication(result);
    toast('Acesso confirmado. Seu RM/senha foi mantido.');
  } catch { toast('Não foi possível concluir o login. Tente novamente.', 'error'); }
}

async function handleProfileForm(form) {
  const user = currentUser();
  if (!user || user.role !== 'ALUNO') return;
  const data = new FormData(form);
  const classroom = String(data.get('classroom') || '');
  const bio = String(data.get('bio') || '').trim();
  const favoriteBookId = String(data.get('favoriteBookId') || '');
  const profileTheme = String(data.get('profileTheme') || 'blue');
  if (!CLASSROOMS.includes(classroom)) { toast('Selecione uma das turmas disponíveis.', 'error'); return; }
  if (bio.length > 240) { toast('A descrição deve ter no máximo 240 caracteres.', 'error'); return; }
  if (favoriteBookId && !getBook(favoriteBookId)) { toast('O livro favorito selecionado não está mais disponível.', 'error'); return; }
  if (!PROFILE_THEMES.includes(profileTheme)) { toast('Escolha um tema de perfil válido.', 'error'); return; }
  const profile = { classroom, bio, favoriteBookId: favoriteBookId || null, profileTheme };
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    if (IS_HTTP_BACKEND) {
      const response = await fetch(`${API_STATE_URL}?action=profile_update`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify(profile) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast(result.error || 'Não foi possível salvar o perfil.', 'error'); return; }
      mergeServerUser(user, result.user);
    } else {
      mergeServerUser(user, profile);
      await saveDatabase();
    }
    lastLocalSnapshot = JSON.stringify(db);
    localStorage.setItem(STORAGE_KEY, lastLocalSnapshot);
    ui.modal = null;
    ui.view = 'profile';
    render();
    toast('Perfil atualizado. Ficou a sua cara!');
  } catch {
    toast('O servidor não respondeu. Tente novamente.', 'error');
  } finally {
    if (submit && submit.isConnected) submit.disabled = false;
  }
=======
  const rg = String(data.get('rg')).trim();
  const rgConfirm = String(data.get('rgConfirm')).trim();
  if (name.length < 3) { toast('Informe o nome completo do usuário.', 'error'); return; }
  if (!/^\d{5}$/.test(ra)) { toast('O RA deve ter exatamente 5 dígitos.', 'error'); return; }
  if (rg.length < 8 || rg.length > 128) { toast('Use uma senha com 8 a 128 caracteres.', 'error'); return; }
  if (rg !== rgConfirm) { toast('A confirmação do RG não confere.', 'error'); return; }
  if (db.users.some(user => user.ra === ra)) { toast('Já existe um usuário com este RA.', 'error'); return; }
  const beforeChange = JSON.stringify(db);
  const role = ['ALUNO', 'PROFESSOR', 'EXTERNO'].includes(String(data.get('role'))) ? String(data.get('role')) : 'ALUNO';
  db.users.push({ id: `user-${Date.now()}`, name, ra, role, email: String(data.get('email')).trim(), active: true, passwordHash: await hashPassword(rg) });
  if (IS_HTTP_BACKEND) {
    try {
      const response = await fetch(`${API_STATE_URL}?action=register`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ name, ra, password: rg, role, email: String(data.get('email')).trim() }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { restoreDatabase(beforeChange); toast(result.error || 'Não foi possível cadastrar o usuário no MySQL.', 'error'); return; }
      closeModal(); toast('Usuário criado no banco MySQL. Agora você já pode entrar com seu RA e RG.'); return;
    } catch { restoreDatabase(beforeChange); toast('O servidor MySQL não respondeu. Verifique o XAMPP.', 'error'); return; }
  }
  if (!(await saveDatabase())) {
    restoreDatabase(beforeChange);
    toast('O usuário não foi sincronizado. Verifique a conexão e tente novamente.', 'error');
    return;
  }
  closeModal();
  toast('Usuário criado com sucesso. Agora você já pode entrar com seu RA e RG.');
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
}

async function handleAdminLoanForm(form) {
  const data = new FormData(form);
  const bookId = String(data.get('bookId') || '');
<<<<<<< HEAD
  const ra = String(data.get('ra') || '').replace(/\D/g, '');
  const book = getBook(bookId);
  if (!book || !/^\d{5}$/.test(ra)) { toast('Informe o livro e um RA com 5 dígitos.', 'error'); return; }
  const user = db.users.find(item => item.ra === ra);
  if (!user) { toast('Usuário não encontrado. Conclua o cadastro antes da retirada.', 'error'); return; }
  if (!user.active) { toast('Este usuário está bloqueado.', 'error'); return; }
=======
  const name = String(data.get('name') || '').trim();
  const ra = String(data.get('ra') || '').replace(/\D/g, '');
  const rg = String(data.get('rg') || '').trim();
  const book = getBook(bookId);
  if (!book || name.length < 3 || !/^\d{5}$/.test(ra) || !rg) { toast('Informe livro, nome, RA com 5 dígitos e RG.', 'error'); return; }
  let user = db.users.find(item => item.ra === ra);
  if (user) {
    if (!user.active) { toast('Este usuário está bloqueado.', 'error'); return; }
    if (IS_HTTP_BACKEND) {
      try {
        const response = await fetch(`${API_STATE_URL}?action=admin_user_verify`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ ra, password: rg }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) { toast(result.error || 'O RG informado não confere com o usuário.', 'error'); return; }
      } catch { toast('O servidor MySQL não respondeu. Verifique o XAMPP.', 'error'); return; }
    } else if ((await hashPassword(rg)) !== user.passwordHash) {
      toast('O RG informado não confere com o usuário.', 'error'); return;
    }
  } else {
    if (IS_HTTP_BACKEND) {
      try {
        const response = await fetch(`${API_STATE_URL}?action=admin_user_create`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ name, ra, password: rg, role: 'ALUNO', email: '' }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) { toast(result.error || 'Não foi possível criar o usuário.', 'error'); return; }
        user = { id: result.stateUserId || `mysql-user-${Date.now()}`, name, ra, role: 'ALUNO', email: '', active: true, passwordHash: '' };
      } catch { toast('O servidor MySQL não respondeu. Verifique o XAMPP.', 'error'); return; }
    } else {
      user = { id: `user-${Date.now()}`, name, ra, role: 'ALUNO', email: '', active: true, passwordHash: await hashPassword(rg) };
    }
    db.users.push(user);
  }
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  const available = availableCopies(book);
  const now = todayISO();
  db.reservations.push({ id: `res-${Date.now()}`, userId: user.id, bookId, status: available > 0 ? 'RETIRADO' : 'AGUARDANDO', reservedAt: now, pickupDate: available > 0 ? now : undefined, dueDate: available > 0 ? addDaysISO(14) : undefined });
  await saveDatabase();
  closeModal();
  toast(available > 0 ? 'Retirada registrada para o usuário.' : 'Não há exemplar disponível; o usuário entrou na fila.');
}

async function toggleUser(userId) {
  const user = getUser(userId); if (!user || user.id === currentUser().id) return;
  const nextActive = !user.active;
  if (IS_HTTP_BACKEND) {
    try {
      const response = await fetch(`${API_STATE_URL}?action=admin_user_toggle`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ ra: user.ra, active: nextActive }) });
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
      const response = await fetch(`${API_STATE_URL}?action=admin_user_delete`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}) }, body: JSON.stringify({ ra: user.ra }) });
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
    if (IS_HTTP_BACKEND) fetch(`${API_STATE_URL}?action=logout`, { method: 'POST', credentials: 'include', headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {} }).catch(() => {});
    sessionStorage.removeItem(SESSION_KEY); ui.modal = null; render(); return;
  }
  if (type === 'toggle-sidebar') { ui.sidebarOpen = !ui.sidebarOpen; render(); return; }
  if (type === 'toggle-notifications') { ui.notificationsOpen = !ui.notificationsOpen; if (ui.notificationsOpen) markNotificationsRead(); render(); return; }
  if (type === 'close-modal' || event.target.matches('[data-modal-backdrop]')) { closeModal(); return; }
  if (type === 'open-book-detail') { openBookDetail(action.dataset.bookId); return; }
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
<<<<<<< HEAD
  if (type === 'open-recovery-form') { ui.modal = { type: 'recovery-form', step: 'request' }; render(); return; }
  if (type === 'recovery-login') { handleRecoveryLogin(); return; }
  if (type === 'open-admin-loan-form') { ui.modal = { type: 'admin-loan-form' }; render(); return; }
  if (type === 'open-profile-form') { ui.modal = { type: 'profile-form' }; render(); return; }
=======
  if (type === 'open-admin-loan-form') { ui.modal = { type: 'admin-loan-form' }; render(); return; }
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
  if (type === 'toggle-user') { toggleUser(action.dataset.userId); }
  if (type === 'delete-user') { deleteUser(action.dataset.userId); }
});

(async function boot() {
  // Mostra a tela imediatamente usando o cache local. Assim uma falha ou
  // demora do MySQL não deixa o #app vazio enquanto o servidor responde.
  try { db = normalizeDatabase(JSON.parse(localStorage.getItem(STORAGE_KEY)) || seedDB()); } catch { db = seedDB(); }
  render();
  await loadDatabase();
  render();
})();
