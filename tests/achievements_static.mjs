import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const names = [
  'Primeiros Passos', 'Leitor Iniciante', 'Pegando o Ritmo', 'Leitor Dedicado',
  'Devorador de Livros', 'Mestre da Leitura', 'Biblioteca Particular', 'Colecionador',
  'Favorito dos Favoritos', 'Explorador Literário', 'Sem Fronteiras', 'Aventureiro Literário',
  'Leitor Frequente', 'Semana Literária', 'Leitura é Hábito', 'Maratona Literária',
  'Velocista Literário', 'Dando Outra Chance', 'Explorador da Biblioteca', 'Lenda da Biblioteca'
];
for (const relative of ['app.js', path.join('..', 'techub-biblioteca-vercel', 'app.js')]) {
  const source = await readFile(path.join(root, relative), 'utf8');
  assert.equal((source.match(/badge\('/g) || []).length, 23, `${relative}: 3 legadas únicas + 20 novas`);
  for (const name of names) assert.ok(source.includes(`'${name}'`), `${relative}: conquista ${name}`);
  assert.ok(source.includes('name="favoriteBookIds"') && source.includes('favorite-multi-grid'), `${relative}: seleção múltipla de favoritos`);
  for (const duplicate of ['Ritmo de leitura', 'Devorador', 'Explorador']) {
    assert.ok(!source.includes(`'${duplicate}'`), `${relative}: conquista duplicada ${duplicate}`);
  }
}
console.log('RESULTADO: 20 novas conquistas presentes nas duas cópias; as 3 conquistas legadas não duplicadas foram preservadas.');
