<?php
declare(strict_types=1);

/**
 * Converte a URL padrão do Neon/Vercel em parâmetros aceitos pelo PDO_PGSQL.
 * A senha é mantida separada do DSN para não aparecer em mensagens de erro.
 */
function postgresSettings(array $config): array
{
    $url = trim((string)(getenv('DATABASE_URL') ?: getenv('POSTGRES_URL') ?: getenv('NEON_DATABASE_URL') ?: ($config['database_url'] ?? '')));
    if ($url !== '') {
        $parts = parse_url($url);
        if (!is_array($parts) || !in_array(strtolower((string)($parts['scheme'] ?? '')), ['postgres', 'postgresql'], true)) {
            throw new RuntimeException('DATABASE_URL inválida: use uma URL postgres:// ou postgresql://.');
        }

        parse_str((string)($parts['query'] ?? ''), $query);
        $settings = [
            'host' => (string)($parts['host'] ?? ''),
            'port' => (int)($parts['port'] ?? 5432),
            'database' => rawurldecode(ltrim((string)($parts['path'] ?? ''), '/')),
            'username' => rawurldecode((string)($parts['user'] ?? '')),
            'password' => rawurldecode((string)($parts['pass'] ?? '')),
            'sslmode' => strtolower((string)($query['sslmode'] ?? 'require')),
            'channel_binding' => strtolower((string)($query['channel_binding'] ?? '')),
        ];
    } else {
        $settings = [
            'host' => trim((string)($config['host'] ?? '')),
            'port' => (int)($config['port'] ?? 5432),
            'database' => trim((string)($config['database'] ?? '')),
            'username' => (string)($config['username'] ?? ''),
            'password' => (string)($config['password'] ?? ''),
            'sslmode' => strtolower((string)($config['sslmode'] ?? 'require')),
            'channel_binding' => strtolower((string)($config['channel_binding'] ?? '')),
        ];
    }

    foreach (['host', 'database'] as $field) {
        if ($settings[$field] === '' || str_contains($settings[$field], ';') || str_contains($settings[$field], "\0")) {
            throw new RuntimeException("Configuração PostgreSQL inválida: {$field} ausente ou inválido.");
        }
    }
    if ($settings['username'] === '' || $settings['port'] < 1 || $settings['port'] > 65535) {
        throw new RuntimeException('Configuração PostgreSQL incompleta: usuário ou porta inválidos.');
    }
    if (!in_array($settings['sslmode'], ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'], true)) {
        throw new RuntimeException('sslmode inválido na configuração PostgreSQL.');
    }
    if ($settings['channel_binding'] !== '' && !in_array($settings['channel_binding'], ['disable', 'prefer', 'require'], true)) {
        throw new RuntimeException('channel_binding inválido na configuração PostgreSQL.');
    }

    return $settings;
}

function postgresPdo(array $config): PDO
{
    if (!in_array('pgsql', PDO::getAvailableDrivers(), true)) {
        throw new RuntimeException('A extensão pdo_pgsql do PHP não está habilitada.');
    }

    $settings = postgresSettings($config);
    $dsn = sprintf(
        'pgsql:host=%s;port=%d;dbname=%s;sslmode=%s;connect_timeout=5',
        $settings['host'],
        $settings['port'],
        $settings['database'],
        $settings['sslmode']
    );
    // Clientes libpq antigos (como o incluído no XAMPP) não enviam SNI;
    // o Neon exige o endpoint explícito nesses casos.
    if (preg_match('/^(ep-[^.]+)/', $settings['host'], $endpointMatch)) {
        $dsn .= ';options=endpoint=' . $endpointMatch[1];
    }
    // Algumas versões do PDO_PGSQL/libpq não reconhecem channel_binding como
    // opção no DSN (apesar de a URL do Neon trazê-la na query string). O TLS
    // continua garantido por sslmode=require; ignoramos apenas essa opção
    // opcional para manter compatibilidade com o runtime da Vercel/XAMPP.

    $pdo = new PDO($dsn, $settings['username'], $settings['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_PERSISTENT => false,
        PDO::ATTR_STRINGIFY_FETCHES => false,
    ]);
    $pdo->exec("SET TIME ZONE 'UTC'");

    return $pdo;
}

function mysqlPdo(array $config): PDO
{
    if (!in_array('mysql', PDO::getAvailableDrivers(), true)) {
        throw new RuntimeException('A extensão pdo_mysql do PHP não está habilitada.');
    }
    foreach (['host', 'database', 'username'] as $field) {
        if (trim((string)($config[$field] ?? '')) === '') {
            throw new RuntimeException("Configuração MySQL de origem incompleta: {$field} ausente.");
        }
    }

    $dsn = sprintf(
        'mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4',
        $config['host'],
        (int)($config['port'] ?? 3306),
        $config['database']
    );

    return new PDO($dsn, (string)$config['username'], (string)($config['password'] ?? ''), [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_PERSISTENT => false,
        PDO::MYSQL_ATTR_INIT_COMMAND => "SET SESSION sql_mode='STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'",
    ]);
}
