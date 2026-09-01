<?php
declare(strict_types=1);

// Endpoint histórico: não deve ser exposto pelo Apache.
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

session_start();
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

require __DIR__ . '/conexao.php';

function answer(mixed $data, int $status = 200): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function body(): array {
    $decoded = json_decode(file_get_contents('php://input'), true);
    return is_array($decoded) ? $decoded : $_POST;
}

function loggedUser(PDO $pdo): ?array {
    if (empty($_SESSION['user_id'])) return null;
    $stmt = $pdo->prepare('SELECT id, nome, ra, email, tipo, ativo FROM usuarios WHERE id = ?');
    $stmt->execute([$_SESSION['user_id']]);
    $user = $stmt->fetch();
    return $user && (int)$user['ativo'] === 1 ? $user : null;
}

function requireUser(PDO $pdo): array {
    $user = loggedUser($pdo);
    if (!$user) answer(['error' => 'Não autenticado.'], 401);
    return $user;
}

function requireAdmin(PDO $pdo): array {
    $user = requireUser($pdo);
    if ($user['tipo'] !== 'ADM') answer(['error' => 'Acesso administrativo necessário.'], 403);
    return $user;
}

function bookRow(array $book): array {
    $book['total'] = (int)$book['quantidade_exemplares'];
    $book['year'] = (int)$book['ano_publicacao'];
    $book['pages'] = (int)$book['paginas'];
    $book['title'] = $book['titulo'];
    $book['authorFirst'] = $book['autor_nome'];
    $book['authorLast'] = $book['autor_sobrenome'];
    $book['author'] = trim($book['autor_nome'] . ' ' . $book['autor_sobrenome']);
    $book['publisher'] = $book['editora'];
    $book['genre'] = $book['genero'];
    $book['isbn'] = $book['isbn'];
    $book['code'] = $book['codigo'];
    $book['description'] = $book['descricao'];
    $book['cover'] = $book['capa_url'];
    return $book;
}

try {
    $action = $_GET['action'] ?? 'session';
    $method = $_SERVER['REQUEST_METHOD'];

    if ($action === 'session' && $method === 'GET') answer(['user' => loggedUser($pdo)]);

    // Compatibilidade com a interface SPA atual. O frontend usa este estado
    // enquanto os endpoints específicos são adotados gradualmente.
    if ($action === 'state' && $method === 'GET') {
        $stmt = $pdo->query('SELECT data_json FROM app_state WHERE id=1');
        $row = $stmt->fetch();
        answer(['db' => $row ? json_decode($row['data_json'], true) : null]);
    }

    if ($action === 'save_state' && $method === 'POST') {
        $data = body();
        if (!$data) answer(['error' => 'Estado vazio.'], 422);
        $json = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $stmt = $pdo->prepare('INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)');
        $stmt->execute([$json]);
        answer(['success' => true]);
    }

    if ($action === 'login' && $method === 'POST') {
        $data = body();
        $stmt = $pdo->prepare('SELECT id, nome, ra, email, tipo, ativo, senha_hash FROM usuarios WHERE ra = ? LIMIT 1');
        $stmt->execute([trim((string)($data['ra'] ?? ''))]);
        $user = $stmt->fetch();
        if (!$user || !(int)$user['ativo'] || !password_verify((string)($data['password'] ?? ''), $user['senha_hash'])) {
            answer(['error' => 'RA ou senha inválidos.'], 422);
        }
        session_regenerate_id(true);
        $_SESSION['user_id'] = $user['id'];
        unset($user['senha_hash']);
        answer(['user' => $user]);
    }

    if ($action === 'logout' && $method === 'POST') {
        $_SESSION = [];
        session_destroy();
        answer(['success' => true]);
    }

    if ($action === 'books' && $method === 'GET') {
        $books = $pdo->query('SELECT * FROM livros ORDER BY criado_em DESC')->fetchAll();
        answer(['books' => array_map('bookRow', $books)]);
    }

    if ($action === 'book_save' && $method === 'POST') {
        requireAdmin($pdo);
        $data = body();
        $id = (int)($data['id'] ?? 0);
        $values = [
            trim((string)($data['code'] ?? '')), trim((string)($data['title'] ?? '')),
            trim((string)($data['authorFirst'] ?? '')), trim((string)($data['authorLast'] ?? '')),
            trim((string)($data['publisher'] ?? '')), trim((string)($data['genre'] ?? '')),
            trim((string)($data['isbn'] ?? '')), (int)($data['year'] ?? 0), (int)($data['pages'] ?? 0),
            trim((string)($data['description'] ?? '')), trim((string)($data['cover'] ?? '')),
            max(1, (int)($data['total'] ?? 1)),
        ];
        if ($id) {
            $sql = 'UPDATE livros SET codigo=?, titulo=?, autor_nome=?, autor_sobrenome=?, editora=?, genero=?, isbn=?, ano_publicacao=?, paginas=?, descricao=?, capa_url=?, quantidade_exemplares=? WHERE id=?';
            $pdo->prepare($sql)->execute([...$values, $id]);
        } else {
            $sql = 'INSERT INTO livros (codigo,titulo,autor_nome,autor_sobrenome,editora,genero,isbn,ano_publicacao,paginas,descricao,capa_url,quantidade_exemplares) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)';
            $pdo->prepare($sql)->execute($values);
            $id = (int)$pdo->lastInsertId();
        }
        answer(['success' => true, 'id' => $id]);
    }

    if ($action === 'book_delete' && $method === 'POST') {
        requireAdmin($pdo);
        $id = (int)(body()['id'] ?? 0);
        $active = $pdo->prepare("SELECT COUNT(*) FROM reservas WHERE livro_id=? AND status IN ('RESERVADO','AGUARDANDO','RETIRADO')");
        $active->execute([$id]);
        if ((int)$active->fetchColumn() > 0) answer(['error' => 'Livro possui movimentações ativas.'], 422);
        $pdo->prepare('DELETE FROM livros WHERE id=?')->execute([$id]);
        answer(['success' => true]);
    }

    if ($action === 'users' && $method === 'GET') {
        requireAdmin($pdo);
        answer(['users' => $pdo->query('SELECT id,nome,ra,email,tipo,ativo,criado_em FROM usuarios ORDER BY nome')->fetchAll()]);
    }

    if ($action === 'user_create' && $method === 'POST') {
        $admin = requireAdmin($pdo);
        $data = body();
        $ra = trim((string)($data['ra'] ?? ''));
        $password = trim((string)($data['password'] ?? ''));
        $role = ($data['role'] ?? 'ALUNO') === 'ADM' ? 'ADM' : 'ALUNO';
        if ($ra === '' || $password === '' || trim((string)($data['name'] ?? '')) === '') answer(['error' => 'Nome, RA e RG/senha são obrigatórios.'], 422);
        $stmt = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,tipo) VALUES (?,?,?,?,?)');
        $stmt->execute([trim($data['name']), $ra, password_hash($password, PASSWORD_DEFAULT), trim((string)($data['email'] ?? '')), $role]);
        answer(['success' => true, 'id' => (int)$pdo->lastInsertId()]);
    }

    if ($action === 'user_delete' && $method === 'POST') {
        requireAdmin($pdo);
        $id = (int)(body()['id'] ?? 0);
        $active = $pdo->prepare("SELECT COUNT(*) FROM reservas WHERE usuario_id=? AND status IN ('RESERVADO','AGUARDANDO','RETIRADO')");
        $active->execute([$id]);
        if ((int)$active->fetchColumn() > 0) answer(['error' => 'Usuário possui movimentações ativas.'], 422);
        $pdo->prepare('DELETE FROM usuarios WHERE id=?')->execute([$id]);
        answer(['success' => true]);
    }

    if ($action === 'reserve' && $method === 'POST') {
        $user = requireUser($pdo); if ($user['tipo'] !== 'ALUNO') answer(['error' => 'Apenas alunos podem reservar.'], 403);
        $data = body(); $bookId = (int)($data['book_id'] ?? 0);
        $pdo->beginTransaction();
        $book = $pdo->prepare('SELECT quantidade_exemplares FROM livros WHERE id=? FOR UPDATE'); $book->execute([$bookId]); $book = $book->fetch();
        if (!$book) { $pdo->rollBack(); answer(['error' => 'Livro não encontrado.'], 404); }
        $exists = $pdo->prepare("SELECT COUNT(*) FROM reservas WHERE usuario_id=? AND livro_id=? AND status IN ('RESERVADO','AGUARDANDO','RETIRADO')"); $exists->execute([$user['id'],$bookId]);
        $active = $pdo->prepare("SELECT COUNT(*) FROM reservas WHERE livro_id=? AND status IN ('RESERVADO','RETIRADO')"); $active->execute([$bookId]);
        $status = (int)$active->fetchColumn() < (int)$book['quantidade_exemplares'] ? 'RESERVADO' : 'AGUARDANDO';
        if ((int)$exists->fetchColumn()) { $pdo->rollBack(); answer(['error' => 'Usuário já possui esta movimentação.'], 422); }
        $pdo->prepare('INSERT INTO reservas (usuario_id,livro_id,status) VALUES (?,?,?)')->execute([$user['id'],$bookId,$status]);
        $pdo->commit(); answer(['success' => true, 'status' => $status]);
    }

    if ($action === 'reservations' && $method === 'GET') {
        $user = requireUser($pdo); $where = $user['tipo'] === 'ADM' ? '' : 'WHERE r.usuario_id=' . (int)$user['id'];
        $sql = "SELECT r.*, u.nome AS usuario_nome, l.titulo, l.codigo FROM reservas r JOIN usuarios u ON u.id=r.usuario_id JOIN livros l ON l.id=r.livro_id $where ORDER BY r.reservado_em DESC";
        answer(['reservations' => $pdo->query($sql)->fetchAll()]);
    }

    if ($action === 'pickup' && $method === 'POST') {
        requireAdmin($pdo); $id = (int)(body()['id'] ?? 0);
        $pdo->prepare("UPDATE reservas SET status='RETIRADO', retirada_em=NOW(), devolucao_prevista=DATE_ADD(NOW(), INTERVAL 14 DAY) WHERE id=? AND status='RESERVADO'")->execute([$id]);
        answer(['success' => true]);
    }

    if ($action === 'return' && $method === 'POST') {
        requireAdmin($pdo); $id = (int)(body()['id'] ?? 0);
        $pdo->beginTransaction();
        $stmt = $pdo->prepare("SELECT livro_id FROM reservas WHERE id=? AND status='RETIRADO' FOR UPDATE"); $stmt->execute([$id]); $reservation = $stmt->fetch();
        if (!$reservation) { $pdo->rollBack(); answer(['error' => 'Empréstimo não encontrado.'], 404); }
        $pdo->prepare("UPDATE reservas SET status='DEVOLVIDO', devolucao_em=NOW() WHERE id=?")->execute([$id]);
        $next = $pdo->prepare("SELECT id,usuario_id FROM reservas WHERE livro_id=? AND status='AGUARDANDO' ORDER BY reservado_em LIMIT 1"); $next->execute([$reservation['livro_id']]); $next = $next->fetch();
        if ($next) {
            $pdo->prepare("UPDATE reservas SET status='RESERVADO', promovido_em=NOW() WHERE id=?")->execute([$next['id']]);
            $pdo->prepare('INSERT INTO notificacoes (usuario_id,titulo,mensagem) SELECT ?, ?, titulo FROM livros WHERE id=?')->execute([$next['usuario_id'], 'Livro disponível', $reservation['livro_id']]);
        }
        $pdo->commit(); answer(['success' => true]);
    }

    answer(['error' => 'Ação não encontrada.'], 404);
} catch (Throwable $error) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('TecHUB legacy API error: ' . $error->getMessage());
    answer(['error' => 'Erro interno do servidor.'], 500);
}
