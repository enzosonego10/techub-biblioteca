# Backend PHP/MySQL

Estes arquivos são a base do backend real da TecHUB Biblioteca.

## Instalação no XAMPP

<<<<<<< HEAD
1. Copie `config.example.php` para `config.php` e configure banco, ambiente e SMTP. Em produção, nunca use `root` nem senha vazia.
2. Importe `../banco/biblioteca.sql` em uma instalação nova ou execute `C:\xampp\php\php.exe migrar_seguranca.php` em um banco existente.
3. Coloque a pasta em `C:/xampp/htdocs/techub-biblioteca`.
4. Se necessário, importe o estado legado com `C:\xampp\php\php.exe importar_banco_atual.php` somente em ambiente controlado.
5. Teste `http://localhost/techub-biblioteca/php/api_mysql.php?action=session`.
=======
1. Copie `config.example.php` para `config.php` (no XAMPP padrão, usuário `root` sem senha).
2. Ajuste usuário, senha, host e banco no `config.php`.
3. Importe `../banco/biblioteca.sql` pelo phpMyAdmin ou pelo cliente MySQL; ele cria o banco `techub_biblioteca_site` para preservar bancos antigos.
4. Coloque a pasta em `C:/xampp/htdocs/techub-biblioteca`.
5. Com Apache e MySQL ligados, importe o banco atual com `C:\xampp\php\php.exe importar_banco_atual.php` dentro desta pasta `php`.
6. Teste `http://localhost/techub-biblioteca/php/api_mysql.php?action=session`.
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11

## Endpoints principais

- `POST api_mysql.php?action=login`
- `POST api_mysql.php?action=logout`
- `GET api_mysql.php?action=state` (após autenticação)
- `POST api_mysql.php?action=save_state` (autenticado; usuários comuns só sincronizam os próprios registros)
- `GET api_mysql.php?action=books`
- `POST api_mysql.php?action=register`
<<<<<<< HEAD
- `POST api_mysql.php?action=password_recovery_request`
- `POST api_mysql.php?action=password_recovery_verify`
- `POST api_mysql.php?action=password_recovery_login`
- `POST api_mysql.php?action=admin_user_create` (ADM)
- `POST api_mysql.php?action=admin_user_toggle` (ADM)
- `POST api_mysql.php?action=admin_user_delete` (ADM; desativação preservando o histórico no MySQL)

O RM/senha é armazenado com `password_hash()` e precisa ter de 5 a 72 caracteres. O login aceita os hashes SHA-256 antigos apenas durante a migração, atualizando-os após o primeiro acesso. O código SMTP é usado somente na recuperação: depois da confirmação, ele autoriza um login e o RM permanece inalterado. As consultas usam PDO com prepared statements, a sessão usa cookie protegido e as operações de escrita exigem token CSRF. O arquivo `config.php` não deve ser publicado em repositórios e também está bloqueado para acesso direto pelo Apache.
=======
- `POST api_mysql.php?action=admin_user_create` (ADM)
- `POST api_mysql.php?action=admin_user_verify` (ADM)
- `POST api_mysql.php?action=admin_user_toggle` (ADM)
- `POST api_mysql.php?action=admin_user_delete` (ADM; desativação preservando o histórico no MySQL)

As senhas novas são armazenadas com `password_hash()` e precisam ter de 8 a 128 caracteres. O login aceita os hashes SHA-256 antigos apenas durante a migração, atualizando-os para `password_hash()` após o primeiro acesso. As consultas usam PDO com prepared statements, a sessão usa cookie protegido e as operações de escrita exigem token CSRF. O arquivo `config.php` não deve ser publicado em repositórios e também está bloqueado para acesso direto pelo Apache.
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
