<?php
declare(strict_types=1);

// Migração administrativa exclusivamente local. A senha vem do ambiente.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/conexao.php';
require __DIR__ . '/auth_helpers.php';

$password = getenv('TECHUB_HAIDE_PASSWORD') ?: '';
if (newPasswordError($password, '53573', 'haide.rosa@etec.sp.gov.br') !== null) {
    throw new RuntimeException('Defina TECHUB_HAIDE_PASSWORD com a nova senha.');
}
$pdo->beginTransaction();
try {
    $stmt = $pdo->prepare('SELECT id,ra,senha_hash FROM usuarios WHERE LOWER(email)=? FOR UPDATE');
    $stmt->execute(['haide.rosa@etec.sp.gov.br']);
    $matches = $stmt->fetchAll();
    if (count($matches) !== 1) throw new RuntimeException('A conta da Haide não foi identificada de forma única.');
    $target = $matches[0];
    $collision = $pdo->prepare('SELECT id FROM usuarios WHERE ra=? AND id<>?');
    $collision->execute(['53573', $target['id']]);
    if ($collision->fetch()) throw new RuntimeException('O RA solicitado já pertence a outra conta.');
    $hash = password_verify($password, $target['senha_hash']) ? $target['senha_hash'] : strongPasswordHash($password);
    $pdo->prepare('UPDATE usuarios SET ra=?,senha_hash=?,sessao_versao=sessao_versao+1 WHERE id=?')->execute(['53573', $hash, $target['id']]);
    $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
    if ($row) {
        $state = json_decode($row['data_json'], true, 512, JSON_THROW_ON_ERROR);
        foreach ($state['users'] as &$entry) {
            if (strtolower((string)($entry['email'] ?? '')) === 'haide.rosa@etec.sp.gov.br' || (string)($entry['ra'] ?? '') === (string)$target['ra']) {
                $entry['ra'] = '53573';
                unset($entry['passwordHash'], $entry['senha_hash'], $entry['password'], $entry['rm']);
            }
        }
        unset($entry);
        $pdo->prepare('UPDATE app_state SET data_json=? WHERE id=1')->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
    }
    $pdo->prepare('DELETE FROM recuperacoes_senha WHERE usuario_id=?')->execute([$target['id']]);
    $pdo->commit();
    $legacyPath = __DIR__ . '/../banco/Banco de dados Atual do Site.txt';
    if (is_file($legacyPath)) {
        $legacy = json_decode((string)file_get_contents($legacyPath), true, 512, JSON_THROW_ON_ERROR);
        foreach ($legacy['users'] as &$entry) {
            if (strtolower((string)($entry['email'] ?? '')) === 'haide.rosa@etec.sp.gov.br') {
                $entry['ra'] = '53573';
                $entry['passwordHash'] = $hash;
                unset($entry['password'], $entry['rm']);
            }
        }
        unset($entry);
        file_put_contents($legacyPath, json_encode($legacy, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . "\n");
    }
    echo "Acesso da Haide atualizado; RA 53573; senha validada e sessões anteriores revogadas.\n";
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $error;
}
