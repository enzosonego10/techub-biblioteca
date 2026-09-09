# Banco de dados

Importe `biblioteca.sql` em MySQL/MariaDB.

### Usuário do MySQL

Crie um usuário dedicado para o aplicativo, por exemplo `techub_app`, com acesso somente ao banco `techub_biblioteca_site`. Defina uma senha forte e coloque-a apenas em `php/config.php`.

### Administrador

Não use conta de demonstração. Gere uma senha com PHP e grave o hash em `usuarios.senha_hash`. Exemplo via CLI:

```bash
php -r "echo password_hash('SUA-SENHA-FORTE', PASSWORD_DEFAULT), PHP_EOL;"
```

Depois, insira o usuário ADM usando o hash gerado.
