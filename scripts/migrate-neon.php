<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../php/conexao.php';
if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) !== 'pgsql') throw new RuntimeException('O destino deve ser PostgreSQL.');
$source = new PDO('mysql:host=127.0.0.1;port=3306;dbname=techub_biblioteca_site;charset=utf8mb4', getenv('TECHUB_SOURCE_USER') ?: 'root', getenv('TECHUB_SOURCE_PASSWORD') ?: '', [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$source->exec("SET time_zone='+00:00'");
$tables = ['usuarios','livros','exemplares','reservas','historico','notificacoes','biblioteca_horarios','app_state','solicitacoes_professores'];
$source->beginTransaction();
$pdo->beginTransaction();
try {
    $existing = $pdo->query("SELECT to_regclass('techub.usuarios')")->fetchColumn();
    if ($existing) throw new RuntimeException('Schema techub já existe: a migração não sobrescreve dados.');
    $pdo->exec((string)file_get_contents(__DIR__ . '/../banco/postgres.sql'));
    $counts = [];
    foreach ($tables as $table) {
        $rows = $source->query('SELECT * FROM ' . $table)->fetchAll();
        foreach ($rows as $row) {
            if ($table === 'app_state') {
                $state = json_decode($row['data_json'], true, 512, JSON_THROW_ON_ERROR);
                foreach ($state['users'] as &$entry) unset($entry['passwordHash'], $entry['senha_hash'], $entry['password'], $entry['rm']);
                unset($entry);
                $row['data_json'] = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
            }
            $columns = array_keys($row);
            foreach ($columns as $column) if (!preg_match('/^[a-z_]+$/D', $column)) throw new RuntimeException('Coluna inválida.');
            $sql = 'INSERT INTO ' . $table . ' (' . implode(',', $columns) . ') VALUES (' . implode(',', array_fill(0, count($columns), '?')) . ')';
            $stmt = $pdo->prepare($sql);
            foreach (array_values($row) as $index => $value) $stmt->bindValue($index + 1, $value, $value === null ? PDO::PARAM_NULL : ($columns[$index] === 'capa_blob' ? PDO::PARAM_LOB : PDO::PARAM_STR));
            $stmt->execute();
        }
        if (in_array($table, ['usuarios','livros','exemplares','reservas','historico','notificacoes','solicitacoes_professores'], true)) {
            $pdo->exec("SELECT setval(pg_get_serial_sequence('techub.$table','id'), COALESCE(MAX(id),1), MAX(id) IS NOT NULL) FROM $table");
        }
        $counts[$table] = (int)$pdo->query('SELECT COUNT(*) FROM ' . $table)->fetchColumn();
        if ($counts[$table] !== count($rows)) throw new RuntimeException('Falha na conferência de ' . $table);
    }
    $stmt = $pdo->query("SELECT ra,senha_hash FROM usuarios WHERE LOWER(email)='haide.rosa@etec.sp.gov.br'");
    $haide = $stmt->fetch();
    if (!$haide || $haide['ra'] !== '53573' || !password_verify(getenv('TECHUB_HAIDE_PASSWORD') ?: '', $haide['senha_hash'])) throw new RuntimeException('Validação da conta Haide falhou.');
    $pdo->commit();
    $source->commit();
    echo json_encode(['migrated' => $counts, 'haideVerified' => true], JSON_PRETTY_PRINT) . "\n";
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    if ($source->inTransaction()) $source->rollBack();
    throw $error;
}
