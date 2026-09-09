<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
$db = new PDO('mysql:host=127.0.0.1;charset=utf8mb4', 'root', '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$target = preg_replace('/[^a-zA-Z0-9_]/', '', getenv('TECHUB_TEST_DB') ?: 'techub_biblioteca_vercel_test');
if ($target === '') $target = 'techub_biblioteca_vercel_test';
$exists = $db->query("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$target'")->fetchColumn();
if ($exists) {
    $requestTable = $db->query("SHOW TABLES FROM $target LIKE 'solicitacoes_professores'")->fetchColumn();
    if (!$requestTable) $db->exec("CREATE TABLE $target.solicitacoes_professores (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, usuario_id BIGINT UNSIGNED NOT NULL, nome VARCHAR(180) NOT NULL, email VARCHAR(180) NOT NULL, status ENUM('PENDENTE','APROVADA','RECUSADA') NOT NULL DEFAULT 'PENDENTE', solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, decidido_em DATETIME NULL, decidido_por BIGINT UNSIGNED NULL, INDEX idx_solicitacoes_professores_status (status, solicitado_em), INDEX idx_solicitacoes_professores_usuario (usuario_id, solicitado_em))");
    echo "Banco de testes já existe; tabela de solicitações conferida.\n"; exit;
}
$db->exec("CREATE DATABASE $target CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
$tables = ['usuarios','livros','exemplares','reservas','historico','notificacoes','biblioteca_horarios','app_state','email_verificacoes','recuperacoes_senha'];
foreach ($tables as $table) {
    $db->exec("CREATE TABLE $target.$table LIKE techub_biblioteca_site.$table");
    $db->exec("INSERT INTO $target.$table SELECT * FROM techub_biblioteca_site.$table");
}
$db->exec("CREATE TABLE $target.web_sessions (id CHAR(64) PRIMARY KEY, payload LONGTEXT NOT NULL, expires_at BIGINT NOT NULL)");
$db->exec("CREATE TABLE $target.rate_limits (bucket CHAR(64) PRIMARY KEY, since_at BIGINT NOT NULL, attempts INT NOT NULL DEFAULT 0)");
$db->exec("CREATE TABLE $target.solicitacoes_professores (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  nome VARCHAR(180) NOT NULL,
  email VARCHAR(180) NOT NULL,
  status ENUM('PENDENTE','APROVADA','RECUSADA') NOT NULL DEFAULT 'PENDENTE',
  solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decidido_em DATETIME NULL,
  decidido_por BIGINT UNSIGNED NULL,
  INDEX idx_solicitacoes_professores_status (status, solicitado_em),
  INDEX idx_solicitacoes_professores_usuario (usuario_id, solicitado_em)
)");
$sourceRequestTable = $db->query("SHOW TABLES FROM techub_biblioteca_site LIKE 'solicitacoes_professores'")->fetchColumn();
if ($sourceRequestTable) $db->exec("INSERT INTO $target.solicitacoes_professores SELECT * FROM techub_biblioteca_site.solicitacoes_professores");
echo "Banco isolado criado com cópia dos dados atuais, incluindo o acesso atualizado da Haide.\n";
