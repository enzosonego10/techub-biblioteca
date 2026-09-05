<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
$db = new PDO('mysql:host=127.0.0.1;charset=utf8mb4', 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$target = 'techub_biblioteca_vercel_test';
$exists = $db->query("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$target'")->fetchColumn();
if ($exists) { echo "Banco de testes já existe; nenhuma alteração aplicada.\n"; exit; }
$db->exec("CREATE DATABASE $target CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
$tables = ['usuarios','livros','exemplares','reservas','historico','notificacoes','biblioteca_horarios','app_state','email_verificacoes','recuperacoes_senha'];
foreach ($tables as $table) {
    $db->exec("CREATE TABLE $target.$table LIKE techub_biblioteca_site.$table");
    $db->exec("INSERT INTO $target.$table SELECT * FROM techub_biblioteca_site.$table");
}
$db->exec("CREATE TABLE $target.web_sessions (id CHAR(64) PRIMARY KEY, payload LONGTEXT NOT NULL, expires_at BIGINT NOT NULL)");
$db->exec("CREATE TABLE $target.rate_limits (bucket CHAR(64) PRIMARY KEY, since_at BIGINT NOT NULL, attempts INT NOT NULL DEFAULT 0)");
echo "Banco isolado criado com cópia dos dados atuais, incluindo o acesso atualizado da Haide.\n";
