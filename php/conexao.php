<?php
declare(strict_types=1);

$config = require __DIR__ . '/config.example.php';
ini_set('display_errors', '0');
ini_set('log_errors', '1');
$appEnv = getenv('TECHUB_APP_ENV') ?: ($config['app_env'] ?? 'development');
$databaseUrl = getenv('DATABASE_URL_UNPOOLED') ?: (getenv('DATABASE_URL') ?: '');
$driver = getenv('TECHUB_DB_DRIVER') ?: ($appEnv === 'production' ? 'pgsql' : 'mysql');
if ($databaseUrl !== '') {
    $parts = parse_url($databaseUrl);
    if (!$parts || !in_array($parts['scheme'] ?? '', ['postgres', 'postgresql'], true)) throw new RuntimeException('DATABASE_URL inválida.');
    $driver = 'pgsql';
    $host = (string)($parts['host'] ?? '');
    $database = ltrim((string)($parts['path'] ?? ''), '/');
    if (!preg_match('/^[a-zA-Z0-9.-]+$/D', $host) || !preg_match('/^[a-zA-Z0-9_-]+$/D', $database) || str_contains($host, '-pooler.')) {
        throw new RuntimeException('Use a conexão direta do Neon (sem pooler), necessária para os locks de sessão.');
    }
    // Older libpq builds (como o distribuído no XAMPP) não enviam SNI;
    // o Neon exige o endpoint explicitamente nesses clientes.
    $endpoint = explode('.', $host, 2)[0];
    $dsn = sprintf('pgsql:host=%s;port=%d;dbname=%s;sslmode=require;options=endpoint=%s;connect_timeout=10', $host, (int)($parts['port'] ?? 5432), $database, $endpoint);
    $username = rawurldecode((string)($parts['user'] ?? ''));
    $password = rawurldecode((string)($parts['pass'] ?? ''));
} elseif ($driver === 'mysql' && in_array($appEnv, ['development', 'testing'], true)) {
    $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $config['host'], $config['port'], $config['database']);
    $username = $config['username'];
    $password = $config['password'];
} else {
    throw new RuntimeException('Configure DATABASE_URL no ambiente da Vercel.');
}
$pdo = new PDO($dsn, $username, $password, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
    PDO::ATTR_PERSISTENT => false,
]);
if ($driver === 'pgsql') $pdo->exec("SET TIME ZONE 'UTC'; SET search_path TO techub, public; SET statement_timeout='15s'");
else $pdo->exec("SET time_zone='+00:00'");
date_default_timezone_set('UTC');

function stateUpsertSql(): string {
    global $pdo;
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql'
        ? 'INSERT INTO app_state (id,data_json) VALUES (1,?) ON CONFLICT (id) DO UPDATE SET data_json=EXCLUDED.data_json'
        : 'INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)';
}
