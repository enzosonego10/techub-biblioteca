# Backend PHP/PostgreSQL (Neon)

Estes arquivos são a base do backend real da TecHUB Biblioteca.

## Instalação no XAMPP

1. Habilite `pdo_pgsql` no PHP e disponibilize `DATABASE_URL`, ou copie `config.example.php` para `config.php` e configure Neon, ambiente e SMTP.
2. Importe `../banco/biblioteca.sql` em uma instalação nova ou execute `C:\xampp\php\php.exe migrar_seguranca.php` em um PostgreSQL existente.
3. Coloque a pasta em `C:/xampp/htdocs/techub-biblioteca`.
4. Se necessário, importe o estado legado com `C:\xampp\php\php.exe importar_banco_atual.php` somente em ambiente controlado.
5. Teste `http://localhost/techub-biblioteca/php/api_mysql.php?action=session`.

Para copiar o banco MySQL existente, mantenha temporariamente as credenciais antigas em `config.php`, defina `DATABASE_URL` com a conexão direta de um Neon vazio e execute `C:\xampp\php\php.exe migrar_mysql_para_neon.php --apply`. O script preserva o MySQL como cópia de segurança.

O script CLI `limpar_emails_nao_institucionais.php` identifica contas legadas de aluno/professor com domínio incorreto. Ele apenas simula por padrão; depois de gerar um backup, use a opção `--apply` para remover as contas e liberar os respectivos RAs.

## Endpoints principais

- `POST api_mysql.php?action=login`
- `POST api_mysql.php?action=logout`
- `GET api_mysql.php?action=state` (após autenticação)
- `POST api_mysql.php?action=save_state` (autenticado; usuários comuns só sincronizam os próprios registros)
- `GET api_mysql.php?action=books`
- `POST api_mysql.php?action=register`
- `POST api_mysql.php?action=password_recovery_request`
- `POST api_mysql.php?action=password_recovery_verify`
- `POST api_mysql.php?action=password_recovery_login`
- `POST api_mysql.php?action=profile_update` (ALUNO; atualiza somente os campos permitidos do próprio perfil)
- `POST api_mysql.php?action=admin_user_create` (ADM)
- `POST api_mysql.php?action=admin_user_toggle` (ADM)
- `POST api_mysql.php?action=admin_user_delete` (ADM; desativação preservando o histórico no PostgreSQL)

O RM/senha é armazenado com `password_hash()` e precisa ter de 5 a 72 caracteres. O login aceita os hashes SHA-256 antigos apenas durante a migração, atualizando-os após o primeiro acesso. O código SMTP é usado somente na recuperação: depois da confirmação, ele autoriza um login e o RM permanece inalterado. As consultas usam PDO com prepared statements, a sessão usa cookie protegido e as operações de escrita exigem token CSRF. O arquivo `config.php` não deve ser publicado em repositórios e também está bloqueado para acesso direto pelo Apache.
