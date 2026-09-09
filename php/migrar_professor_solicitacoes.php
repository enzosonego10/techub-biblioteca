<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }

require __DIR__ . '/conexao.php';
$driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
if ($driver === 'pgsql') {
    $pdo->exec("CREATE TABLE IF NOT EXISTS solicitacoes_professores (
      id BIGSERIAL PRIMARY KEY,
      usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      nome VARCHAR(180) NOT NULL,
      email VARCHAR(180) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'PENDENTE' CHECK(status IN ('PENDENTE','APROVADA','RECUSADA')),
      solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decidido_em TIMESTAMP,
      decidido_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL
    )");
    $pdo->exec('CREATE INDEX IF NOT EXISTS solicitacoes_professores_status ON solicitacoes_professores(status, solicitado_em)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS solicitacoes_professores_usuario ON solicitacoes_professores(usuario_id, solicitado_em)');
} else {
    $pdo->exec("CREATE TABLE IF NOT EXISTS solicitacoes_professores (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      usuario_id BIGINT UNSIGNED NOT NULL,
      nome VARCHAR(180) NOT NULL,
      email VARCHAR(180) NOT NULL,
      status ENUM('PENDENTE', 'APROVADA', 'RECUSADA') NOT NULL DEFAULT 'PENDENTE',
      solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      decidido_em DATETIME NULL,
      decidido_por BIGINT UNSIGNED NULL,
      CONSTRAINT fk_solicitacao_professor_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
      CONSTRAINT fk_solicitacao_professor_decisor FOREIGN KEY (decidido_por) REFERENCES usuarios(id) ON DELETE SET NULL,
      INDEX idx_solicitacoes_professores_status (status, solicitado_em),
      INDEX idx_solicitacoes_professores_usuario (usuario_id, solicitado_em)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}
fwrite(STDOUT, "Tabela de solicitações de professores pronta.\n");
