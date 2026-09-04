# TecHUB Biblioteca Escolar

Sistema web funcional baseado no arquivo `TecHUB - Desenvolvimento.txt`.

## Como testar agora

Inicie o Apache no XAMPP e acesse `http://localhost/techub-biblioteca/`. O site usa PHP/PostgreSQL com Neon como backend principal; o modo `index.html` aberto diretamente serve apenas como fallback local para demonstração.

O cadastro público aceita aluno e professor. O aluno precisa usar exatamente o domínio `@aluno.cps.sp.gov.br`; o professor, exatamente `@cps.sp.gov.br`. O login continua direto com RA e RM/senha, sem código. O código de 6 dígitos é enviado somente quando o usuário escolhe “Esqueci meu RM / senha”; ele expira em 10 minutos, tem no máximo 5 tentativas e não é armazenado em texto puro.

Contas antigas de demonstração e suas senhas são conhecidas publicamente. Use-as somente no ambiente local e substitua ou remova todas antes da publicação.

O botão de sair encerra a sessão atual. Para restaurar os dados iniciais, remova os dados do site para esta página no navegador ou execute no console:

```js
localStorage.removeItem('techub-biblioteca-db-v1');
sessionStorage.removeItem('techub-biblioteca-user');
location.reload();
```

## Funcionalidades implementadas

- Página inicial com apresentação, busca e livros em destaque.
- Catálogo com busca por título, autor, assunto, editora, tombo e disponibilidade.
- Filtros por assunto e disponibilidade.
- Tela de detalhes com capa, sinopse, ano, páginas, número de tombo e exemplares; o ISBN não é exibido aos usuários.
- Login por perfil, com sessão PHP protegida e autorização server-side.
- Recuperação por código institucional com login autorizado e preservação integral do RM/senha atual.
- Área do aluno com reservas, fila de espera, notificações e histórico.
- Perfil de leitor para alunos com turma, bio, tema visual e livro favorito.
- Gamificação calculada pelo histórico real: XP, níveis, progresso, retrospectiva e conquistas.
- Reserva de exemplar disponível e entrada automática na fila quando o livro está esgotado.
- Controle de exemplares baseado em reservas e empréstimos ativos.
- Painel ADM com métricas, livros, reservas, filas e usuários.
- Cadastro, edição, exclusão protegida e pesquisa de livros.
- Registro de retirada, devolução e prazo de 14 dias.
- Promoção automática do primeiro usuário da fila após uma devolução, com notificação.
- Cadastro administrativo, bloqueio/reativação de usuários e validação institucional.
- Exclusão direta de usuários pelo painel ADM, protegida contra contas com reservas, filas ou empréstimos ativos.
- Pesquisa administrativa sem perda de foco durante a digitação.
- Layout responsivo para celular.
- Senhas novas armazenadas exclusivamente com `password_hash()` no servidor.

## Estrutura

```text
techub-biblioteca/
├── index.html
├── assets/
│   └── favicon.png
├── style.css
├── app.js
├── README.md
├── php/
│   ├── api_mysql.php
│   ├── capa.php
│   ├── conexao.php
│   ├── database.php
│   ├── config.example.php
│   ├── importar_banco_atual.php
│   ├── migrar_mysql_para_neon.php
│   ├── legado/
│   └── README.md
└── banco/
    ├── biblioteca.sql
    ├── Banco de dados Atual do Site.txt
    └── legado/
```

## Backend PHP/PostgreSQL (Neon)

O site usa `php/api_mysql.php` (nome mantido para compatibilidade com o frontend existente) quando é aberto pelo Apache. Ele possui conexão PDO_PGSQL com TLS, sessão de login, compatibilidade com os hashes antigos e estado persistido no Neon. O arquivo `banco/biblioteca.sql` contém o esquema PostgreSQL normalizado para usuários, livros, exemplares, reservas, histórico, notificações e dias de atendimento.

### Migrar o MySQL local para o Neon da Vercel

1. No projeto da Vercel, instale **Storage > Neon** e crie um banco na região mais próxima da aplicação.
2. No XAMPP, habilite `extension=pdo_pgsql` e `extension=pgsql` em `C:\xampp\php\php.ini`; reinicie o Apache.
3. Use de preferência a URL direta (sem `-pooler`) durante a cópia. No PowerShell, informe-a sem gravá-la no histórico e faça primeiro a simulação:

```powershell
$env:DATABASE_URL = Read-Host 'Cole a DATABASE_URL do Neon'
C:\xampp\php\php.exe php\migrar_mysql_para_neon.php
C:\xampp\php\php.exe php\migrar_mysql_para_neon.php --apply
Remove-Item Env:DATABASE_URL
```

O script lê o MySQL atual de `php/config.php`, cria o schema PostgreSQL, copia todas as tabelas em uma transação, preserva IDs e vínculos e compara as contagens antes de confirmar. Ele exige um banco/branch Neon vazio e não altera o MySQL de origem. Depois da validação, troque `php/config.php` para o formato de `php/config.example.php` ou disponibilize `DATABASE_URL` ao processo do Apache. Para a aplicação, a URL com pooler é recomendada quando houver muitas conexões curtas.

Para uma instalação nova sem dados MySQL, execute `psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f banco/biblioteca.sql`. O arquivo `banco/Banco de dados Atual do Site.txt` contém dados legados e não deve ser enviado para o servidor público.

Para remover contas legadas de aluno/professor que não usam o domínio institucional correto, gere primeiro um backup, confira a simulação com `C:\xampp\php\php.exe php\limpar_emails_nao_institucionais.php` e somente então execute novamente com `--apply`. A limpeza remove também os vínculos dessas contas e libera seus RAs para um novo cadastro.

O SMTP fica em `php/config.php` ou nas variáveis `TECHUB_MAIL_*` e `TECHUB_SMTP_*`. Em produção, use `TECHUB_APP_ENV=production`, `TECHUB_MAIL_TRANSPORT=smtp`, TLS, remetente do domínio autorizado e credenciais exclusivas do aplicativo. Sem SMTP configurado, a recuperação por e-mail não consegue ser concluída; a falha fica registrada no log sem revelar se uma conta existe.

## Segurança aplicada

- Sessão PHP com cookie `HttpOnly`, `SameSite=Lax`, modo estrito e regeneração do ID após o login.
- Expiração por inatividade, duração absoluta da sessão e escopo do cookie limitado à aplicação.
- Token CSRF e validação de origem nas operações que alteram dados.
- Senhas novas com `password_hash()`; hashes SHA-256 antigos são atualizados para o formato seguro no primeiro login.
- Recuperação por código de uso único, expirável, armazenado como hash e protegido contra força bruta e repetição.
- Validação server-side de usuários, livros, reservas, notificações, capas e tamanho do corpo da requisição.
- Limitação temporária de login por IP e conta, além de limites no envio e confirmação de códigos.
- Usuários comuns só podem cancelar as próprias reservas e marcar as próprias notificações como lidas; ações administrativas exigem perfil `ADM`.
- Alunos podem alterar somente os campos públicos do próprio perfil; turma, tema, bio e livro favorito são validados novamente pelo servidor.
- Cabeçalhos CSP, COOP, CORP, Permissions-Policy, proteção contra MIME sniffing e HSTS quando HTTPS está ativo.
- Erros internos não retornam detalhes do banco para o navegador.
- O diretório do banco, o código legado e scripts de importação ficam bloqueados para acesso web.

## Publicação segura

Antes de colocar na web:

1. Use HTTPS obrigatório e redirecione HTTP para HTTPS no painel do provedor.
2. No Apache/VHost, defina `TraceEnable Off`; essa diretiva não pode ser garantida pelo `.htaccess` do projeto.
3. Guarde `DATABASE_URL` somente em variáveis protegidas da hospedagem (ou no `php/config.php` ignorado localmente), exija TLS e use uma credencial Neon exclusiva da aplicação.
4. Configure SMTP com TLS e teste recebimento real em contas de aluno e professor.
5. Remova contas, dados e senhas de demonstração; troque imediatamente qualquer credencial já compartilhada.
6. Não publique `php/config.php`, o diretório `.git`, dumps, o arquivo de dados legado nem logs. Confirme também as regras do servidor, pois o `.htaccess` só funciona quando `AllowOverride` está habilitado.
7. Configure backups/Point-in-Time Restore no Neon, atualização de PHP/Apache, logs protegidos, monitoramento e limitação/WAF no proxy ou provedor.

Nenhuma aplicação pode prometer invulnerabilidade. Essas medidas reduzem fortemente as falhas encontradas, mas a segurança final também depende do servidor, das credenciais e da manutenção contínua.

## Testes

```powershell
C:\xampp\php\php.exe tests\security_tests.php
C:\xampp\php\php.exe tests\database_config_tests.php
C:\xampp\php\php.exe tests\vercel_config_tests.php
C:\xampp\php\php.exe -l php\api_mysql.php
C:\xampp\apache\bin\httpd.exe -t
```

Na Vercel, o projeto usa o runtime comunitário PHP 8.5 configurado em
`vercel.json`. A integração Neon deve fornecer `DATABASE_URL`; defina também
`TECHUB_APP_ENV=production`. Sessões e limites de tentativas ficam no PostgreSQL
para continuarem válidos entre instâncias serverless. O `.vercelignore` impede o
envio de dados legados, credenciais locais, ferramentas e scripts administrativos.

O backend do projeto do 3º ano foi usado como referência de sessão, autorização e transações, mas não foi copiado como substituição: ele usa Node/SQLite e não preservaria as funções específicas desta aplicação.
