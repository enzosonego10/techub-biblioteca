<?php
declare(strict_types=1);

$configPath = __DIR__ . '/config.php';
if (file_exists($configPath)) {
    $config = require $configPath;
} else {
    $config = require __DIR__ . '/config.example.php';
}

if (!is_array($config)) throw new RuntimeException('Configuração inválida.');
ini_set('display_errors', '0');
ini_set('log_errors', '1');

require_once __DIR__ . '/database.php';
$pdo = ($GLOBALS['techub_shared_pdo'] ?? null) instanceof PDO
    ? $GLOBALS['techub_shared_pdo']
    : postgresPdo($config);

// O branch Neon pode ser recém-criado e ainda não ter recebido o esquema.
// Inicialize-o antes de qualquer consulta da API; em bancos já preenchidos a
// operação é idempotente e não altera os registros existentes.
require_once __DIR__ . '/schema_bootstrap.php';
techubBootstrapDatabase($pdo);
