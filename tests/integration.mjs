import assert from 'node:assert/strict';
const base = process.env.TECHUB_TEST_URL || 'http://127.0.0.1:8087';
if (base !== 'http://127.0.0.1:8087') throw new Error('Testes com mutação permitidos somente no banco local isolado.');
let passed = 0;
const check = (condition, description) => { assert.ok(condition, description); passed++; console.log(`PASS ${description}`); };
function client() {
  let cookie = '', csrf = '';
  return { async call(action, data, options = {}) {
    const headers = { ...(cookie ? {Cookie: cookie} : {}), ...(data !== undefined ? {'Content-Type':'application/json','X-CSRF-Token':csrf} : {}), ...options.headers };
    const res = await fetch(`${base}/php/api_mysql.php?action=${action}`, {method:data === undefined ? 'GET' : 'POST', headers, body:data === undefined ? undefined : JSON.stringify(data), signal:AbortSignal.timeout(30000)});
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { throw new Error(`Resposta não JSON: ${action}: ${res.status}: ${text.slice(0,150)}`); }
    if (json.csrfToken) csrf = json.csrfToken;
    return {status:res.status, json, headers:res.headers};
  }};
}
const anon = client();
let r = await anon.call('session');
check(r.status === 200 && r.json.user === null && r.json.csrfToken.length === 64, 'sessão anônima e CSRF');
check(r.headers.get('set-cookie')?.includes('HttpOnly') && r.headers.get('set-cookie')?.includes('SameSite=Lax'), 'proteções do cookie');
check((await anon.call('state')).status === 401, 'estado privado exige login');
check((await anon.call('books')).status === 200, 'catálogo público');
check((await anon.call('login', {ra:'53573',password:'invalid'}, {headers:{'X-CSRF-Token':''}})).status === 403, 'bloqueio sem CSRF');
check((await anon.call('login', {ra:'53573',password:'invalid'}, {headers:{Origin:'https://evil.example'}})).status === 403, 'bloqueio de origem externa');
check((await anon.call('login', {ra:"53573' OR 1=1 --",password:'invalid'})).status === 401, 'injeção SQL não autentica');
const admin = client(); await admin.call('session');
r = await admin.call('login', {ra:'53573',password:process.env.TECHUB_HAIDE_PASSWORD});
check(r.status === 200 && r.json.user.role === 'ADM', 'novo acesso da Haide');
check(!JSON.stringify(r.json).includes('senha_hash') && !JSON.stringify(r.json).includes('passwordHash'), 'login não expõe hashes');
check((await admin.call('session')).json.user.ra === '53573', 'sessão persiste entre requisições');
r = await admin.call('state');
check(r.status === 200 && r.json.db.users.some(u=>u.ra==='53573'), 'RA sincronizado no estado');
check(!JSON.stringify(r.json).includes('passwordHash'), 'estado não expõe hashes');
const state = structuredClone(r.json.db);
const newRa = String(70000 + Math.floor(Math.random()*9000));
const password = 'TesteSeguro!2026';
const email = `teste.${newRa}@aluno.cps.sp.gov.br`;
check((await anon.call('register',{name:'Teste Integração',ra:newRa,password,email:'fake@example.com',role:'ALUNO'})).status === 422, 'cadastro rejeita domínio externo');
check((await anon.call('register',{name:'Teste Integração',ra:newRa,password,email,role:'ADM'})).status === 422, 'cadastro público não cria administrador');
check((await anon.call('register',{name:'Teste Integração',ra:newRa,password,email,role:'ALUNO'})).status === 200, 'cadastro de aluno');
check((await anon.call('register',{name:'Teste Duplicado',ra:newRa,password,email,role:'ALUNO'})).status === 409, 'RA/e-mail duplicado bloqueado');
const student = client(); await student.call('session');
check((await student.call('login',{ra:newRa,password})).status === 200, 'login de aluno');
check((await student.call('admin_user_create',{name:'Inválido'})).status === 403, 'aluno não acessa administração');
check((await student.call('profile_update',{classroom:'3MTEC',bio:'Perfil de teste',profileTheme:'green'})).status === 200, 'edição do perfil');
check((await student.call('profile_update',{classroom:'INVALID',profileTheme:'green'})).status === 422, 'perfil valida turma');
r = await student.call('state');
check(r.json.db.users.length === 1 && r.json.db.users[0].ra === newRa, 'isolamento dos dados de outros usuários');
check(r.json.db.users[0].classroom === '3MTEC', 'perfil persiste');
// Livro novo permite testar reserva, retirada, devolução e catálogo sem editar os livros existentes.
let adminState = (await admin.call('state')).json.db;
const bookId = `test-book-${newRa}`;
adminState.books.push({id:bookId,title:'Livro de Teste Integração',authorFirst:'Teste',authorLast:'Automatizado',publisher:'Teste',subject:'Teste',genre:'Teste',total:1,registrationNumber:`T${newRa}`,year:2026,pages:100,description:'Teste temporário'});
check((await admin.call('save_state',{db:adminState})).status === 200, 'administrador cadastra livro');
check((await anon.call('books')).json.books.some(b=>b.id===bookId), 'livro novo aparece no catálogo público');
let studentState = (await student.call('state')).json.db;
const ownerId = studentState.users[0].id;
studentState.reservations.push({id:`test-res-${newRa}`,userId:ownerId,bookId,status:'RESERVADO',reservedAt:new Date().toISOString()});
check((await student.call('save_state',{db:studentState})).status === 200, 'aluno reserva exemplar');
studentState = (await student.call('state')).json.db;
studentState.reservations[0].status = 'RETIRADO';
check((await student.call('save_state',{db:studentState})).status === 403, 'aluno não registra retirada');
adminState = (await admin.call('state')).json.db;
const reservation = adminState.reservations.find(v=>v.id===`test-res-${newRa}`);
reservation.status='RETIRADO'; reservation.pickupDate=new Date().toISOString(); reservation.dueDate=new Date(Date.now()+14*86400000).toISOString();
check((await admin.call('save_state',{db:adminState})).status === 200, 'administrador registra retirada');
reservation.status='DEVOLVIDO'; reservation.returnDate=new Date().toISOString();
check((await admin.call('save_state',{db:adminState})).status === 200, 'administrador registra devolução');
check((await student.call('state')).json.db.reservations.some(v=>v.status==='DEVOLVIDO'), 'histórico de devolução persiste');
check((await admin.call('admin_user_toggle',{ra:newRa,active:false})).status === 200, 'bloqueio de usuário');
check((await student.call('state')).status === 401, 'usuário bloqueado perde acesso');
check((await admin.call('admin_user_toggle',{ra:newRa,active:true})).status === 200, 'reativação de usuário');
check((await admin.call('admin_user_toggle',{ra:'53573',active:false})).status === 403, 'proteção da conta administrativa atual');
check((await admin.call('logout',{})).status === 200, 'logout');
check((await admin.call('state')).status === 401, 'sessão invalidada após logout');
for (const path of ['/banco/biblioteca.sql','/php/conexao.php','/.env','/.git/config','/tests/setup-local.php']) {
  const response = await fetch(base+path); await response.arrayBuffer();
  check(response.status === 404, `arquivo privado bloqueado: ${path}`);
}
for (const path of ['/','/app.js','/style.css','/assets/favicon.png']) {
  const response = await fetch(base+path); await response.arrayBuffer();
  check(response.status === 200, `recurso estático: ${path}`);
}
console.log(`RESULTADO: ${passed} verificações passaram. Fixtures preservadas apenas no banco local de testes.`);
