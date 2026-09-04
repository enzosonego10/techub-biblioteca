<?php
declare(strict_types=1);

require __DIR__ . '/conexao.php';
$id = filter_input(INPUT_GET, 'id', FILTER_VALIDATE_INT);
if (!$id) { http_response_code(404); exit; }
$stmt = $pdo->prepare('SELECT capa_mime,capa_blob FROM livros WHERE id=? LIMIT 1');
$stmt->execute([$id]);
$cover = $stmt->fetch();
if (!$cover || empty($cover['capa_blob'])) { http_response_code(404); exit; }
$mime = (string)($cover['capa_mime'] ?? '');
if (!in_array($mime, ['image/png', 'image/jpeg', 'image/webp'], true)) { http_response_code(404); exit; }
$blob = $cover['capa_blob'];
if (is_resource($blob)) $blob = stream_get_contents($blob);
if (!is_string($blob) || $blob === '') { http_response_code(404); exit; }
header('X-Content-Type-Options: nosniff');
header('Content-Type: ' . $mime);
header('Cache-Control: public, max-age=86400');
header('Content-Disposition: inline; filename="capa-' . $id . '"');
echo $blob;
