import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const relative of ['app.js', path.join('..', 'techub-biblioteca-vercel', 'app.js')]) {
  const source = await readFile(path.join(root, relative), 'utf8');
  assert.ok(source.includes('function rmFormatError'), `${relative}: validação de RM no frontend`);
  assert.ok(source.includes('data-rm-field') && source.includes('maxlength="9"'), `${relative}: campos de RM com limite de 9 caracteres`);
  assert.ok(source.includes('admin-student-profile-form') && source.includes('admin_student_profile_update'), `${relative}: edição administrativa de perfil`);
  assert.ok(!source.includes('RM / senha') && !source.includes('RM/senha'), `${relative}: ocorrência antiga de RM / senha`);
}
for (const relative of [path.join('php', 'auth_helpers.php'), path.join('..', 'techub-biblioteca-vercel', 'php', 'auth_helpers.php')]) {
  const source = await readFile(path.join(root, relative), 'utf8');
  assert.ok(source.includes('function rmFormatError') && source.includes('function validRm'), `${relative}: validação de RM no backend`);
}
console.log('RESULTADO: validação de RM, edição administrativa e labels atualizados nas duas cópias.');
