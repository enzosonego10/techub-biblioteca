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
// A sessão também usa PostgreSQL, mas o bootstrap precisa de uma conexão
// exclusiva: o PHP pode persistir a sessão no fim da requisição e uma
// transação de rate-limit nessa conexão não deve contaminar a criação do
// esquema nem deixar o PDO em estado 25P02 (transação abortada).
$pdo = postgresPdo($config);

// O branch Neon pode ser recém-criado e ainda não ter recebido o esquema.
// Inicialize-o antes de qualquer consulta da API; em bancos já preenchidos a
// operação é idempotente e não altera os registros existentes.
require_once __DIR__ . '/schema_bootstrap.php';
techubBootstrapDatabase($pdo);
