<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/conexao.php';

if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) !== 'pgsql') {
    fwrite(STDERR, "Esta migração deve ser executada em PostgreSQL/Neon.\n");
    exit(1);
}

$duplicateEmails = (int)$pdo->query(
    "SELECT COUNT(*) FROM (SELECT LOWER(email) FROM usuarios WHERE email IS NOT NULL AND TRIM(email)<>'' GROUP BY LOWER(email) HAVING COUNT(*)>1) AS duplicados"
)->fetchColumn();
if ($duplicateEmails > 0) {
    fwrite(STDERR, "Existem e-mails duplicados em usuarios. Corrija-os antes de criar o índice único.\n");
    exit(1);
}

$pdo->beginTransaction();
try {
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS email_verificado_em TIMESTAMP");
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS sessao_versao INTEGER NOT NULL DEFAULT 1");
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS turma VARCHAR(10)");
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS bio VARCHAR(240) NOT NULL DEFAULT ''");
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS livro_favorito_ref VARCHAR(100)");
    $pdo->exec("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tema_perfil VARCHAR(20) NOT NULL DEFAULT 'blue'");
    $pdo->exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_usuarios_email ON usuarios (LOWER(email)) WHERE email IS NOT NULL");

    $pdo->exec("CREATE TABLE IF NOT EXISTS email_verificacoes (
      id CHAR(64) PRIMARY KEY,
      nome VARCHAR(180) NOT NULL,
      ra VARCHAR(30) NOT NULL UNIQUE,
      senha_hash VARCHAR(255) NOT NULL,
      email VARCHAR(180) NOT NULL,
      tipo VARCHAR(10) NOT NULL CHECK (tipo IN ('ALUNO', 'PROFESSOR')),
      codigo_hash VARCHAR(255) NOT NULL,
      tentativas SMALLINT NOT NULL DEFAULT 0 CHECK (tentativas >= 0),
      expira_em TIMESTAMP NOT NULL,
      reenviar_apos TIMESTAMP NOT NULL,
      solicitado_ip_hash CHAR(64) NOT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )");
    $pdo->exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_email_verificacoes_email ON email_verificacoes (LOWER(email))");
    $pdo->exec("CREATE INDEX IF NOT EXISTS idx_email_verificacoes_expira ON email_verificacoes (expira_em)");

    $pdo->exec("CREATE TABLE IF NOT EXISTS recuperacoes_senha (
      id CHAR(64) PRIMARY KEY,
      usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      codigo_hash VARCHAR(255) NOT NULL,
      tentativas SMALLINT NOT NULL DEFAULT 0 CHECK (tentativas >= 0),
      expira_em TIMESTAMP NOT NULL,
      token_hash CHAR(64),
      confirmado_em TIMESTAMP,
      token_expira_em TIMESTAMP,
      solicitado_ip_hash CHAR(64) NOT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )");
    $pdo->exec("CREATE INDEX IF NOT EXISTS idx_recuperacoes_usuario ON recuperacoes_senha (usuario_id, criado_em)");
    $pdo->exec("CREATE INDEX IF NOT EXISTS idx_recuperacoes_expira ON recuperacoes_senha (expira_em)");
    $pdo->commit();
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "Falha ao aplicar a migração: {$error->getMessage()}\n");
    exit(1);
}

fwrite(STDOUT, "Migração de segurança aplicada com sucesso no PostgreSQL/Neon.\n");
