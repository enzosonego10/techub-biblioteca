<?php
declare(strict_types=1);

// Somente a plataforma informa o proxy confiável em produção.
if (getenv('VERCEL') === '1') {
    $_SERVER['HTTPS'] = 'on';
    $_SERVER['SERVER_PORT'] = '443';
    $forwarded = (string)($_SERVER['HTTP_X_VERCEL_FORWARDED_FOR'] ?? '');
    if (filter_var($forwarded, FILTER_VALIDATE_IP)) $_SERVER['REMOTE_ADDR'] = $forwarded;
}
$path = parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
if ($path === '/php/capa.php') {
    try { require __DIR__ . '/../php/capa.php'; }
    catch (Throwable $error) { error_log('TecHUB cover unavailable'); http_response_code(503); }
    exit;
}
if ($path === '/php/api_mysql.php' || $path === '/api/index.php') {
    require __DIR__ . '/../php/api_mysql.php';
    exit;
}
http_response_code(404);
header('Content-Type: application/json; charset=utf-8');
echo '{"error":"Não encontrado."}';
