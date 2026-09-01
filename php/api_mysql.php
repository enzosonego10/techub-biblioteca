<?php
declare(strict_types=1);

require __DIR__ . '/seguranca.php';
header('Content-Type: application/json; charset=utf-8');

function answer(mixed $data, int $status = 200): never {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

// A falha de conexão também precisa ser JSON. Sem este tratamento o PHP
// imprime um Fatal error em HTML e o navegador quebra ao chamar response.json().
try {
    require __DIR__ . '/conexao.php';
} catch (Throwable $error) {
    error_log('TecHUB database connection error: ' . $error->getMessage());
    answer(['error' => 'Banco de dados indisponível. Inicie o MySQL no XAMPP.'], 503);
}

const MAX_JSON_BODY_BYTES = 12 * 1024 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_ATTEMPT_WINDOW = 15 * 60;

function body(): array {
    $contentLength = filter_input(INPUT_SERVER, 'CONTENT_LENGTH', FILTER_VALIDATE_INT);
    if ($contentLength !== false && $contentLength !== null && $contentLength > MAX_JSON_BODY_BYTES) {
        answer(['error' => 'Requisição muito grande.'], 413);
    }

    $contentType = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
    if (!str_contains($contentType, 'application/json')) return is_array($_POST) ? $_POST : [];

    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') return [];
    try {
        $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException) {
        answer(['error' => 'JSON inválido.'], 400);
    }
    if (!is_array($data)) answer(['error' => 'Corpo da requisição inválido.'], 400);
    return $data;
}

function requireMutationProtection(): void {
    if (!csrfIsValid()) answer(['error' => 'Token de segurança ausente ou expirado. Recarregue a página e tente novamente.'], 403);
    $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '') return;
    $originParts = parse_url($origin);
    $requestHost = (string)($_SERVER['HTTP_HOST'] ?? '');
    $originHost = isset($originParts['host']) ? (string)$originParts['host'] : '';
    $originPort = isset($originParts['port']) ? ':' . (int)$originParts['port'] : '';
    $hostWithoutPort = preg_replace('/:\d+$/', '', $requestHost) ?: $requestHost;
    if ($originHost === '' || strcasecmp($originHost, $hostWithoutPort) !== 0 || ($originPort !== '' && !str_ends_with($requestHost, $originPort))) {
        answer(['error' => 'Origem da requisição não permitida.'], 403);
    }
}

function boundedText(mixed $value, int $max, string $field, bool $required = false): string {
    if (!is_scalar($value)) answer(['error' => "Campo {$field} inválido."], 422);
    $text = trim((string)$value);
    if ($required && $text === '') answer(['error' => "Campo {$field} é obrigatório."], 422);
    if (strlen($text) > $max) answer(['error' => "Campo {$field} excede o limite permitido."], 422);
    return $text;
}

function safeCover(mixed $value): ?string {
    if ($value === null || $value === '') return null;
    if (!is_scalar($value)) answer(['error' => 'Capa inválida.'], 422);
    $cover = trim((string)$value);
    if ($cover === '') return null;
    if (preg_match('/^data:(image\/(?:png|jpe?g|webp));base64,(.+)$/s', $cover, $match)) {
        $binary = base64_decode($match[2], true);
        if ($binary === false || strlen($binary) > MAX_COVER_BYTES) answer(['error' => 'A capa deve ser uma imagem válida de até 5 MB.'], 422);
        $mime = (new finfo(FILEINFO_MIME_TYPE))->buffer($binary);
        if (!@getimagesizefromstring($binary) || !in_array($mime, ['image/png', 'image/jpeg', 'image/webp'], true)) {
            answer(['error' => 'A capa deve ser PNG, JPEG ou WebP válido.'], 422);
        }
        return $cover;
    }
    if (preg_match('/^https?:\/\/[^\s"<>]+$/i', $cover)) return $cover;
    if (preg_match('/^\/(?!\/)[A-Za-z0-9._\/~?=&%:+-]+$/', $cover)) return $cover;
    return null;
}

function loginRateLimit(string $event = 'check'): void {
    $identity = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown') . '|' . (string)($_SERVER['HTTP_USER_AGENT'] ?? '');
    $path = rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'techub-login-' . hash('sha256', $identity) . '.json';
    $handle = @fopen($path, 'c+');
    if (!$handle) return; // Não bloqueia o sistema se o diretório temporário estiver indisponível.
    flock($handle, LOCK_EX);
    rewind($handle);
    $state = json_decode((string)stream_get_contents($handle), true);
    $now = time();
    if (!is_array($state) || (int)($state['since'] ?? 0) + LOGIN_ATTEMPT_WINDOW <= $now) $state = ['since' => $now, 'attempts' => 0];
    if ($event === 'check' && (int)$state['attempts'] >= LOGIN_ATTEMPT_LIMIT) {
        $retryAfter = max(1, ((int)$state['since'] + LOGIN_ATTEMPT_WINDOW) - $now);
        flock($handle, LOCK_UN);
        fclose($handle);
        header('Retry-After: ' . $retryAfter);
        answer(['error' => 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'], 429);
    }
    if ($event === 'failure') $state['attempts']++;
    if ($event === 'success') $state['attempts'] = 0;
    ftruncate($handle, 0);
    rewind($handle);
    fwrite($handle, json_encode($state));
    fflush($handle);
    flock($handle, LOCK_UN);
    fclose($handle);
}

function stateIdentifier(mixed $value, string $field): int|string {
    if (is_int($value) && $value > 0) return $value;
    if (is_string($value) && $value !== '' && strlen($value) <= 100 && preg_match('/^[A-Za-z0-9._:-]+$/', $value)) return $value;
    answer(["error" => "Identificador {$field} inválido."], 422);
}

function stateValue(mixed $value, string $field, int $max = 10000): string {
    if (!is_scalar($value)) answer(["error" => "Campo {$field} inválido."], 422);
    $text = trim((string)$value);
    if (strlen($text) > $max) answer(["error" => "Campo {$field} excede o limite permitido."], 422);
    return $text;
}

function validateStateCollections(array &$state): void {
    foreach (['users', 'books', 'reservations', 'notifications'] as $collection) {
        if (!isset($state[$collection])) $state[$collection] = [];
        if (!is_array($state[$collection]) || count($state[$collection]) > 10000) answer(['error' => 'Estrutura de dados inválida.'], 422);
    }

    foreach ($state['users'] as &$item) {
        if (!is_array($item)) answer(['error' => 'Usuário inválido.'], 422);
        $item['id'] = stateIdentifier($item['id'] ?? '', 'do usuário');
        $item['name'] = stateValue($item['name'] ?? $item['nome'] ?? '', 'nome', 180);
        $item['ra'] = stateValue($item['ra'] ?? '', 'RA', 30);
        $item['email'] = stateValue($item['email'] ?? '', 'e-mail', 180);
        $item['role'] = (string)($item['role'] ?? 'ALUNO');
        if (!in_array($item['role'], ['ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM'], true)) answer(['error' => 'Perfil de usuário inválido.'], 422);
        $item['active'] = !empty($item['active']);
        unset($item['passwordHash'], $item['senha_hash']);
    }
    unset($item);

    foreach ($state['books'] as &$item) {
        if (!is_array($item)) answer(['error' => 'Livro inválido.'], 422);
        $item['id'] = stateIdentifier($item['id'] ?? '', 'do livro');
        $item['title'] = stateValue($item['title'] ?? '', 'título', 240);
        if ($item['title'] === '') answer(['error' => 'O título do livro é obrigatório.'], 422);
        foreach ([['authorFirst', 120], ['authorLast', 140], ['publisher', 180], ['subject', 180], ['genre', 180], ['isbn', 30], ['description', 10000], ['code', 60], ['registrationNumber', 60]] as [$field, $max]) {
            if (array_key_exists($field, $item)) $item[$field] = stateValue($item[$field], $field, $max);
        }
        $item['total'] = filter_var($item['total'] ?? 1, FILTER_VALIDATE_INT);
        if ($item['total'] === false || $item['total'] < 1 || $item['total'] > 10000) answer(['error' => 'Quantidade de exemplares inválida.'], 422);
        foreach (['year', 'pages'] as $field) {
            if (array_key_exists($field, $item)) {
                $item[$field] = filter_var($item[$field], FILTER_VALIDATE_INT);
                if ($item[$field] === false || $item[$field] < 0 || $item[$field] > 100000) answer(["error" => "{$field} do livro inválido."], 422);
            }
        }
        if (array_key_exists('cover', $item)) $item['cover'] = safeCover($item['cover']);
    }
    unset($item);

    $statuses = ['RESERVADO', 'AGUARDANDO', 'RETIRADO', 'DEVOLVIDO', 'CANCELADO'];
    foreach ($state['reservations'] as &$item) {
        if (!is_array($item)) answer(['error' => 'Reserva inválida.'], 422);
        $item['id'] = stateIdentifier($item['id'] ?? '', 'da reserva');
        $item['userId'] = stateIdentifier($item['userId'] ?? '', 'do usuário na reserva');
        $item['bookId'] = stateIdentifier($item['bookId'] ?? '', 'do livro na reserva');
        $item['status'] = (string)($item['status'] ?? '');
        if (!in_array($item['status'], $statuses, true)) answer(['error' => 'Status de reserva inválido.'], 422);
        foreach (['reservedAt', 'pickupDate', 'dueDate', 'returnDate', 'promotedAt', 'cancelledAt'] as $field) {
            if (array_key_exists($field, $item) && $item[$field] !== null && $item[$field] !== '') $item[$field] = stateValue($item[$field], $field, 50);
        }
    }
    unset($item);

    foreach ($state['notifications'] as &$item) {
        if (!is_array($item)) answer(['error' => 'Notificação inválida.'], 422);
        $item['id'] = stateIdentifier($item['id'] ?? '', 'da notificação');
        $item['userId'] = stateIdentifier($item['userId'] ?? '', 'da notificação');
        $item['title'] = stateValue($item['title'] ?? '', 'título da notificação', 180);
        $item['message'] = stateValue($item['message'] ?? '', 'mensagem da notificação', 600);
        $item['date'] = array_key_exists('date', $item) ? stateValue($item['date'], 'data da notificação', 50) : null;
        $item['unread'] = !empty($item['unread']);
    }
    unset($item);

    $schedule = is_array($state['librarySchedule'] ?? null) ? $state['librarySchedule'] : [];
    $state['librarySchedule'] = [];
    foreach (['segunda', 'terca', 'quarta', 'quinta', 'sexta'] as $day) $state['librarySchedule'][$day] = !empty($schedule[$day]);
}

function user(PDO $pdo): ?array {
    if (empty($_SESSION['user_id'])) return null;
    $stmt = $pdo->prepare('SELECT id,nome,ra,email,cpf,tipo,ativo,criado_em FROM usuarios WHERE id=? AND ativo=1 LIMIT 1');
    $stmt->execute([(int)$_SESSION['user_id']]);
    return $stmt->fetch() ?: null;
}

function requireUser(PDO $pdo): array {
    $current = user($pdo);
    if (!$current) answer(['error' => 'Não autenticado.'], 401);
    return $current;
}

function safeUser(array $value): array {
    unset($value['senha_hash'], $value['passwordHash']);
    $value['id'] = (int)$value['id'];
    $value['name'] = $value['nome'] ?? $value['name'] ?? '';
    $value['role'] = $value['tipo'] ?? $value['role'] ?? 'ALUNO';
    $value['active'] = (bool)($value['ativo'] ?? $value['active'] ?? true);
    return $value;
}

function validRole(mixed $role): string {
    return in_array($role, ['ALUNO', 'PROFESSOR', 'EXTERNO'], true) ? (string)$role : 'ALUNO';
}

function passwordMatches(string $password, string $hash): bool {
    if ($password === '' || $hash === '') return false;
    return password_verify($password, $hash)
        || (strlen($hash) === 64 && hash_equals(strtolower($hash), hash('sha256', $password)));
}

function sanitizeState(array $state, array $currentUser): array {
    validateStateCollections($state);
    if ($currentUser['tipo'] !== 'ADM') {
        $stateUserId = '';
        foreach (($state['users'] ?? []) as $item) if ((string)($item['ra'] ?? '') === (string)$currentUser['ra']) $stateUserId = (string)($item['id'] ?? '');
        $state['users'] = array_values(array_filter($state['users'] ?? [], fn(array $item): bool => (string)($item['ra'] ?? '') === (string)$currentUser['ra']));
        $state['reservations'] = array_values(array_filter($state['reservations'] ?? [], fn(array $item): bool => (string)($item['userId'] ?? '') === $stateUserId));
        $state['notifications'] = array_values(array_filter($state['notifications'] ?? [], fn(array $item): bool => (string)($item['userId'] ?? '') === $stateUserId));
    }
    return $state;
}

function validateStudentChanges(array $current, array $incoming, string $ownerId): void {
    $currentReservations = [];
    foreach ($current['reservations'] as $item) $currentReservations[(string)$item['id']] = $item;
    $bookTotals = [];
    foreach ($current['books'] as $book) $bookTotals[(string)$book['id']] = (int)$book['total'];
    $activeByBook = [];
    foreach ($current['reservations'] as $item) {
        if (in_array($item['status'], ['RESERVADO', 'RETIRADO'], true)) $activeByBook[(string)$item['bookId']] = ($activeByBook[(string)$item['bookId']] ?? 0) + 1;
    }

    foreach ($incoming['reservations'] as $item) {
        if ((string)$item['userId'] !== $ownerId) continue;
        $key = (string)$item['id'];
        $old = $currentReservations[$key] ?? null;
        if ($old) {
            if ((string)$old['userId'] !== $ownerId || (string)$old['bookId'] !== (string)$item['bookId']) answer(['error' => 'Reserva não pertence ao usuário autenticado.'], 403);
            $onlyCancellation = $item['status'] === 'CANCELADO' && in_array($old['status'], ['RESERVADO', 'AGUARDANDO'], true);
            if ($item['status'] !== $old['status'] && !$onlyCancellation) answer(['error' => 'Essa alteração de reserva não é permitida para o usuário.'], 403);
            foreach (['reservedAt', 'pickupDate', 'dueDate', 'returnDate', 'promotedAt'] as $field) {
                if (($item[$field] ?? null) !== ($old[$field] ?? null)) answer(['error' => 'Os dados da reserva não podem ser alterados pelo usuário.'], 403);
            }
            continue;
        }

        if (isset($currentReservations[$key])) answer(['error' => 'Identificador de reserva já utilizado.'], 409);
        if (!in_array($item['status'], ['RESERVADO', 'AGUARDANDO'], true) || !isset($bookTotals[(string)$item['bookId']])) answer(['error' => 'Nova reserva inválida.'], 422);
        foreach ($current['reservations'] as $existing) {
            if ((string)$existing['userId'] === $ownerId && (string)$existing['bookId'] === (string)$item['bookId'] && in_array($existing['status'], ['RESERVADO', 'AGUARDANDO', 'RETIRADO'], true)) {
                answer(['error' => 'Você já possui uma movimentação ativa para este livro.'], 409);
            }
        }
        $bookKey = (string)$item['bookId'];
        $expected = ($activeByBook[$bookKey] ?? 0) < $bookTotals[$bookKey] ? 'RESERVADO' : 'AGUARDANDO';
        if ($item['status'] !== $expected) answer(['error' => 'A disponibilidade do livro mudou. Atualize a página e tente novamente.'], 409);
        if ($expected === 'RESERVADO') $activeByBook[$bookKey] = ($activeByBook[$bookKey] ?? 0) + 1;
    }

    $currentNotifications = [];
    foreach ($current['notifications'] as $item) $currentNotifications[(string)$item['id']] = $item;
    foreach ($incoming['notifications'] as $item) {
        if ((string)$item['userId'] !== $ownerId) continue;
        $old = $currentNotifications[(string)$item['id']] ?? null;
        if (!$old) {
            answer(['error' => 'Usuários não podem criar notificações.'], 403);
        }
        if ((string)$old['userId'] !== $ownerId || $old['title'] !== $item['title'] || $old['message'] !== $item['message'] || ($old['date'] ?? null) !== ($item['date'] ?? null)) {
            answer(['error' => 'A notificação não pode ser alterada.'], 403);
        }
    }
}

function syncKnownUsers(PDO $pdo, array $stateUsers, array $currentUser): void {
    $stmt = $pdo->prepare('UPDATE usuarios SET nome=?, email=?, tipo=?, ativo=? WHERE ra=? AND id<>?');
    foreach ($stateUsers as $item) {
        if ((string)$item['ra'] === (string)$currentUser['ra']) continue;
        $stmt->execute([$item['name'], $item['email'] !== '' ? $item['email'] : null, $item['role'], $item['active'] ? 1 : 0, $item['ra'], (int)$currentUser['id']]);
    }
}

try {
    $action = $_GET['action'] ?? 'session';
    $method = $_SERVER['REQUEST_METHOD'];

    if ($action === 'session' && $method === 'GET') {
        $current = user($pdo);
        answer(['user' => $current ? safeUser($current) : null, 'csrfToken' => csrfToken()]);
    }

    if ($action === 'login' && $method === 'POST') {
        requireMutationProtection();
        loginRateLimit();
        $data = body();
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $password = (string)($data['password'] ?? '');
        if ($password === '' || strlen($password) > 128) answer(['error' => 'RA ou senha inválidos.'], 422);
        $stmt = $pdo->prepare('SELECT * FROM usuarios WHERE ra=? LIMIT 1');
        $stmt->execute([$ra]);
        $current = $stmt->fetch();
        if (!$current || !(int)$current['ativo'] || !passwordMatches($password, (string)$current['senha_hash'])) {
            loginRateLimit('failure');
            answer(['error' => 'RA ou senha inválidos.'], 422);
        }
        loginRateLimit('success');
        if (!password_verify($password, (string)$current['senha_hash']) || password_needs_rehash((string)$current['senha_hash'], PASSWORD_DEFAULT)) {
            $pdo->prepare('UPDATE usuarios SET senha_hash=? WHERE id=?')->execute([password_hash($password, PASSWORD_DEFAULT), $current['id']]);
        }
        session_regenerate_id(true);
        $_SESSION['user_id'] = (int)$current['id'];
        answer(['user' => safeUser($current), 'csrfToken' => rotateCsrfToken()]);
    }

    if ($action === 'logout' && $method === 'POST') {
        requireMutationProtection();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', time() - 42000, $params['path'], $params['domain'] ?? '', (bool)$params['secure'], (bool)$params['httponly']);
        }
        session_destroy();
        answer(['success' => true]);
    }

    if ($action === 'register' && $method === 'POST') {
        requireMutationProtection();
        $data = body();
        $name = boundedText($data['name'] ?? '', 180, 'nome', true);
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $password = (string)($data['password'] ?? '');
        $email = boundedText($data['email'] ?? '', 180, 'e-mail');
        if (strlen($name) < 3 || strlen($password) < 8 || strlen($password) > 128) answer(['error' => 'Use uma senha com 8 a 128 caracteres.'], 422);
        if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) === false) answer(['error' => 'E-mail inválido.'], 422);
        $role = validRole($data['role'] ?? 'ALUNO');

        $pdo->beginTransaction();
        try {
            $exists = $pdo->prepare('SELECT id FROM usuarios WHERE ra=? LIMIT 1');
            $exists->execute([$ra]);
            if ($exists->fetchColumn()) { $pdo->rollBack(); answer(['error' => 'Já existe um usuário com este RA.'], 409); }
            $insert = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,tipo,ativo) VALUES (?,?,?,?,?,1)');
            $insert->execute([$name, $ra, password_hash($password, PASSWORD_DEFAULT), $email !== '' ? $email : null, $role]);
            $userId = (int)$pdo->lastInsertId();
            $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
            $state = $stateRow ? json_decode((string)$stateRow['data_json'], true) : ['users' => [], 'books' => [], 'reservations' => [], 'notifications' => []];
            if (!is_array($state)) answer(['error' => 'O estado salvo no banco está corrompido.'], 500);
            $state['users'] = is_array($state['users'] ?? null) ? $state['users'] : [];
            $state['users'][] = ['id' => 'mysql-user-' . $userId, 'name' => $name, 'ra' => $ra, 'role' => $role, 'email' => $email, 'active' => true];
            validateStateCollections($state);
            $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
            $save = $pdo->prepare('INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)');
            $save->execute([$json]);
            $pdo->commit();
            answer(['success' => true]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'admin_user_create' && $method === 'POST') {
        requireAdmin($pdo);
        requireMutationProtection();
        $data = body();
        $name = boundedText($data['name'] ?? '', 180, 'nome', true);
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $password = (string)($data['password'] ?? '');
        $email = boundedText($data['email'] ?? '', 180, 'e-mail');
        if (strlen($name) < 3 || strlen($password) < 8 || strlen($password) > 128) answer(['error' => 'Use uma senha com 8 a 128 caracteres.'], 422);
        if ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) === false) answer(['error' => 'E-mail inválido.'], 422);
        $role = in_array($data['role'] ?? 'ALUNO', ['ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM'], true) ? (string)$data['role'] : 'ALUNO';

        $pdo->beginTransaction();
        try {
            $exists = $pdo->prepare('SELECT id FROM usuarios WHERE ra=? LIMIT 1');
            $exists->execute([$ra]);
            if ($exists->fetchColumn()) { $pdo->rollBack(); answer(['error' => 'Já existe um usuário com este RA.'], 409); }
            $insert = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,tipo,ativo) VALUES (?,?,?,?,?,1)');
            $insert->execute([$name, $ra, password_hash($password, PASSWORD_DEFAULT), $email !== '' ? $email : null, $role]);
            $newId = (int)$pdo->lastInsertId();
            $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
            $state = $stateRow ? json_decode((string)$stateRow['data_json'], true) : ['users' => [], 'books' => [], 'reservations' => [], 'notifications' => []];
            if (!is_array($state)) { $pdo->rollBack(); answer(['error' => 'O estado salvo no banco está corrompido.'], 500); }
            $state['users'] = is_array($state['users'] ?? null) ? $state['users'] : [];
            $state['users'][] = ['id' => 'mysql-user-' . $newId, 'name' => $name, 'ra' => $ra, 'role' => $role, 'email' => $email, 'active' => true];
            validateStateCollections($state);
            $save = $pdo->prepare('INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)');
            $save->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
            $pdo->commit();
            answer(['success' => true, 'stateUserId' => 'mysql-user-' . $newId]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'admin_user_verify' && $method === 'POST') {
        requireAdmin($pdo);
        requireMutationProtection();
        loginRateLimit();
        $data = body();
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $password = (string)($data['password'] ?? '');
        if ($password === '' || strlen($password) > 128) answer(['error' => 'RA ou senha inválidos.'], 422);
        $stmt = $pdo->prepare('SELECT * FROM usuarios WHERE ra=? LIMIT 1');
        $stmt->execute([$ra]);
        $target = $stmt->fetch();
        if (!$target || !(int)$target['ativo'] || !passwordMatches($password, (string)$target['senha_hash'])) {
            loginRateLimit('failure');
            answer(['error' => 'RA ou senha inválidos.'], 422);
        }
        loginRateLimit('success');
        if (!password_verify($password, (string)$target['senha_hash']) || password_needs_rehash((string)$target['senha_hash'], PASSWORD_DEFAULT)) {
            $pdo->prepare('UPDATE usuarios SET senha_hash=? WHERE id=?')->execute([password_hash($password, PASSWORD_DEFAULT), $target['id']]);
        }
        $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
        $state = $stateRow ? json_decode((string)$stateRow['data_json'], true) : [];
        $stateUserId = 'mysql-user-' . (int)$target['id'];
        if (is_array($state)) {
            foreach (($state['users'] ?? []) as $stateUser) if ((string)($stateUser['ra'] ?? '') === $ra) { $stateUserId = (string)($stateUser['id'] ?? $stateUserId); break; }
        }
        answer(['success' => true, 'stateUserId' => $stateUserId, 'user' => ['name' => $target['nome'], 'ra' => $target['ra'], 'role' => $target['tipo'], 'email' => $target['email'] ?? '', 'active' => true]]);
    }

    if ($action === 'admin_user_toggle' && $method === 'POST') {
        requireAdmin($pdo);
        requireMutationProtection();
        $data = body();
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $active = filter_var($data['active'] ?? null, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
        if ($active === null) answer(['error' => 'Status de usuário inválido.'], 422);

        $targetStmt = $pdo->prepare('SELECT id FROM usuarios WHERE ra=? LIMIT 1');
        $targetStmt->execute([$ra]);
        $targetId = $targetStmt->fetchColumn();
        if (!$targetId) answer(['error' => 'Usuário não encontrado.'], 404);
        if ((int)$targetId === (int)$_SESSION['user_id']) answer(['error' => 'A conta administrativa atual não pode ser bloqueada.'], 403);

        $pdo->beginTransaction();
        try {
            $pdo->prepare('UPDATE usuarios SET ativo=? WHERE id=?')->execute([$active ? 1 : 0, (int)$targetId]);
            $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
            if ($stateRow) {
                $state = json_decode((string)$stateRow['data_json'], true);
                if (!is_array($state)) { $pdo->rollBack(); answer(['error' => 'O estado salvo no banco está corrompido.'], 500); }
                foreach (($state['users'] ?? []) as &$stateUser) {
                    if ((string)($stateUser['ra'] ?? '') === $ra) $stateUser['active'] = (bool)$active;
                }
                unset($stateUser);
                validateStateCollections($state);
                $save = $pdo->prepare('INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)');
                $save->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
            }
            $pdo->commit();
            answer(['success' => true]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'admin_user_delete' && $method === 'POST') {
        requireAdmin($pdo);
        requireMutationProtection();
        $data = body();
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $targetStmt = $pdo->prepare('SELECT id FROM usuarios WHERE ra=? LIMIT 1');
        $targetStmt->execute([$ra]);
        $targetId = $targetStmt->fetchColumn();
        if (!$targetId) answer(['error' => 'Usuário não encontrado.'], 404);
        if ((int)$targetId === (int)$_SESSION['user_id']) answer(['error' => 'A conta administrativa atual não pode ser excluída.'], 403);

        $activeStmt = $pdo->prepare("SELECT COUNT(*) FROM reservas WHERE usuario_id=? AND status IN ('RESERVADO','AGUARDANDO','RETIRADO')");
        $activeStmt->execute([(int)$targetId]);
        if ((int)$activeStmt->fetchColumn() > 0) answer(['error' => 'Usuário possui movimentações ativas.'], 409);

        $pdo->beginTransaction();
        try {
            $pdo->prepare('UPDATE usuarios SET ativo=0 WHERE id=?')->execute([(int)$targetId]);
            $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
            if ($stateRow) {
                $state = json_decode((string)$stateRow['data_json'], true);
                if (!is_array($state)) { $pdo->rollBack(); answer(['error' => 'O estado salvo no banco está corrompido.'], 500); }
                $stateUserId = '';
                foreach (($state['users'] ?? []) as $stateUser) if ((string)($stateUser['ra'] ?? '') === $ra) $stateUserId = (string)($stateUser['id'] ?? '');
                if ($stateUserId !== '') {
                    $state['users'] = array_values(array_filter($state['users'] ?? [], fn(array $item): bool => (string)($item['ra'] ?? '') !== $ra));
                    $state['reservations'] = array_values(array_filter($state['reservations'] ?? [], fn(array $item): bool => (string)($item['userId'] ?? '') !== $stateUserId));
                    $state['notifications'] = array_values(array_filter($state['notifications'] ?? [], fn(array $item): bool => (string)($item['userId'] ?? '') !== $stateUserId));
                }
                validateStateCollections($state);
                $save = $pdo->prepare('INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)');
                $save->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
            }
            $pdo->commit();
            answer(['success' => true]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'state' && $method === 'GET') {
        $current = requireUser($pdo);
        $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
        $state = $row ? json_decode($row['data_json'], true) : null;
        answer(['db' => is_array($state) ? sanitizeState($state, $current) : null]);
    }

    if ($action === 'save_state' && $method === 'POST') {
        $currentUser = requireUser($pdo);
        requireMutationProtection();
        $payload = body();
        $requested = $payload['db'] ?? $payload;
        if (!is_array($requested) || !is_array($requested['users'] ?? null) || !is_array($requested['books'] ?? null) || !is_array($requested['reservations'] ?? null) || !is_array($requested['notifications'] ?? null)) answer(['error' => 'Estrutura de dados inválida.'], 422);
        validateStateCollections($requested);

        $pdo->beginTransaction();
        try {
            $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
            $current = $row ? json_decode((string)$row['data_json'], true) : ['users' => [], 'books' => [], 'reservations' => [], 'notifications' => []];
            if (!is_array($current)) { $pdo->rollBack(); answer(['error' => 'O estado salvo no banco está corrompido.'], 500); }
            validateStateCollections($current);

            if ($currentUser['tipo'] !== 'ADM') {
                $stateUserId = '';
                foreach ($current['users'] as $item) if ((string)$item['ra'] === (string)$currentUser['ra']) $stateUserId = (string)$item['id'];
                if ($stateUserId === '') {
                    $pdo->rollBack();
                    answer(['error' => 'O usuário autenticado não está sincronizado com o estado do sistema.'], 409);
                }
                validateStudentChanges($current, $requested, $stateUserId);
                $mergeOwned = static function (array $original, array $incoming, string $ownerId): array {
                    $map = [];
                    foreach ($original as $item) $map[(string)$item['id']] = $item;
                    foreach ($incoming as $item) if ((string)$item['userId'] === $ownerId) $map[(string)$item['id']] = $item;
                    return array_values($map);
                };
                $requested['users'] = $current['users'];
                $requested['books'] = $current['books'];
                $requested['librarySchedule'] = $current['librarySchedule'];
                $requested['reservations'] = $mergeOwned($current['reservations'], $requested['reservations'], $stateUserId);
                $requested['notifications'] = $mergeOwned($current['notifications'], $requested['notifications'], $stateUserId);
            } else {
                $currentAdminStateId = '';
                foreach ($current['users'] as $item) if ((string)$item['ra'] === (string)$currentUser['ra']) $currentAdminStateId = (string)$item['id'];
                $requestedAdminStateId = '';
                foreach ($requested['users'] as $item) if ((string)$item['ra'] === (string)$currentUser['ra']) $requestedAdminStateId = (string)$item['id'];
                if ($currentAdminStateId === '' || $requestedAdminStateId !== $currentAdminStateId) {
                    $pdo->rollBack();
                    answer(['error' => 'A conta administrativa atual não pode ser removida.'], 403);
                }
                foreach ($requested['users'] as &$item) {
                    if ((string)$item['ra'] === (string)$currentUser['ra']) { $item['role'] = 'ADM'; $item['active'] = true; }
                }
                unset($item);
                syncKnownUsers($pdo, $requested['users'], $currentUser);
            }

            $stmt = $pdo->prepare('INSERT INTO app_state (id,data_json) VALUES (1,?) ON DUPLICATE KEY UPDATE data_json=VALUES(data_json)');
            $stmt->execute([json_encode($requested, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
            $pdo->commit();
            answer(['success' => true]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'books' && $method === 'GET') {
        $limit = min(1000, max(1, (int)($_GET['limit'] ?? 100)));
        $offset = max(0, (int)($_GET['offset'] ?? 0));
        // LIMIT/OFFSET já foram convertidos para inteiros e limitados acima.
        // Interpolá-los evita o crash observado no MariaDB/XAMPP ao preparar
        // esta consulta com placeholders nativos.
        $sql = sprintf('SELECT id,titulo,autor_nome,autor_sobrenome,editora,assunto,numero_tombo,isbn,ano_publicacao,paginas,descricao,quantidade_exemplares,capa_url,capa_blob FROM livros ORDER BY titulo LIMIT %d OFFSET %d', $limit, $offset);
        $stmt = $pdo->query($sql);
        $books = [];
        foreach ($stmt->fetchAll() as $book) $books[] = ['id' => (int)$book['id'], 'title' => $book['titulo'], 'authorFirst' => $book['autor_nome'], 'authorLast' => $book['autor_sobrenome'], 'author' => trim($book['autor_sobrenome'] . ', ' . $book['autor_nome'], ', '), 'publisher' => $book['editora'], 'subject' => $book['assunto'], 'genre' => $book['assunto'], 'registrationNumber' => $book['numero_tombo'] ?? '', 'code' => $book['numero_tombo'] ?? '', 'year' => (int)($book['ano_publicacao'] ?? 0), 'pages' => (int)($book['paginas'] ?? 0), 'total' => (int)$book['quantidade_exemplares'], 'description' => $book['descricao'] ?? '', 'cover' => !empty($book['capa_blob']) ? 'php/capa.php?id=' . (int)$book['id'] : safeCover($book['capa_url'] ?? null)];
        answer(['books' => $books]);
    }

    answer(['error' => 'Ação não encontrada.'], 404);
} catch (Throwable $error) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('TecHUB API error: ' . $error->getMessage());
    answer(['error' => 'Erro interno do servidor.'], 500);
}
