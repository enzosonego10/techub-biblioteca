# TecHUB Biblioteca Escolar

Sistema web funcional baseado no arquivo `TecHUB - Desenvolvimento.txt`.

## Como testar agora

Inicie o Apache e o MySQL no XAMPP e acesse `http://localhost/techub-biblioteca/`. O site usa PHP/MySQL como backend principal; o modo `index.html` aberto diretamente serve apenas como fallback local para demonstração.

O cadastro público aceita aluno e professor. O aluno precisa usar exatamente o domínio `@aluno.cps.sp.gov.br`; o professor, exatamente `@cps.sp.gov.br`. O login continua direto com RA e RM, sem código. Novos RMs têm exatamente 9 caracteres alfanuméricos e no máximo uma letra. O código de 6 dígitos é enviado somente quando o usuário escolhe “Esqueci meu RM”; ele expira em 10 minutos, tem no máximo 5 tentativas e não é armazenado em texto puro.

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
- Recuperação por código institucional com login autorizado e preservação integral do RM atual.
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
│   ├── config.example.php
│   ├── importar_banco_atual.php
│   ├── legado/
│   └── README.md
└── banco/
    ├── biblioteca.sql
    ├── Banco de dados Atual do Site.txt
    └── legado/
```

## Backend PHP/MySQL

O site usa `php/api_mysql.php` quando é aberto pelo Apache no XAMPP. Ele possui conexão PDO, sessão de login, compatibilidade com os hashes antigos e estado persistido no MySQL. O arquivo `banco/biblioteca.sql` contém o esquema normalizado para usuários, livros, exemplares, reservas, histórico, notificações e dias de atendimento.

Para uma instalação nova, copie `php/config.example.php` para `php/config.php`, configure MySQL e SMTP, e importe `banco/biblioteca.sql`. Em um banco já existente, execute `C:\xampp\php\php.exe php\migrar_seguranca.php`. O arquivo `banco/Banco de dados Atual do Site.txt` contém dados legados e não deve ser enviado para o servidor público.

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
3. Crie um usuário MySQL exclusivo com apenas `SELECT`, `INSERT`, `UPDATE` e `DELETE` no banco da aplicação. Execute migrações com outra conta e nunca use `root` na aplicação.
4. Configure SMTP com TLS e teste recebimento real em contas de aluno e professor.
5. Remova contas, dados e senhas de demonstração; troque imediatamente qualquer credencial já compartilhada.
6. Não publique `php/config.php`, o diretório `.git`, dumps, o arquivo de dados legado nem logs. Confirme também as regras do servidor, pois o `.htaccess` só funciona quando `AllowOverride` está habilitado.
7. Configure backups, atualização de PHP/Apache/MariaDB, logs protegidos, monitoramento e limitação/WAF no proxy ou provedor.

Nenhuma aplicação pode prometer invulnerabilidade. Essas medidas reduzem fortemente as falhas encontradas, mas a segurança final também depende do servidor, das credenciais e da manutenção contínua.

## Testes

```powershell
C:\xampp\php\php.exe tests\security_tests.php
C:\xampp\php\php.exe -l php\api_mysql.php
C:\xampp\apache\bin\httpd.exe -t
```

O backend do projeto do 3º ano foi usado como referência de sessão, autorização e transações, mas não foi copiado como substituição: ele usa Node/SQLite e teria quebrado o banco MySQL e as funções específicas desta aplicação.
