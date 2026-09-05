import assert from 'node:assert/strict';
const base = (process.env.TECHUB_TEST_URL || 'http://localhost/techub-biblioteca').replace(/\/$/, '');
let cookie='', csrf='';
async function api(action, data) {
  const res = await fetch(`${base}/php/api_mysql.php?action=${action}`, {method:data === undefined?'GET':'POST',headers:{Cookie:cookie,...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf})},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(30000)});
  if(res.headers.get('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
  const json=await res.json(); if(json.csrfToken) csrf=json.csrfToken;
  return {status:res.status,json};
}
assert.equal((await api('session')).status,200);
const login=await api('login',{ra:'53573',password:process.env.TECHUB_HAIDE_PASSWORD});
assert.equal(login.status,200); assert.equal(login.json.user.ra,'53573'); assert.equal(login.json.user.role,'ADM');
assert.equal((await api('session')).json.user.ra,'53573');
const state=await api('state'); assert.equal(state.status,200); assert.ok(state.json.db.users.some(u=>u.ra==='53573'));
assert.equal((await api('books')).status,200);
assert.equal((await api('logout',{})).status,200);
assert.equal((await api('state')).status,401);
console.log('PASS login Haide, sessão, estado, catálogo e logout: '+base);
