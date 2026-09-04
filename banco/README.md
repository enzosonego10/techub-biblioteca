# Banco de dados

Importe `biblioteca.sql` em PostgreSQL/Neon com `psql -v ON_ERROR_STOP=1 -f biblioteca.sql` ou pelo SQL Editor do Neon.

### Conexão do Neon

Use a `DATABASE_URL` criada pela integração Neon da Vercel. Nunca grave essa URL no Git. Para migrar dados do MySQL existente, consulte `../README.md` e use `../php/migrar_mysql_para_neon.php`.

### Administrador

Não use conta de demonstração. Gere uma senha com PHP e grave o hash em `usuarios.senha_hash`. Exemplo via CLI:

```bash
php -r "echo password_hash('SUA-SENHA-FORTE', PASSWORD_DEFAULT), PHP_EOL;"
```

Depois, insira o usuário ADM usando o hash gerado.
