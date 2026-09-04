<?php
declare(strict_types=1);

// Configuração central da sessão e dos cabeçalhos de segurança da API.
// Este arquivo não deve imprimir nada: ele é incluído antes das respostas JSON.

$isHttps = (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off')
    || (int)($_SERVER['SERVER_PORT'] ?? 0) === 443;

$scriptName = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? '/'));
$applicationPath = rtrim(dirname(dirname($scriptName)), '/');
$cookiePath = ($applicationPath === '' || $applicationPath === '.') ? '/' : $applicationPath . '/';

ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
ini_set('session.use_trans_sid', '0');
// Estas diretivas foram descontinuadas no PHP 8.4 e geram avisos no runtime
// atual da Vercel. Versões anteriores ainda recebem os valores reforçados.
if (PHP_VERSION_ID < 80400) {
    ini_set('session.sid_length', '48');
    ini_set('session.sid_bits_per_character', '6');
}
ini_set('session.cookie_httponly', '1');
ini_set('session.cookie_secure', $isHttps ? '1' : '0');
ini_set('session.cookie_samesite', 'Lax');
ini_set('session.gc_maxlifetime', (string)(8 * 60 * 60));

// Na Vercel, cada função pode executar em uma instância diferente. Quando há
// DATABASE_URL, a sessão fica no PostgreSQL/Neon em vez do disco temporário.
$databaseUrl = trim((string)(getenv('DATABASE_URL') ?: getenv('POSTGRES_URL') ?: getenv('NEON_DATABASE_URL')));
if ($databaseUrl !== '') {
    try {
        require_once __DIR__ . '/database.php';
        require_once __DIR__ . '/session_store.php';
        $sessionPdo = postgresPdo(['database_url' => $databaseUrl]);
        session_set_save_handler(new PostgresSessionHandler($sessionPdo), true);
        $GLOBALS['techub_shared_pdo'] = $sessionPdo;
    } catch (Throwable $sessionError) {
        error_log('TecHUB session database error: ' . $sessionError->getMessage());
    }
}

session_name('TECHUBSESSID');
session_set_cookie_params([
    'lifetime' => 0,
    'path' => $cookiePath,
    'secure' => $isHttps,
    'httponly' => true,
    'samesite' => 'Lax',
]);

session_start();

$now = time();
$absoluteLifetime = 8 * 60 * 60;
$idleLifetime = 30 * 60;
if (!isset($_SESSION['created_at'])) $_SESSION['created_at'] = $now;
if (($now - (int)$_SESSION['created_at']) > $absoluteLifetime
    || (!empty($_SESSION['user_id']) && isset($_SESSION['last_activity']) && ($now - (int)$_SESSION['last_activity']) > $idleLifetime)) {
    $_SESSION = ['created_at' => $now];
    session_regenerate_id(true);
}
if (!empty($_SESSION['user_id']) && (!isset($_SESSION['last_regeneration']) || ($now - (int)$_SESSION['last_regeneration']) > 15 * 60)) {
    session_regenerate_id(true);
    $_SESSION['last_regeneration'] = $now;
}
$_SESSION['last_activity'] = $now;

header_remove('X-Powered-By');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Permissions-Policy: accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()');
header('Cross-Origin-Opener-Policy: same-origin');
header('Cross-Origin-Resource-Policy: same-origin');
header('X-Permitted-Cross-Domain-Policies: none');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');

function csrfToken(): string
{
    if (empty($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token'])) {
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    }

    return $_SESSION['csrf_token'];
}

function csrfIsValid(): bool
{
    $provided = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? $_POST['csrf_token'] ?? '');
    $expected = (string)($_SESSION['csrf_token'] ?? '');

    return $provided !== '' && $expected !== '' && hash_equals($expected, $provided);
}

function rotateCsrfToken(): string
{
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    return $_SESSION['csrf_token'];
}
