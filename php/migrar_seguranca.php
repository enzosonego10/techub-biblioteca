<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/conexao.php';

function schemaColumnExists(PDO $pdo, string $table, string $column): bool
{
    $stmt = $pdo->prepare('SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?');
    $stmt->execute([$table, $column]);
    return (int)$stmt->fetchColumn() > 0;
}

function schemaIndexExists(PDO $pdo, string $table, string $index): bool
{
    $stmt = $pdo->prepare('SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND INDEX_NAME=?');
    $stmt->execute([$table, $index]);
    return (int)$stmt->fetchColumn() > 0;
}

if (!schemaColumnExists($pdo, 'usuarios', 'email_verificado_em')) {
    $pdo->exec('ALTER TABLE usuarios ADD COLUMN email_verificado_em DATETIME NULL AFTER email');
}

if (!schemaColumnExists($pdo, 'usuarios', 'sessao_versao')) {
    $pdo->exec('ALTER TABLE usuarios ADD COLUMN sessao_versao INT UNSIGNED NOT NULL DEFAULT 1 AFTER ativo');
}

if (!schemaColumnExists($pdo, 'usuarios', 'turma')) {
    $pdo->exec('ALTER TABLE usuarios ADD COLUMN turma VARCHAR(10) NULL AFTER email_verificado_em');
}

if (!schemaColumnExists($pdo, 'usuarios', 'bio')) {
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN bio VARCHAR(240) NOT NULL DEFAULT '' AFTER turma");
}

if (!schemaColumnExists($pdo, 'usuarios', 'livro_favorito_ref')) {
    $pdo->exec('ALTER TABLE usuarios ADD COLUMN livro_favorito_ref VARCHAR(100) NULL AFTER bio');
}

if (!schemaColumnExists($pdo, 'usuarios', 'tema_perfil')) {
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN tema_perfil VARCHAR(20) NOT NULL DEFAULT 'blue' AFTER livro_favorito_ref");
}

if (!schemaIndexExists($pdo, 'usuarios', 'uq_usuarios_email')) {
    $duplicates = (int)$pdo->query("SELECT COUNT(*) FROM (SELECT LOWER(email) normalized FROM usuarios WHERE email IS NOT NULL AND email<>'' GROUP BY LOWER(email) HAVING COUNT(*)>1) duplicates")->fetchColumn();
    if ($duplicates > 0) {
        fwrite(STDERR, "Existem e-mails duplicados em usuarios. Corrija-os antes de criar o índice único.\n");
        exit(1);
    }
    $pdo->exec('ALTER TABLE usuarios ADD UNIQUE KEY uq_usuarios_email (email)');
}

$pdo->exec("CREATE TABLE IF NOT EXISTS email_verificacoes (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  nome VARCHAR(180) NOT NULL,
  ra VARCHAR(30) NOT NULL,
  senha_hash VARCHAR(255) NOT NULL,
  email VARCHAR(180) NOT NULL,
  tipo ENUM('ALUNO', 'PROFESSOR') NOT NULL,
  codigo_hash VARCHAR(255) NOT NULL,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expira_em DATETIME NOT NULL,
  reenviar_apos DATETIME NOT NULL,
  solicitado_ip_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_email_verificacoes_ra (ra),
  UNIQUE KEY uq_email_verificacoes_email (email),
  INDEX idx_email_verificacoes_expira (expira_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

$pdo->exec("CREATE TABLE IF NOT EXISTS recuperacoes_senha (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  codigo_hash VARCHAR(255) NOT NULL,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expira_em DATETIME NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  confirmado_em DATETIME NULL,
  token_expira_em DATETIME NULL,
  solicitado_ip_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_recuperacao_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  INDEX idx_recuperacoes_usuario (usuario_id, criado_em),
  INDEX idx_recuperacoes_expira (expira_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

fwrite(STDOUT, "Migração de segurança aplicada com sucesso.\n");
