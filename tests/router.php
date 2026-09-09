<?php
declare(strict_types=1);
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($path === '/' || in_array($path, ['/index.html', '/app.js', '/style.css', '/assets/favicon.png'], true)) return false;
require __DIR__ . '/../api/index.php';
