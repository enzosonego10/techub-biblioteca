# Cópia para Vercel

Esta pasta é a cópia independente de `techub-biblioteca`, incluindo a edição de `app.js` que já existia antes da cópia. O projeto original continua PHP/MySQL no XAMPP. O projeto antigo da Vercel não deve ser sobrescrito: crie um projeto novo chamado `techub-biblioteca-vercel` (ou outro nome disponível).

## Adaptações

- PHP na Vercel com `vercel-php@0.9.0` e Node.js 22.
- PostgreSQL/Neon usando `DATABASE_URL` direta, TLS obrigatório e schema `techub` exclusivo.
- Sessões, limites de tentativas e solicitações de professor persistidos no banco; sessões válidas duram até sete dias e sobrevivem a deploys.
- Rotas públicas limitadas à página, JavaScript, CSS, favicon e endpoints previstos. Dumps, configurações, migrações e testes são excluídos do upload.
- Catálogo público lê o mesmo estado atualizado pelo painel administrativo.
- Limite de capa de 2 MB e de requisição de 4 MB para respeitar os limites da plataforma. O estado completo ainda é enviado em cada gravação; para catálogos maiores, será necessário substituir esse modelo por operações individuais e armazenamento de imagens externo.
- RA da Haide atualizado para `53573`. A senha solicitada foi armazenada como hash; não está no código do site.

## Publicação

1. Autentique Vercel e Neon. Crie um projeto novo na Vercel, sem reutilizar o identificador do projeto antigo.
2. Configure a conexão direta do Neon em `DATABASE_URL`. A conexão com `-pooler` é recusada porque os locks de sessão precisam permanecer na mesma conexão PostgreSQL.
3. Execute `php scripts/migrate-neon.php` com `DATABASE_URL` e `TECHUB_HAIDE_PASSWORD` no ambiente. A migração lê o MySQL original, confere a quantidade de registros e a conta da Haide, e recusa sobrescrever um schema `techub` existente. Códigos temporários e sessões locais não são migrados. Para um schema Neon já existente, execute também `php php/migrar_professor_solicitacoes.php` (ou aplique a tabela de `banco/postgres.sql`) antes de publicar.
4. Na Vercel, configure `DATABASE_URL` como variável secreta e `TECHUB_APP_ENV=production`. Para e-mail, configure as variáveis SMTP de `.env.example`.
5. Publique com `vercel --prod` a partir desta pasta. Verifique a URL pública com `tests/smoke.mjs`, configurando `TECHUB_TEST_URL` e a senha no ambiente.

## Testes locais

`tests/setup-local.php` cria exclusivamente `techub_biblioteca_vercel_test`, com cópia dos dados originais. Não apaga nem substitui um banco existente. Execute o servidor com `TECHUB_APP_ENV=testing`, `TECHUB_DB_DRIVER=mysql`, `TECHUB_DB_NAME=techub_biblioteca_vercel_test` e `php -S 127.0.0.1:8087 tests/router.php`.

`node tests/integration.mjs` executa 54 verificações e recusa um destino diferente de `http://127.0.0.1:8087`. Os dados fictícios ficam apenas no banco de testes. A senha da Haide é recebida pela variável `TECHUB_HAIDE_PASSWORD`.

Confirmados localmente: login, CSRF, cookies, origem externa, tentativa de injeção SQL, não exposição de hashes, cadastro institucional, duplicidade, privilégios, perfil, isolamento de usuários, cadastro de livro, catálogo público, reserva, retirada, devolução, bloqueio, reativação, logout, arquivos privados e recursos estáticos. Testes existentes de segurança e verificação sintática PHP/JavaScript também passaram.

Pendente de autenticação/publicação: migração e testes reais no PostgreSQL/Neon, build e runtime da Vercel, HTTPS/cookies de produção, inspeção visual no navegador e envio real de recuperação por SMTP. Os testes locais não substituem essas verificações.

Backup anterior à alteração da Haide: `C:\Users\Enzo Sonego\.codex\backups\techub-biblioteca-20260904\antes-haide.sql`.
