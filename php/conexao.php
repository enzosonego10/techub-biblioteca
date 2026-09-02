<?php
declare(strict_types=1);

$configPath = __DIR__ . '/config.php';
<<<<<<< HEAD
if (file_exists($configPath)) {
    $config = require $configPath;
} else {
    $serverAddress = (string)($_SERVER['SERVER_ADDR'] ?? '');
    $isLocalRuntime = PHP_SAPI === 'cli' || in_array($serverAddress, ['127.0.0.1', '::1'], true);
    if (!$isLocalRuntime) {
        throw new RuntimeException('Arquivo php/config.php ausente.');
    }
    $config = require __DIR__ . '/config.example.php';
}

if (!is_array($config)) throw new RuntimeException('Configuração inválida.');
ini_set('display_errors', '0');
ini_set('log_errors', '1');
=======
$config = file_exists($configPath) ? require $configPath : require __DIR__ . '/config.example.php';
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11

$dsn = sprintf(
    'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
    $config['host'],
    $config['port'],
    $config['database']
);

$pdo = new PDO($dsn, $config['username'], $config['password'], [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES => false,
<<<<<<< HEAD
    PDO::ATTR_PERSISTENT => false,
    PDO::ATTR_TIMEOUT => 5,
    PDO::MYSQL_ATTR_INIT_COMMAND => "SET SESSION sql_mode='STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'",
=======
    PDO::ATTR_TIMEOUT => 5,
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
]);
