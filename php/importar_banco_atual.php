<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

// Importa o JSON enviado no arquivo Banco de dados Atual do Site.txt.
// Uso: php importar_banco_atual.php [caminho-do-json-ou-txt]
require __DIR__ . '/conexao.php';

$defaultSource = __DIR__ . '/../banco/Banco de dados Atual do Site.txt';
$source = $argv[1] ?? $defaultSource;

function postgresDateValue(mixed $value): ?string {
    if (!$value) return null;
    $time = strtotime((string)$value);
    return $time ? date('Y-m-d H:i:s', $time) : null;
}

function userType(mixed $role): string {
    return in_array($role, ['ADM', 'PROFESSOR', 'EXTERNO'], true) ? (string)$role : 'ALUNO';
}

function coverParts(mixed $cover): array {
    $cover = trim((string)$cover);
    if (preg_match('/^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/s', $cover, $match)) {
        $binary = base64_decode($match[2], true);
        if ($binary !== false) return [$match[1], $binary, null];
    }
    return [null, null, $cover !== '' ? $cover : null];
}

if (!is_file($source)) {
    fwrite(STDERR, "Arquivo de origem não encontrado: {$source}\n");
    exit(1);
}

$state = json_decode((string)file_get_contents($source), true);
if (!is_array($state)) {
    fwrite(STDERR, "O arquivo de origem não contém JSON válido.\n");
    exit(1);
}

$pdo->beginTransaction();
try {
    $pdo->exec('DELETE FROM app_state');
    $saveState = $pdo->prepare('INSERT INTO app_state (id, data_json) VALUES (1, ?)');
    $saveState->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);

    $userMap = [];
    $findUser = $pdo->prepare('SELECT id FROM usuarios WHERE ra = ?');
    $insertUser = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,cpf,tipo,ativo) VALUES (?,?,?,?,?,?,?) RETURNING id');
    $updateUser = $pdo->prepare('UPDATE usuarios SET nome=?, senha_hash=?, email=?, cpf=?, tipo=?, ativo=? WHERE id=?');
    foreach (($state['users'] ?? []) as $user) {
        $ra = trim((string)($user['ra'] ?? ''));
        if ($ra === '') continue;
        $findUser->execute([$ra]);
        $existingId = $findUser->fetchColumn();
        $values = [
            trim((string)($user['name'] ?? 'Usuário')),
            (string)($user['passwordHash'] ?? password_hash('trocar-senha', PASSWORD_DEFAULT)),
            trim((string)($user['email'] ?? '')) ?: null,
            trim((string)($user['cpf'] ?? '')) ?: null,
            userType($user['role'] ?? 'ALUNO'),
            !empty($user['active']) ? 1 : 0
        ];
        if ($existingId) {
            $updateUser->execute([...$values, $existingId]);
            $userMap[(string)($user['id'] ?? '')] = (int)$existingId;
        } else {
            $insertUser->execute([$values[0], $ra, $values[1], $values[2], $values[3], $values[4], $values[5]]);
            $userMap[(string)($user['id'] ?? '')] = (int)$insertUser->fetchColumn();
        }
    }

    $bookMap = [];
    $findBook = $pdo->prepare('SELECT id FROM livros WHERE numero_tombo = ?');
    $insertBook = $pdo->prepare("INSERT INTO livros (numero_tombo,titulo,autor_nome,autor_sobrenome,editora,assunto,isbn,ano_publicacao,paginas,descricao,capa_mime,capa_blob,capa_url,quantidade_exemplares) VALUES (?,?,?,?,?,?,?,?,?,?,?,DECODE(?, 'base64'),?,?) RETURNING id");
    $updateBook = $pdo->prepare("UPDATE livros SET titulo=?, autor_nome=?, autor_sobrenome=?, editora=?, assunto=?, isbn=?, ano_publicacao=?, paginas=?, descricao=?, capa_mime=?, capa_blob=DECODE(?, 'base64'), capa_url=?, quantidade_exemplares=? WHERE id=?");
    foreach (($state['books'] ?? []) as $book) {
        $tombo = trim((string)($book['registrationNumber'] ?? $book['code'] ?? ''));
        if ($tombo === '') continue;
        [$mime, $blob, $url] = coverParts($book['cover'] ?? null);
        $values = [
            trim((string)($book['title'] ?? 'Sem título')),
            trim((string)($book['authorFirst'] ?? '')),
            trim((string)($book['authorLast'] ?? '')),
            trim((string)($book['publisher'] ?? '')),
            trim((string)($book['subject'] ?? $book['genre'] ?? 'Geral')) ?: 'Geral',
            trim((string)($book['isbn'] ?? '')) ?: null,
            (int)($book['year'] ?? 0) ?: null,
            (int)($book['pages'] ?? 0) ?: null,
            trim((string)($book['description'] ?? '')) ?: null,
            $mime,
            $blob !== null ? base64_encode($blob) : null,
            $url,
            max(1, (int)($book['total'] ?? 1))
        ];
        $findBook->execute([$tombo]);
        $existingId = $findBook->fetchColumn();
        if ($existingId) {
            $updateBook->execute([...$values, (int)$existingId]);
            $bookMap[(string)($book['id'] ?? '')] = (int)$existingId;
        } else {
            $insertBook->execute([$tombo, ...$values]);
            $bookMap[(string)($book['id'] ?? '')] = (int)$insertBook->fetchColumn();
        }
    }

    $createCopy = $pdo->prepare('INSERT INTO exemplares (livro_id,codigo_exemplar,situacao) VALUES (?,?,?) ON CONFLICT (codigo_exemplar) DO NOTHING');
    foreach (($state['books'] ?? []) as $book) {
        $bookId = $bookMap[(string)($book['id'] ?? '')] ?? null;
        if (!$bookId) continue;
        $total = max(1, (int)($book['total'] ?? 1));
        for ($number = 1; $number <= $total; $number++) {
            $createCopy->execute([$bookId, sprintf('%s-%02d', $book['code'] ?? $book['registrationNumber'] ?? 'TOMBO', $number), 'DISPONIVEL']);
        }
    }

    $insertReservation = $pdo->prepare('INSERT INTO reservas (usuario_id,livro_id,status,reservado_em,retirada_em,devolucao_prevista,devolucao_em,promovido_em,cancelado_em) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id');
    $insertHistory = $pdo->prepare('INSERT INTO historico (usuario_id,livro_id,reserva_id,retirada_em,devolucao_prevista,devolucao_em) VALUES (?,?,?,?,?,?)');
    foreach (($state['reservations'] ?? []) as $reservation) {
        $userId = $userMap[(string)($reservation['userId'] ?? '')] ?? null;
        $bookId = $bookMap[(string)($reservation['bookId'] ?? '')] ?? null;
        if (!$userId || !$bookId) continue;
        $status = in_array($reservation['status'] ?? '', ['RESERVADO', 'AGUARDANDO', 'RETIRADO', 'DEVOLVIDO', 'CANCELADO'], true) ? $reservation['status'] : 'RESERVADO';
        $insertReservation->execute([$userId, $bookId, $status, postgresDateValue($reservation['reservedAt'] ?? null) ?? date('Y-m-d H:i:s'), postgresDateValue($reservation['pickupDate'] ?? null), postgresDateValue($reservation['dueDate'] ?? null), postgresDateValue($reservation['returnDate'] ?? null), postgresDateValue($reservation['promotedAt'] ?? null), postgresDateValue($reservation['cancelledAt'] ?? null)]);
        $reservationId = (int)$insertReservation->fetchColumn();
        if (in_array($status, ['RETIRADO', 'DEVOLVIDO'], true)) {
            $insertHistory->execute([$userId, $bookId, $reservationId, postgresDateValue($reservation['pickupDate'] ?? null), postgresDateValue($reservation['dueDate'] ?? null), postgresDateValue($reservation['returnDate'] ?? null)]);
        }
    }

    $insertNotification = $pdo->prepare('INSERT INTO notificacoes (usuario_id,titulo,mensagem,lida,criada_em) VALUES (?,?,?,?,?)');
    foreach (($state['notifications'] ?? []) as $notification) {
        $userId = $userMap[(string)($notification['userId'] ?? '')] ?? null;
        if (!$userId) continue;
        $insertNotification->execute([$userId, $notification['title'] ?? 'Notificação', $notification['message'] ?? '', empty($notification['unread']) ? 1 : 0, postgresDateValue($notification['date'] ?? null) ?? date('Y-m-d H:i:s')]);
    }

    $schedule = $state['librarySchedule'] ?? array_fill_keys(['segunda', 'terca', 'quarta', 'quinta', 'sexta'], true);
    $updateSchedule = $pdo->prepare('UPDATE biblioteca_horarios SET disponivel=? WHERE nome=?');
    foreach (['segunda', 'terca', 'quarta', 'quinta', 'sexta'] as $day) {
        $updateSchedule->execute([!empty($schedule[$day]) ? 1 : 0, $day]);
    }

    $pdo->commit();
    echo "Importação concluída. Estado original, usuários, livros, exemplares, reservas, histórico e notificações foram carregados.\n";
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "Falha: {$error->getMessage()}\n");
    exit(1);
}
