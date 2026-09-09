<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/conexao.php';

$apply = in_array('--apply', $argv ?? [], true);
$invalidCondition = "
    (tipo='ALUNO' AND (email IS NULL OR TRIM(email)='' OR LOWER(SUBSTRING_INDEX(TRIM(email),'@',-1))<>'aluno.cps.sp.gov.br'))
    OR
    (tipo='PROFESSOR' AND (email IS NULL OR TRIM(email)='' OR LOWER(SUBSTRING_INDEX(TRIM(email),'@',-1))<>'cps.sp.gov.br'))
";

$preview = $pdo->query("SELECT id,ra,email,tipo FROM usuarios WHERE {$invalidCondition} ORDER BY id")->fetchAll();
$total = count($preview);
fwrite(STDOUT, "Contas de aluno/professor com e-mail inválido: {$total}.\n");

if (!$apply) {
    fwrite(STDOUT, "Simulação concluída. Use --apply somente depois de gerar um backup do banco.\n");
    exit(0);
}

if ($total === 0) {
    fwrite(STDOUT, "Nenhuma alteração necessária.\n");
    exit(0);
}

$pdo->beginTransaction();
try {
    $locked = $pdo->query("SELECT id,ra,email,tipo FROM usuarios WHERE {$invalidCondition} ORDER BY id FOR UPDATE")->fetchAll();
    $ids = array_map(static fn(array $row): int => (int)$row['id'], $locked);
    $ras = array_map(static fn(array $row): string => (string)$row['ra'], $locked);
    $emails = array_values(array_filter(array_map(static fn(array $row): string => strtolower(trim((string)($row['email'] ?? ''))), $locked)));

    $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
    if ($stateRow) {
        $state = json_decode((string)$stateRow['data_json'], true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($state)) throw new RuntimeException('O estado da aplicação está corrompido.');
        $stateUsers = is_array($state['users'] ?? null) ? $state['users'] : [];
        $removedStateIds = [];
        foreach ($stateUsers as $stateUser) {
            if (is_array($stateUser) && in_array((string)($stateUser['ra'] ?? ''), $ras, true)) {
                $removedStateIds[] = (string)($stateUser['id'] ?? '');
            }
        }
        $state['users'] = array_values(array_filter($stateUsers, static fn(mixed $item): bool => !is_array($item) || !in_array((string)($item['ra'] ?? ''), $ras, true)));
        foreach (['reservations', 'notifications'] as $collection) {
            $items = is_array($state[$collection] ?? null) ? $state[$collection] : [];
            $state[$collection] = array_values(array_filter($items, static fn(mixed $item): bool => !is_array($item) || !in_array((string)($item['userId'] ?? ''), $removedStateIds, true)));
        }
        $saveState = $pdo->prepare('UPDATE app_state SET data_json=? WHERE id=1');
        $saveState->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
    }

    $idPlaceholders = implode(',', array_fill(0, count($ids), '?'));
    foreach (['historico', 'notificacoes', 'reservas'] as $table) {
        $delete = $pdo->prepare("DELETE FROM {$table} WHERE usuario_id IN ({$idPlaceholders})");
        $delete->execute($ids);
    }

    if ($ras) {
        $raPlaceholders = implode(',', array_fill(0, count($ras), '?'));
        $deleteVerification = $pdo->prepare("DELETE FROM email_verificacoes WHERE ra IN ({$raPlaceholders})");
        $deleteVerification->execute($ras);
    }
    if ($emails) {
        $emailPlaceholders = implode(',', array_fill(0, count($emails), '?'));
        $deleteVerificationEmail = $pdo->prepare("DELETE FROM email_verificacoes WHERE LOWER(email) IN ({$emailPlaceholders})");
        $deleteVerificationEmail->execute($emails);
    }

    $deleteUsers = $pdo->prepare("DELETE FROM usuarios WHERE id IN ({$idPlaceholders})");
    $deleteUsers->execute($ids);
    $deleted = $deleteUsers->rowCount();
    $pdo->commit();
    fwrite(STDOUT, "Limpeza concluída: {$deleted} contas removidas. Os respectivos RAs podem ser cadastrados novamente.\n");
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "A limpeza foi cancelada e nenhuma alteração foi confirmada: {$error->getMessage()}\n");
    exit(1);
}
