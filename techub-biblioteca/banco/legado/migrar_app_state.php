<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

// Execute uma vez pelo terminal: php migrar_app_state.php
require __DIR__ . '/conexao.php';

// Garante que a tabela de histórico exista mesmo em bancos criados antes da atualização.
$pdo->exec("CREATE TABLE IF NOT EXISTS historico (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    usuario_id INT UNSIGNED NOT NULL,
    livro_id INT UNSIGNED NOT NULL,
    reserva_id INT UNSIGNED NULL,
    retirada_em DATETIME NULL,
    devolucao_prevista DATETIME NULL,
    devolucao_em DATETIME NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_historico_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
    CONSTRAINT fk_historico_livro FOREIGN KEY (livro_id) REFERENCES livros(id),
    CONSTRAINT fk_historico_reserva FOREIGN KEY (reserva_id) REFERENCES reservas(id) ON DELETE SET NULL
) ENGINE=InnoDB");

function mysqlDateValue(mixed $value): ?string {
    if (!$value) return null;
    $time = strtotime((string)$value);
    return $time ? date('Y-m-d H:i:s', $time) : null;
}

$stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
if (!$stateRow) exit("Nenhum app_state encontrado. Abra o sistema uma vez antes da migração.\n");

$state = json_decode($stateRow['data_json'], true);
if (!is_array($state)) exit("O app_state não contém JSON válido.\n");

$pdo->beginTransaction();
try {
    $userMap = [];
    foreach (($state['users'] ?? []) as $user) {
        $ra = trim((string)($user['ra'] ?? ''));
        if ($ra === '') continue;
        $find = $pdo->prepare('SELECT id FROM usuarios WHERE ra=?');
        $find->execute([$ra]);
        $existingId = $find->fetchColumn();
        if ($existingId) {
            $update = $pdo->prepare('UPDATE usuarios SET nome=?, email=?, tipo=?, ativo=? WHERE id=?');
            $update->execute([$user['name'] ?? 'Usuário', $user['email'] ?? null, ($user['role'] ?? 'ALUNO') === 'ADM' ? 'ADM' : 'ALUNO', !empty($user['active']) ? 1 : 0, $existingId]);
            $userMap[(string)$user['id']] = (int)$existingId;
        } else {
            $insert = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,tipo,ativo) VALUES (?,?,?,?,?,?)');
            $insert->execute([$user['name'] ?? 'Usuário', $ra, $user['passwordHash'] ?? password_hash('trocar-senha', PASSWORD_DEFAULT), $user['email'] ?? null, ($user['role'] ?? 'ALUNO') === 'ADM' ? 'ADM' : 'ALUNO', !empty($user['active']) ? 1 : 0]);
            $userMap[(string)$user['id']] = (int)$pdo->lastInsertId();
        }
    }

    $bookMap = [];
    foreach (($state['books'] ?? []) as $book) {
        $code = trim((string)($book['code'] ?? ''));
        if ($code === '') continue;
        $find = $pdo->prepare('SELECT id FROM livros WHERE codigo=?');
        $find->execute([$code]);
        $existingId = $find->fetchColumn();
        $values = [$code, $book['title'] ?? 'Sem título', $book['authorFirst'] ?? '', $book['authorLast'] ?? '', $book['publisher'] ?? '', $book['genre'] ?? 'Geral', $book['isbn'] ?? '', (int)($book['year'] ?? 0), (int)($book['pages'] ?? 0), $book['description'] ?? '', $book['cover'] ?? null, max(1, (int)($book['total'] ?? 1))];
        if ($existingId) {
            $pdo->prepare('UPDATE livros SET titulo=?, autor_nome=?, autor_sobrenome=?, editora=?, genero=?, isbn=?, ano_publicacao=?, paginas=?, descricao=?, capa_url=?, quantidade_exemplares=? WHERE id=?')->execute([...array_slice($values, 1), $existingId]);
            $bookMap[(string)$book['id']] = (int)$existingId;
        } else {
            $pdo->prepare('INSERT INTO livros (codigo,titulo,autor_nome,autor_sobrenome,editora,genero,isbn,ano_publicacao,paginas,descricao,capa_url,quantidade_exemplares) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')->execute($values);
            $bookMap[(string)$book['id']] = (int)$pdo->lastInsertId();
        }
    }

    foreach (($state['books'] ?? []) as $book) {
        $bookId = $bookMap[(string)($book['id'] ?? '')] ?? null;
        if (!$bookId) continue;
        $total = max(1, (int)($book['total'] ?? 1));
        $count = $pdo->prepare('SELECT COUNT(*) FROM exemplares WHERE livro_id=?'); $count->execute([$bookId]);
        for ($number = (int)$count->fetchColumn() + 1; $number <= $total; $number++) {
            $code = sprintf('%s-%02d', $book['code'], $number);
            $pdo->prepare('INSERT IGNORE INTO exemplares (livro_id,codigo_exemplar,situacao) VALUES (?,?,?)')->execute([$bookId, $code, 'DISPONIVEL']);
        }
    }

    foreach (($state['reservations'] ?? []) as $reservation) {
        $userId = $userMap[(string)($reservation['userId'] ?? '')] ?? null;
        $bookId = $bookMap[(string)($reservation['bookId'] ?? '')] ?? null;
        if (!$userId || !$bookId) continue;
        $date = mysqlDateValue($reservation['reservedAt'] ?? null) ?? date('Y-m-d H:i:s');
        $exists = $pdo->prepare('SELECT id FROM reservas WHERE usuario_id=? AND livro_id=? AND reservado_em=?');
        $exists->execute([$userId, $bookId, $date]);
        if ($exists->fetchColumn()) continue;
        $insert = $pdo->prepare('INSERT INTO reservas (usuario_id,livro_id,status,reservado_em,retirada_em,devolucao_prevista,devolucao_em,promovido_em) VALUES (?,?,?,?,?,?,?,?)');
        $insert->execute([$userId, $bookId, $reservation['status'] ?? 'RESERVADO', $date, mysqlDateValue($reservation['pickupDate'] ?? null), mysqlDateValue($reservation['dueDate'] ?? null), mysqlDateValue($reservation['returnDate'] ?? null), mysqlDateValue($reservation['promotedAt'] ?? null)]);
        $reservationId = (int)$pdo->lastInsertId();
        if (in_array($reservation['status'] ?? '', ['RETIRADO', 'DEVOLVIDO'], true)) {
            $pdo->prepare('INSERT INTO historico (usuario_id,livro_id,reserva_id,retirada_em,devolucao_prevista,devolucao_em) VALUES (?,?,?,?,?,?)')->execute([$userId, $bookId, $reservationId, mysqlDateValue($reservation['pickupDate'] ?? null), mysqlDateValue($reservation['dueDate'] ?? null), mysqlDateValue($reservation['returnDate'] ?? null)]);
        }
    }

    foreach (($state['notifications'] ?? []) as $notification) {
        $userId = $userMap[(string)($notification['userId'] ?? '')] ?? null;
        if (!$userId) continue;
        $pdo->prepare('INSERT INTO notificacoes (usuario_id,titulo,mensagem,lida,criada_em) VALUES (?,?,?,?,?)')->execute([$userId, $notification['title'] ?? 'Notificação', $notification['message'] ?? '', empty($notification['unread']) ? 1 : 0, mysqlDateValue($notification['date'] ?? null) ?? date('Y-m-d H:i:s')]);
    }

    $pdo->commit();
    echo "Migração concluída. Usuários, livros, exemplares, reservas, histórico e notificações foram separados.\n";
} catch (Throwable $error) {
    $pdo->rollBack();
    fwrite(STDERR, "Falha: {$error->getMessage()}\n");
    exit(1);
}
