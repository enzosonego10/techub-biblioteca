<?php
declare(strict_types=1);

require_once __DIR__ . '/auth_helpers.php';
require_once __DIR__ . '/mailer.php';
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
    require __DIR__ . '/seguranca.php';
} catch (Throwable $error) {
    error_log('TecHUB database connection error: ' . $error->getMessage());
    answer(['error' => 'Serviço temporariamente indisponível.'], 503);
}

const MAX_JSON_BODY_BYTES = 4 * 1024 * 1024;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_ATTEMPT_WINDOW = 15 * 60;
const VERIFICATION_CODE_MINUTES = 10;
const VERIFICATION_ATTEMPT_LIMIT = 5;
const RECOVERY_TOKEN_MINUTES = 5;

function body(): array {
    $contentLength = filter_input(INPUT_SERVER, 'CONTENT_LENGTH', FILTER_VALIDATE_INT);
    if ($contentLength !== false && $contentLength !== null && $contentLength > MAX_JSON_BODY_BYTES) {
        answer(['error' => 'Requisição muito grande.'], 413);
    }

    $contentType = strtolower(trim((string)($_SERVER['CONTENT_TYPE'] ?? '')));
    if (!str_starts_with($contentType, 'application/json')) answer(['error' => 'Envie a requisição como JSON.'], 415);

    $raw = file_get_contents('php://input');
    if ($raw !== false && strlen($raw) > MAX_JSON_BODY_BYTES) answer(['error' => 'Requisição muito grande.'], 413);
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
    $fetchSite = strtolower((string)($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
    if ($fetchSite === 'cross-site') answer(['error' => 'Origem da requisição não permitida.'], 403);
    $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '') return;
    $originParts = parse_url($origin);
    $originScheme = strtolower((string)($originParts['scheme'] ?? ''));
    $requestHost = (string)($_SERVER['HTTP_HOST'] ?? '');
    $originHost = isset($originParts['host']) ? (string)$originParts['host'] : '';
    $originPort = isset($originParts['port']) ? ':' . (int)$originParts['port'] : '';
    $hostWithoutPort = preg_replace('/:\d+$/', '', $requestHost) ?: $requestHost;
    $forwardedProto = strtolower(trim(explode(',', (string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''))[0] ?? ''));
    $requestScheme = ((!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') || $forwardedProto === 'https') ? 'https' : 'http';
    if ($originHost === '' || !hash_equals($requestScheme, $originScheme) || strcasecmp($originHost, $hostWithoutPort) !== 0 || ($originPort !== '' && !str_ends_with($requestHost, $originPort))) {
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
        if ($binary === false || strlen($binary) > MAX_COVER_BYTES) answer(['error' => 'A capa deve ser uma imagem válida de até 2 MB.'], 422);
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

function fixedWindowRateLimit(string $bucket, int $limit, int $window, bool $increment = false, bool $reset = false): void {
    global $pdo;
    $key = hash('sha256', $bucket);
    $now = time();
    $pdo->beginTransaction();
    try {
        $sql = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql'
            ? 'INSERT INTO rate_limits (bucket,since_at,attempts) VALUES (?,?,0) ON CONFLICT (bucket) DO NOTHING'
            : 'INSERT IGNORE INTO rate_limits (bucket,since_at,attempts) VALUES (?,?,0)';
        $pdo->prepare($sql)->execute([$key, $now]);
        $stmt = $pdo->prepare('SELECT since_at,attempts FROM rate_limits WHERE bucket=? FOR UPDATE');
        $stmt->execute([$key]);
        $state = $stmt->fetch();
        if ($reset || (int)$state['since_at'] + $window <= $now) $state = ['since_at' => $now, 'attempts' => 0];
        if ((int)$state['attempts'] >= $limit) {
            $pdo->commit();
            header('Retry-After: ' . max(1, (int)$state['since_at'] + $window - $now));
            answer(['error' => 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'], 429);
        }
        if ($increment) $state['attempts']++;
        $pdo->prepare('UPDATE rate_limits SET since_at=?,attempts=? WHERE bucket=?')->execute([$state['since_at'], $state['attempts'], $key]);
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function loginRateLimit(string $event, string $account): void {
    // O login é um caminho quente: verifica/resetar os dois buckets em uma
    // única transação para evitar várias viagens até o Neon.
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    global $pdo;
    $keys = [
        hash('sha256', 'login-ip|' . $ip),
        hash('sha256', 'login-account|' . strtolower($account)),
    ];
    $now = time();
    $pdo->beginTransaction();
    try {
        if ($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql') {
            $insert = 'INSERT INTO rate_limits (bucket,since_at,attempts) VALUES (?, ?, 0), (?, ?, 0) ON CONFLICT (bucket) DO NOTHING';
        } else {
            $insert = 'INSERT IGNORE INTO rate_limits (bucket,since_at,attempts) VALUES (?, ?, 0), (?, ?, 0)';
        }
        $pdo->prepare($insert)->execute([$keys[0], $now, $keys[1], $now]);
        $stmt = $pdo->prepare('SELECT bucket,since_at,attempts FROM rate_limits WHERE bucket IN (?,?) FOR UPDATE');
        $stmt->execute($keys);
        $states = [];
        while ($row = $stmt->fetch()) $states[(string)$row['bucket']] = ['since_at' => (int)$row['since_at'], 'attempts' => (int)$row['attempts']];
        foreach ($keys as $key) if (!isset($states[$key])) $states[$key] = ['since_at' => $now, 'attempts' => 0];

        $retryAfter = 0;
        foreach ($keys as $key) {
            if ($states[$key]['since_at'] + LOGIN_ATTEMPT_WINDOW <= $now) $states[$key] = ['since_at' => $now, 'attempts' => 0];
            if ($states[$key]['attempts'] >= LOGIN_ATTEMPT_LIMIT) {
                $retryAfter = max($retryAfter, $states[$key]['since_at'] + LOGIN_ATTEMPT_WINDOW - $now);
            }
        }
        if ($retryAfter > 0) {
            $pdo->commit();
            header('Retry-After: ' . max(1, $retryAfter));
            answer(['error' => 'Muitas tentativas. Aguarde alguns minutos e tente novamente.'], 429);
        }
        if ($event === 'failure') {
            foreach ($keys as $key) $states[$key]['attempts']++;
        } elseif ($event === 'success') {
            foreach ($keys as $key) $states[$key]['attempts'] = 0;
        }
        $update = $pdo->prepare('UPDATE rate_limits SET since_at=?,attempts=? WHERE bucket=?');
        foreach ($keys as $key) $update->execute([$states[$key]['since_at'], $states[$key]['attempts'], $key]);
        $pdo->commit();
    } catch (Throwable $error) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $error;
    }
}

function registrationRequestRateLimit(string $email): void {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    fixedWindowRateLimit('register-ip|' . $ip, 4, 15 * 60, true);
    fixedWindowRateLimit('register-email|' . strtolower($email), 3, 15 * 60, true);
}

function verificationRateLimit(string $verificationId): void {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    fixedWindowRateLimit('verify-ip|' . $ip, 12, 15 * 60, true);
    fixedWindowRateLimit('verify-id|' . $verificationId, 6, 15 * 60, true);
}

function recoveryRequestRateLimit(string $email): void {
    $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    fixedWindowRateLimit('recovery-ip|' . $ip, 5, 5 * 60, true);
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

function stateIdList(mixed $value, string $field, int $max = 500): array {
    if ($value === null) return [];
    if (!is_array($value) || count($value) > $max) answer(["error" => "Lista {$field} inválida."], 422);
    $result = [];
    foreach ($value as $entry) {
        $id = stateIdentifier($entry, "na lista {$field}");
        $key = (string)$id;
        if (!in_array($key, $result, true)) $result[] = $key;
    }
    return $result;
}

function stateActivityEvents(mixed $value, string $field, int $max = 1000): array {
    if ($value === null) return [];
    if (!is_array($value) || count($value) > $max) answer(["error" => "Histórico {$field} inválido."], 422);
    $result = [];
    foreach ($value as $entry) {
        if (!is_array($entry)) answer(["error" => "Evento {$field} inválido."], 422);
        $result[] = [
            'bookId' => (string)stateIdentifier($entry['bookId'] ?? '', "do evento {$field}"),
            'at' => stateValue($entry['at'] ?? '', "data do evento {$field}", 50),
        ];
    }
    return array_slice($result, -$max);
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
        if (array_key_exists('teacherRequestStatus', $item)) {
            $item['teacherRequestStatus'] = (string)$item['teacherRequestStatus'];
            if (!in_array($item['teacherRequestStatus'], ['PENDENTE', 'APROVADA', 'RECUSADA'], true)) answer(['error' => 'Status de solicitação de professor inválido.'], 422);
        }
        $item['active'] = !empty($item['active']);
        $item['favoriteBookIds'] = stateIdList($item['favoriteBookIds'] ?? null, 'livros favoritos');
        $item['favoriteBookEvents'] = stateActivityEvents($item['favoriteBookEvents'] ?? null, 'favoritos');
        $item['viewedBookIds'] = stateIdList($item['viewedBookIds'] ?? null, 'livros visualizados');
        $item['viewedBookEvents'] = stateActivityEvents($item['viewedBookEvents'] ?? null, 'visualizações');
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
    $stmt = $pdo->prepare("SELECT u.id,u.nome,u.ra,u.email,u.cpf,u.tipo,u.ativo,u.sessao_versao,u.criado_em,u.turma,u.bio,u.livro_favorito_ref,u.tema_perfil,
        (SELECT sp.status FROM solicitacoes_professores sp WHERE sp.usuario_id=u.id ORDER BY sp.solicitado_em DESC,sp.id DESC LIMIT 1) AS solicitacao_professor_status
        FROM usuarios u WHERE u.id=? AND u.ativo=1 LIMIT 1");
    $stmt->execute([(int)$_SESSION['user_id']]);
    $current = $stmt->fetch() ?: null;
    if (!$current) return null;
    if (isset($_SESSION['session_version']) && (int)$_SESSION['session_version'] !== (int)$current['sessao_versao']) {
        unset($_SESSION['user_id'], $_SESSION['session_version']);
        rotateCsrfToken();
        return null;
    }
    $_SESSION['session_version'] = (int)$current['sessao_versao'];
    return $current;
}

function requireUser(PDO $pdo): array {
    $current = user($pdo);
    if (!$current) answer(['error' => 'Não autenticado.'], 401);
    return $current;
}

function requireAdmin(PDO $pdo): array {
    $current = requireUser($pdo);
    if (($current['tipo'] ?? '') !== 'ADM') answer(['error' => 'Acesso restrito à administração.'], 403);
    return $current;
}

function safeUser(array $value): array {
    return [
        'id' => (int)($value['id'] ?? 0),
        'nome' => (string)($value['nome'] ?? $value['name'] ?? ''),
        'ra' => (string)($value['ra'] ?? ''),
        'email' => (string)($value['email'] ?? ''),
        'tipo' => (string)($value['tipo'] ?? $value['role'] ?? 'ALUNO'),
        'ativo' => (int)!empty($value['ativo'] ?? $value['active'] ?? true),
        'criado_em' => $value['criado_em'] ?? null,
        'name' => (string)($value['nome'] ?? $value['name'] ?? ''),
        'role' => (string)($value['tipo'] ?? $value['role'] ?? 'ALUNO'),
        'active' => (bool)($value['ativo'] ?? $value['active'] ?? true),
        'classroom' => (string)($value['turma'] ?? $value['classroom'] ?? ''),
        'bio' => (string)($value['bio'] ?? ''),
        'favoriteBookId' => ($value['livro_favorito_ref'] ?? $value['favoriteBookId'] ?? null) !== null ? (string)($value['livro_favorito_ref'] ?? $value['favoriteBookId']) : null,
        'profileTheme' => (string)($value['tema_perfil'] ?? $value['profileTheme'] ?? 'blue'),
        'cpf' => (string)($value['cpf'] ?? ''),
        'createdAt' => $value['criado_em'] ?? $value['createdAt'] ?? null,
        'teacherRequestStatus' => isset($value['solicitacao_professor_status']) && $value['solicitacao_professor_status'] !== null
            ? (string)$value['solicitacao_professor_status']
            : (isset($value['teacherRequestStatus']) ? (string)$value['teacherRequestStatus'] : null),
    ];
}

function registrationFields(array $data): array {
    $name = boundedText($data['name'] ?? '', 180, 'nome', true);
    $ra = boundedText($data['ra'] ?? '', 5, 'RA', true);
    $password = is_string($data['password'] ?? null) ? $data['password'] : '';
    $email = normalizeEmailAddress(boundedText($data['email'] ?? '', 180, 'e-mail', true));
    $role = (string)($data['role'] ?? '');
    $classroom = boundedText($data['classroom'] ?? '', 10, 'turma', true);
    $classrooms = ['1MTEC', '1EMIF', '2MTEC', '2EMIF', '3MTEC', '3EMIF'];

    if (strlen($name) < 3 || preg_match('/[\x00-\x1F\x7F]/u', $name)) answer(['error' => 'Informe um nome válido.'], 422);
    if (!validRa($ra)) answer(['error' => 'O RA deve ter exatamente 5 dígitos.'], 422);
    if (!in_array($role, ['ALUNO', 'PROFESSOR'], true)) answer(['error' => 'O cadastro público aceita apenas aluno ou professor.'], 422);
    if (!in_array($classroom, $classrooms, true)) answer(['error' => 'Selecione uma turma válida.'], 422);
    $emailError = institutionalEmailError($email, $role);
    if ($emailError !== null) answer(['error' => $emailError], 422);
    $rmError = rmFormatError($password);
    if ($rmError !== null) answer(['error' => $rmError], 422);

    return [$name, $ra, $password, $email, $role, $classroom];
}

function appendStateUser(PDO $pdo, int $userId, string $name, string $ra, string $role, string $email, ?string $teacherRequestStatus = null, ?string $classroom = null): void {
    $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
    $state = $stateRow ? json_decode((string)$stateRow['data_json'], true) : ['users' => [], 'books' => [], 'reservations' => [], 'notifications' => []];
    if (!is_array($state)) throw new RuntimeException('O estado salvo no banco está corrompido.');
    $state['users'] = is_array($state['users'] ?? null) ? $state['users'] : [];
    $newStateUser = ['id' => 'mysql-user-' . $userId, 'name' => $name, 'ra' => $ra, 'role' => $role, 'email' => $email, 'active' => true];
    if ($classroom !== null && $classroom !== '') $newStateUser['classroom'] = $classroom;
    if ($teacherRequestStatus !== null) $newStateUser['teacherRequestStatus'] = $teacherRequestStatus;
    $state['users'][] = $newStateUser;
    validateStateCollections($state);
    $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    $save = $pdo->prepare(stateUpsertSql());
    $save->execute([$json]);
}

function teacherRequests(PDO $pdo): array {
    $stmt = $pdo->query("SELECT sp.id,sp.usuario_id,sp.nome,sp.email,sp.status,sp.solicitado_em,sp.decidido_em,sp.decidido_por,
        u.tipo AS tipo_atual,u.ativo FROM solicitacoes_professores sp JOIN usuarios u ON u.id=sp.usuario_id
        ORDER BY sp.solicitado_em DESC,sp.id DESC");
    return array_map(static fn(array $row): array => [
        'id' => (int)$row['id'],
        'userId' => (int)$row['usuario_id'],
        'name' => (string)$row['nome'],
        'email' => (string)$row['email'],
        'status' => (string)$row['status'],
        'requestedAt' => $row['solicitado_em'] ?? null,
        'decidedAt' => $row['decidido_em'] ?? null,
        'currentRole' => (string)($row['tipo_atual'] ?? 'ALUNO'),
        'active' => (bool)($row['ativo'] ?? true),
    ], $stmt->fetchAll());
}

function updateTeacherRequestState(PDO $pdo, int $userId, string $role, string $status): void {
    $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
    if (!$row) return;
    $state = json_decode((string)$row['data_json'], true);
    if (!is_array($state)) throw new RuntimeException('O estado salvo no banco está corrompido.');
    foreach ($state['users'] ?? [] as &$stateUser) {
        if ((string)($stateUser['id'] ?? '') !== 'mysql-user-' . $userId) continue;
        $stateUser['role'] = $role;
        $stateUser['teacherRequestStatus'] = $status;
    }
    unset($stateUser);
    validateStateCollections($state);
    $pdo->prepare(stateUpsertSql())->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
}

function updateStudentActivity(PDO $pdo, array $current, string $mode, ?string $bookId = null, ?array $favoriteIds = null, bool $syncFeatured = false, mixed $featuredFavoriteId = null): array {
    $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
    if (!$row) answer(['error' => 'Estado da biblioteca indisponível.'], 503);
    $state = json_decode((string)$row['data_json'], true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($state)) answer(['error' => 'O estado salvo no banco está corrompido.'], 500);
    $books = is_array($state['books'] ?? null) ? $state['books'] : [];
    $bookIds = [];
    foreach ($books as $book) if (is_array($book) && isset($book['id'])) $bookIds[(string)$book['id']] = true;
    $stateUserIndex = null;
    foreach (($state['users'] ?? []) as $index => $stateUser) {
        if (is_array($stateUser) && ((string)($stateUser['ra'] ?? '') === (string)$current['ra'] || (string)($stateUser['id'] ?? '') === 'mysql-user-' . (int)$current['id'])) {
            $stateUserIndex = $index;
            break;
        }
    }
    if ($stateUserIndex === null) answer(['error' => 'Usuário não sincronizado com o estado da biblioteca.'], 409);
    $stateUser = $state['users'][$stateUserIndex];
    if ($mode === 'favorites') {
        $ids = stateIdList($favoriteIds ?? [], 'livros favoritos');
        foreach ($ids as $id) if (!isset($bookIds[$id])) answer(['error' => 'Um dos livros favoritos não está disponível.'], 422);
        $featured = null;
        if ($syncFeatured && $featuredFavoriteId !== null && $featuredFavoriteId !== '') {
            $featured = (string)stateIdentifier($featuredFavoriteId, 'favorito destacado');
            if (!in_array($featured, $ids, true)) answer(['error' => 'O favorito destacado precisa estar na lista de favoritos.'], 422);
        }
        $events = stateActivityEvents($stateUser['favoriteBookEvents'] ?? null, 'favoritos');
        $known = array_fill_keys(array_map(static fn(array $item): string => (string)$item['bookId'], $events), true);
        $now = gmdate('c');
        foreach ($ids as $id) if (!isset($known[$id])) { $events[] = ['bookId' => $id, 'at' => $now]; $known[$id] = true; }
        $stateUser['favoriteBookIds'] = $ids;
        $stateUser['favoriteBookEvents'] = array_slice($events, -1000);
        if ($syncFeatured) $pdo->prepare('UPDATE usuarios SET livro_favorito_ref=? WHERE id=?')->execute([$featured, (int)$current['id']]);
        $result = ['favoriteBookIds' => $ids, 'favoriteBookEvents' => $stateUser['favoriteBookEvents']];
    } elseif ($mode === 'view') {
        $id = (string)stateIdentifier($bookId ?? '', 'visualizado');
        if (!isset($bookIds[$id])) answer(['error' => 'Livro não encontrado.'], 404);
        $ids = stateIdList($stateUser['viewedBookIds'] ?? null, 'livros visualizados');
        $events = stateActivityEvents($stateUser['viewedBookEvents'] ?? null, 'visualizações');
        if (!in_array($id, $ids, true)) {
            $ids[] = $id;
            $events[] = ['bookId' => $id, 'at' => gmdate('c')];
        }
        $stateUser['viewedBookIds'] = array_slice($ids, -500);
        $stateUser['viewedBookEvents'] = array_slice($events, -1000);
        $result = ['viewedBookIds' => $stateUser['viewedBookIds'], 'viewedBookEvents' => $stateUser['viewedBookEvents']];
    } else {
        answer(['error' => 'Atividade inválida.'], 422);
    }
    $state['users'][$stateUserIndex] = $stateUser;
    validateStateCollections($state);
    $pdo->prepare(stateUpsertSql())->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
    return $result;
}

function startAuthenticatedSession(array $current): string {
    session_regenerate_id(true);
    $_SESSION['user_id'] = (int)$current['id'];
    $_SESSION['session_version'] = (int)($current['sessao_versao'] ?? 1);
    $_SESSION['created_at'] = time();
    $_SESSION['last_activity'] = time();
    $_SESSION['last_regeneration'] = time();
    return rotateCsrfToken();
}

function lockedRecovery(PDO $pdo, string $recoveryId, string $token): ?array {
    if (!preg_match('/^[a-f0-9]{64}$/D', $recoveryId) || !preg_match('/^[a-f0-9]{64}$/D', $token)) return null;
    $stmt = $pdo->prepare('SELECT r.id AS recovery_id,r.token_hash,r.token_expira_em,u.id,u.nome,u.ra,u.email,u.tipo,u.ativo,u.sessao_versao,u.criado_em,u.turma,u.bio,u.livro_favorito_ref,u.tema_perfil FROM recuperacoes_senha r JOIN usuarios u ON u.id=r.usuario_id WHERE r.id=? AND r.confirmado_em IS NOT NULL AND u.ativo=1 FOR UPDATE');
    $stmt->execute([$recoveryId]);
    $row = $stmt->fetch();
    if (!$row || empty($row['token_hash']) || strtotime((string)$row['token_expira_em']) < time()) return null;
    return hash_equals((string)$row['token_hash'], hash('sha256', $token)) ? $row : null;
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
    $profile = safeUser($currentUser);
    foreach ($state['users'] as &$stateUser) {
        if ((string)($stateUser['ra'] ?? '') !== (string)$currentUser['ra']) continue;
        $stateUser['classroom'] = $profile['classroom'];
        $stateUser['bio'] = $profile['bio'];
        $stateUser['favoriteBookId'] = $profile['favoriteBookId'];
        $stateUser['profileTheme'] = $profile['profileTheme'];
        if ($profile['teacherRequestStatus'] !== null) $stateUser['teacherRequestStatus'] = $profile['teacherRequestStatus'];
        else unset($stateUser['teacherRequestStatus']);
    }
    unset($stateUser);
    return $state;
}

function validateStudentChanges(array $current, array &$incoming, string $ownerId): void {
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
            if ($onlyCancellation) $incoming['reservations'][array_search($item, $incoming['reservations'], true)]['cancelledAt'] = gmdate('c');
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
        foreach ($incoming['reservations'] as &$incomingReservation) {
            if ((string)$incomingReservation['id'] !== $key) continue;
            $incomingReservation['reservedAt'] = gmdate('c');
            foreach (['pickupDate', 'dueDate', 'returnDate', 'promotedAt', 'cancelledAt'] as $dateField) unset($incomingReservation[$dateField]);
            break;
        }
        unset($incomingReservation);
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
    $action = is_string($_GET['action'] ?? null) ? (string)$_GET['action'] : 'session';
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if (!in_array($method, ['GET', 'POST'], true)) {
        header('Allow: GET, POST');
        answer(['error' => 'Método não permitido.'], 405);
    }

    if ($action === 'session' && $method === 'GET') {
        $current = user($pdo);
        answer(['user' => $current ? safeUser($current) : null, 'csrfToken' => csrfToken()]);
    }

    if ($action === 'login' && $method === 'POST') {
        requireMutationProtection();
        $data = body();
        $ra = boundedText($data['ra'] ?? '', 30, 'RA', true);
        $password = (string)($data['password'] ?? '');
        if ($password === '' || strlen($password) > 128) answer(['error' => 'RA ou senha inválidos.'], 422);
        if (rmFormatError($password) !== null && preg_match('/^[A-Za-z0-9]{9}$/D', $password) !== 1) answer(['error' => rmFormatError($password)], 422);
        loginRateLimit('check', $ra);
        $stmt = $pdo->prepare('SELECT * FROM usuarios WHERE ra=? LIMIT 1');
        $stmt->execute([$ra]);
        $current = $stmt->fetch();
        $storedHash = (string)($current['senha_hash'] ?? '');
        $passwordMatches = false;
        $passwordNeedsMigration = false;
        if ($current && (int)$current['ativo'] && $storedHash !== '') {
            $passwordMatches = password_verify($password, $storedHash);
            if (!$passwordMatches && strlen($storedHash) === 64) {
                $passwordMatches = hash_equals(strtolower($storedHash), hash('sha256', $password));
                $passwordNeedsMigration = $passwordMatches;
            }
        }
        if (!$current || !(int)$current['ativo'] || !$passwordMatches) {
            if (!$current) password_verify($password, '$2y$10$wHjmCzWqt0eSxEJjBk5gx.9L3ctPXjhfW7clwEvLQBe8pBFgN09XK');
            loginRateLimit('failure', $ra);
            answer(['error' => 'RA ou senha inválidos.'], 401);
        }
        loginRateLimit('success', $ra);
        if ($passwordNeedsMigration || password_needs_rehash($storedHash, PASSWORD_DEFAULT)) {
            $pdo->prepare('UPDATE usuarios SET senha_hash=? WHERE id=?')->execute([strongPasswordHash($password), $current['id']]);
        }
        answer(['user' => safeUser($current), 'csrfToken' => startAuthenticatedSession($current), 'legacyRm' => !validRm($password)]);
    }

    if ($action === 'profile_update' && $method === 'POST') {
        $current = requireUser($pdo);
        requireMutationProtection();
        if ((string)$current['tipo'] !== 'ALUNO') answer(['error' => 'O perfil de leitura está disponível apenas para alunos.'], 403);
        fixedWindowRateLimit('profile-update|' . (int)$current['id'], 30, 60 * 60, true);

        $data = body();
        $currentClassroom = trim((string)($current['turma'] ?? ''));
        if (array_key_exists('classroom', $data)) {
            $requestedClassroom = boundedText($data['classroom'], 10, 'turma');
            if ($requestedClassroom !== $currentClassroom) answer(['error' => 'A turma só pode ser alterada pela administração.'], 403);
        }
        $classroom = $currentClassroom !== '' ? $currentClassroom : null;
        $bio = boundedText($data['bio'] ?? '', 240, 'descrição do perfil');
        $theme = boundedText($data['profileTheme'] ?? 'blue', 20, 'tema do perfil', true);
        $classrooms = ['1MTEC', '1EMIF', '2MTEC', '2EMIF', '3MTEC', '3EMIF'];
        $themes = ['blue', 'violet', 'orange', 'green', 'rose', 'cyan'];
        if ($classroom !== null && !in_array($classroom, $classrooms, true)) answer(['error' => 'A turma cadastrada é inválida.'], 500);
        if (!in_array($theme, $themes, true)) answer(['error' => 'Selecione um tema de perfil válido.'], 422);
        if (preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', $bio)) answer(['error' => 'A descrição contém caracteres inválidos.'], 422);

        $favoriteBookId = null;
        $favoriteRaw = $data['favoriteBookId'] ?? null;
        if ($favoriteRaw !== null && $favoriteRaw !== '') {
            $favoriteBookId = stateIdentifier($favoriteRaw, 'do livro favorito');
            $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
            $state = $stateRow ? json_decode((string)$stateRow['data_json'], true) : null;
            $bookExists = false;
            foreach (($state['books'] ?? []) as $book) {
                if (is_array($book) && (string)($book['id'] ?? '') === (string)$favoriteBookId) { $bookExists = true; break; }
            }
            if (!$bookExists) answer(['error' => 'O livro favorito selecionado não está disponível.'], 422);
        }

        $stmt = $pdo->prepare('UPDATE usuarios SET turma=?,bio=?,livro_favorito_ref=?,tema_perfil=? WHERE id=?');
        $stmt->execute([$classroom, $bio, $favoriteBookId !== null ? (string)$favoriteBookId : null, $theme, (int)$current['id']]);
        $updated = user($pdo);
        answer(['success' => true, 'user' => safeUser($updated ?? $current)]);
    }

    if ($action === 'favorites_update' && $method === 'POST') {
        $current = requireUser($pdo);
        requireMutationProtection();
        if ((string)$current['tipo'] !== 'ALUNO') answer(['error' => 'Somente alunos podem registrar favoritos.'], 403);
        fixedWindowRateLimit('favorites-update|' . (int)$current['id'], 60, 60 * 60, true);
        $data = body();
        $favoriteIds = $data['favoriteBookIds'] ?? null;
        if (!is_array($favoriteIds)) answer(['error' => 'A lista de favoritos é inválida.'], 422);
        $syncFeatured = array_key_exists('favoriteBookId', $data);
        $featuredFavoriteId = $data['favoriteBookId'] ?? null;
        $pdo->beginTransaction();
        try {
            $result = updateStudentActivity($pdo, $current, 'favorites', null, $favoriteIds, $syncFeatured, $featuredFavoriteId);
            $pdo->commit();
            answer(['success' => true] + $result);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'activity_book_view' && $method === 'POST') {
        $current = requireUser($pdo);
        requireMutationProtection();
        if ((string)$current['tipo'] !== 'ALUNO') answer(['error' => 'Somente alunos podem registrar atividade de leitura.'], 403);
        fixedWindowRateLimit('book-view|' . (int)$current['id'], 300, 60 * 60, true);
        $data = body();
        $bookId = (string)($data['bookId'] ?? '');
        $pdo->beginTransaction();
        try {
            $result = updateStudentActivity($pdo, $current, 'view', $bookId);
            $pdo->commit();
            answer(['success' => true] + $result);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'logout' && $method === 'POST') {
        requireMutationProtection();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(session_name(), '', [
                'expires' => time() - 42000,
                'path' => $params['path'],
                'domain' => $params['domain'] ?? '',
                'secure' => (bool)$params['secure'],
                'httponly' => (bool)$params['httponly'],
                'samesite' => $params['samesite'] ?? 'Lax',
            ]);
        }
        session_destroy();
        answer(['success' => true]);
    }

    if (in_array($action, ['register_request_code', 'register_verify'], true) && $method === 'POST') {
        answer(['error' => 'O código por e-mail é usado somente na recuperação de acesso. Atualize a página.'], 410);
    }

    if ($action === 'register' && $method === 'POST') {
        requireMutationProtection();
        $data = body();
        [$name, $ra, $password, $email, $role, $classroom] = registrationFields($data);
        registrationRequestRateLimit($email);
        $pdo->beginTransaction();
        try {
            $exists = $pdo->prepare('SELECT id FROM usuarios WHERE ra=? OR LOWER(email)=? LIMIT 1');
            $exists->execute([$ra, $email]);
            if ($exists->fetchColumn()) { $pdo->rollBack(); answer(['error' => 'Não foi possível cadastrar com esse RA ou e-mail.'], 409); }
            // O cadastro público nunca concede PROFESSOR. A seleção desse
            // perfil cria somente uma solicitação, que será decidida pela ADM.
            $persistedRole = 'ALUNO';
            $insert = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,email_verificado_em,turma,tipo,ativo) VALUES (?,?,?,?,NULL,?,?,1)');
            $insert->execute([$name, $ra, strongPasswordHash($password), $email, $classroom, $persistedRole]);
            $userId = (int)($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql' ? $pdo->query('SELECT LASTVAL()')->fetchColumn() : $pdo->lastInsertId());
            $requestStatus = $role === 'PROFESSOR' ? 'PENDENTE' : null;
            appendStateUser($pdo, $userId, $name, $ra, $persistedRole, $email, $requestStatus, $classroom);
            if ($requestStatus !== null) {
                $request = $pdo->prepare('INSERT INTO solicitacoes_professores (usuario_id,nome,email,status) VALUES (?,?,?,?)');
                $request->execute([$userId, $name, $email, $requestStatus]);
            }
            $pdo->commit();
            answer(['success' => true, 'role' => $persistedRole, 'classroom' => $classroom, 'teacherRequestStatus' => $requestStatus]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            if ($error instanceof PDOException && in_array($error->getCode(), ['23000', '23505'], true)) answer(['error' => 'Não foi possível cadastrar com esse RA ou e-mail.'], 409);
            throw $error;
        }
    }

    if ($action === 'password_recovery_reset' && $method === 'POST') {
        answer(['error' => 'A recuperação mantém o RM atual e autoriza apenas um login seguro.'], 410);
    }

    if ($action === 'password_recovery_request' && $method === 'POST') {
        requireMutationProtection();
        $data = body();
        $ra = boundedText($data['ra'] ?? '', 5, 'RA', true);
        $email = normalizeEmailAddress(boundedText($data['email'] ?? '', 180, 'e-mail', true));
        if (!validRa($ra) || filter_var($email, FILTER_VALIDATE_EMAIL) === false) answer(['error' => 'Informe RA e e-mail válidos.'], 422);
        recoveryRequestRateLimit($email);

        $pdo->exec('DELETE FROM recuperacoes_senha WHERE expira_em < NOW() OR (token_expira_em IS NOT NULL AND token_expira_em < NOW())');
        $userStmt = $pdo->prepare('SELECT id,nome,ra,email,tipo,ativo,sessao_versao,criado_em FROM usuarios WHERE ra=? AND ativo=1 LIMIT 1');
        $userStmt->execute([$ra]);
        $recoveryUser = $userStmt->fetch();
        $roleForEmail = ($recoveryUser['tipo'] ?? '') === 'ALUNO' ? 'ALUNO' : 'PROFESSOR';
        $eligible = $recoveryUser
            && in_array((string)$recoveryUser['tipo'], ['ALUNO', 'PROFESSOR', 'ADM'], true)
            && hash_equals(normalizeEmailAddress((string)($recoveryUser['email'] ?? '')), $email)
            && institutionalEmailError($email, $roleForEmail) === null;

        $recoveryId = bin2hex(random_bytes(32));
        $code = verificationCode();
        if ($eligible) {
            $pdo->beginTransaction();
            try {
                $pdo->prepare('DELETE FROM recuperacoes_senha WHERE usuario_id=?')->execute([(int)$recoveryUser['id']]);
                $insert = $pdo->prepare('INSERT INTO recuperacoes_senha (id,usuario_id,codigo_hash,tentativas,expira_em,solicitado_ip_hash) VALUES (?,?,?,0,?,?)');
                $insert->execute([$recoveryId, (int)$recoveryUser['id'], password_hash($code, PASSWORD_DEFAULT), date('Y-m-d H:i:s', time() + VERIFICATION_CODE_MINUTES * 60), hash('sha256', (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown'))]);
                $pdo->commit();
            } catch (Throwable $error) {
                if ($pdo->inTransaction()) $pdo->rollBack();
                throw $error;
            }

            try {
                sendVerificationCodeEmail($config, $email, (string)$recoveryUser['nome'], $code, VERIFICATION_CODE_MINUTES, 'recovery');
            } catch (Throwable $mailError) {
                $pdo->prepare('DELETE FROM recuperacoes_senha WHERE id=?')->execute([$recoveryId]);
                error_log('TecHUB recovery mail error: ' . $mailError->getMessage());
            }
        } else {
            // Mantém custo semelhante e uma resposta genérica para não revelar contas existentes.
            password_hash($code, PASSWORD_DEFAULT);
        }

        answer(['success' => true, 'recoveryId' => $recoveryId, 'maskedEmail' => maskEmailAddress($email), 'expiresIn' => VERIFICATION_CODE_MINUTES * 60]);
    }

    if ($action === 'password_recovery_verify' && $method === 'POST') {
        requireMutationProtection();
        $data = body();
        $recoveryId = boundedText($data['recoveryId'] ?? '', 64, 'identificador', true);
        $code = boundedText($data['code'] ?? '', 6, 'código', true);
        if (!preg_match('/^[a-f0-9]{64}$/D', $recoveryId) || !preg_match('/^\d{6}$/D', $code)) answer(['error' => 'Código inválido ou expirado.'], 422);
        verificationRateLimit('recovery|' . $recoveryId);

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT r.*,u.email,u.tipo FROM recuperacoes_senha r JOIN usuarios u ON u.id=r.usuario_id WHERE r.id=? AND u.ativo=1 FOR UPDATE');
            $stmt->execute([$recoveryId]);
            $recovery = $stmt->fetch();
            if (!$recovery || strtotime((string)$recovery['expira_em']) < time() || (int)$recovery['tentativas'] >= VERIFICATION_ATTEMPT_LIMIT || !password_verify($code, (string)$recovery['codigo_hash'])) {
                if ($recovery) {
                    $attempts = (int)$recovery['tentativas'] + 1;
                    if ($attempts >= VERIFICATION_ATTEMPT_LIMIT || strtotime((string)$recovery['expira_em']) < time()) $pdo->prepare('DELETE FROM recuperacoes_senha WHERE id=?')->execute([$recoveryId]);
                    else $pdo->prepare('UPDATE recuperacoes_senha SET tentativas=? WHERE id=?')->execute([$attempts, $recoveryId]);
                }
                $pdo->commit();
                answer(['error' => 'Código inválido ou expirado.'], 422);
            }

            $token = bin2hex(random_bytes(32));
            $pdo->prepare('UPDATE recuperacoes_senha SET codigo_hash=?,token_hash=?,confirmado_em=NOW(),token_expira_em=? WHERE id=?')->execute([
                password_hash(bin2hex(random_bytes(16)), PASSWORD_DEFAULT),
                hash('sha256', $token),
                date('Y-m-d H:i:s', time() + RECOVERY_TOKEN_MINUTES * 60),
                $recoveryId,
            ]);
            $pdo->prepare('UPDATE usuarios SET email_verificado_em=COALESCE(email_verificado_em,NOW()) WHERE id=?')->execute([(int)$recovery['usuario_id']]);
            $pdo->commit();
            answer(['success' => true, 'recoveryToken' => $token, 'expiresIn' => RECOVERY_TOKEN_MINUTES * 60]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'password_recovery_login' && $method === 'POST') {
        requireMutationProtection();
        $data = body();
        $recoveryId = boundedText($data['recoveryId'] ?? '', 64, 'identificador', true);
        $token = boundedText($data['recoveryToken'] ?? '', 64, 'token', true);
        $pdo->beginTransaction();
        try {
            $recoveryUser = lockedRecovery($pdo, $recoveryId, $token);
            if (!$recoveryUser) { $pdo->commit(); answer(['error' => 'Autorização expirada. Solicite outro código.'], 422); }
            $pdo->prepare('DELETE FROM recuperacoes_senha WHERE id=?')->execute([$recoveryId]);
            $pdo->commit();
            $newCsrf = startAuthenticatedSession($recoveryUser);
            answer(['success' => true, 'user' => safeUser($recoveryUser), 'csrfToken' => $newCsrf]);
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
        $ra = boundedText($data['ra'] ?? '', 5, 'RA', true);
        $password = is_string($data['password'] ?? null) ? $data['password'] : '';
        $email = normalizeEmailAddress(boundedText($data['email'] ?? '', 180, 'e-mail'));
        if (strlen($name) < 3 || !validRa($ra)) answer(['error' => 'Informe nome e RA válido com 5 dígitos.'], 422);
        $role = in_array($data['role'] ?? 'ALUNO', ['ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM'], true) ? (string)$data['role'] : 'ALUNO';
        $rmError = rmFormatError($password);
        if ($rmError !== null) answer(['error' => $rmError], 422);
        if (in_array($role, ['ALUNO', 'PROFESSOR', 'ADM'], true)) {
            $emailError = institutionalEmailError($email, $role === 'ALUNO' ? 'ALUNO' : 'PROFESSOR');
            if ($emailError !== null) answer(['error' => $emailError], 422);
        } elseif ($email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
            answer(['error' => 'E-mail inválido.'], 422);
        }

        $pdo->beginTransaction();
        try {
            $exists = $email === ''
                ? $pdo->prepare('SELECT id FROM usuarios WHERE ra=? LIMIT 1')
                : $pdo->prepare('SELECT id FROM usuarios WHERE ra=? OR LOWER(email)=? LIMIT 1');
            $exists->execute($email === '' ? [$ra] : [$ra, $email]);
            if ($exists->fetchColumn()) { $pdo->rollBack(); answer(['error' => 'Já existe um usuário com este RA ou e-mail.'], 409); }
            $insert = $pdo->prepare('INSERT INTO usuarios (nome,ra,senha_hash,email,email_verificado_em,tipo,ativo) VALUES (?,?,?,?,NOW(),?,1)');
            $insert->execute([$name, $ra, strongPasswordHash($password), $email !== '' ? $email : null, $role]);
            $newId = (int)($pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql' ? $pdo->query('SELECT LASTVAL()')->fetchColumn() : $pdo->lastInsertId());
            appendStateUser($pdo, $newId, $name, $ra, $role, $email);
            $pdo->commit();
            answer(['success' => true, 'stateUserId' => 'mysql-user-' . $newId]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            if ($error instanceof PDOException && in_array($error->getCode(), ['23000', '23505'], true)) answer(['error' => 'Já existe um usuário com este RA ou e-mail.'], 409);
            throw $error;
        }
    }

    if ($action === 'admin_user_verify' && $method === 'POST') {
        requireAdmin($pdo);
        requireMutationProtection();
        answer(['error' => 'Esta operação foi removida: a equipe não deve solicitar a senha do usuário.'], 410);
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
                foreach ($state['users'] as &$stateUser) {
                    if ((string)($stateUser['ra'] ?? '') === $ra) $stateUser['active'] = (bool)$active;
                }
                unset($stateUser);
                validateStateCollections($state);
                $save = $pdo->prepare(stateUpsertSql());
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
                $save = $pdo->prepare(stateUpsertSql());
                $save->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
            }
            $pdo->commit();
            answer(['success' => true]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'teacher_requests' && $method === 'GET') {
        requireAdmin($pdo);
        answer(['requests' => teacherRequests($pdo)]);
    }

    foreach (['teacher_request_approve' => 'APROVADA', 'teacher_request_reject' => 'RECUSADA'] as $requestAction => $newStatus) {
        if ($action !== $requestAction || $method !== 'POST') continue;
        $admin = requireAdmin($pdo);
        requireMutationProtection();
        $data = body();
        $requestId = filter_var($data['requestId'] ?? $data['id'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        if ($requestId === false || $requestId === null) answer(['error' => 'Solicitação inválida.'], 422);

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT sp.id,sp.usuario_id,sp.status,u.tipo FROM solicitacoes_professores sp JOIN usuarios u ON u.id=sp.usuario_id WHERE sp.id=? FOR UPDATE');
            $stmt->execute([(int)$requestId]);
            $request = $stmt->fetch();
            if (!$request) { $pdo->rollBack(); answer(['error' => 'Solicitação não encontrada.'], 404); }
            if ((string)$request['status'] !== 'PENDENTE') { $pdo->rollBack(); answer(['error' => 'Esta solicitação já foi decidida.'], 409); }

            $targetRole = $newStatus === 'APROVADA' ? 'PROFESSOR' : 'ALUNO';
            $pdo->prepare('UPDATE solicitacoes_professores SET status=?,decidido_em=NOW(),decidido_por=? WHERE id=?')->execute([$newStatus, (int)$admin['id'], (int)$requestId]);
            $pdo->prepare('UPDATE usuarios SET tipo=? WHERE id=?')->execute([$targetRole, (int)$request['usuario_id']]);
            updateTeacherRequestState($pdo, (int)$request['usuario_id'], $targetRole, $newStatus);
            $pdo->commit();
            answer(['success' => true, 'requestId' => (int)$requestId, 'status' => $newStatus, 'role' => $targetRole]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'admin_student_profile' && $method === 'GET') {
        requireAdmin($pdo);
        $requestedId = filter_var($_GET['userId'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        $requestedRa = boundedText($_GET['ra'] ?? '', 30, 'RA');
        if (($requestedId === false || $requestedId === null) && $requestedRa === '') answer(['error' => 'Aluno inválido.'], 422);

        $stmt = $pdo->prepare("SELECT u.id,u.nome,u.ra,u.email,u.cpf,u.tipo,u.ativo,u.sessao_versao,u.criado_em,u.turma,u.bio,u.livro_favorito_ref,u.tema_perfil,
            (SELECT sp.status FROM solicitacoes_professores sp WHERE sp.usuario_id=u.id ORDER BY sp.solicitado_em DESC,sp.id DESC LIMIT 1) AS solicitacao_professor_status
            FROM usuarios u WHERE " . (($requestedId !== false && $requestedId !== null) ? 'u.id=?' : 'u.ra=?') . " AND u.tipo='ALUNO' LIMIT 1");
        $stmt->execute([($requestedId !== false && $requestedId !== null) ? (int)$requestedId : $requestedRa]);
        $student = $stmt->fetch();
        if (!$student) answer(['error' => 'Aluno não encontrado.'], 404);
        $targetId = (int)$student['id'];

        $reservations = [];
        $favoriteBookIds = [];
        $favoriteBookEvents = [];
        $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
        if ($stateRow) {
            $state = json_decode((string)$stateRow['data_json'], true, 512, JSON_THROW_ON_ERROR);
            if (!is_array($state)) answer(['error' => 'O estado salvo no banco está corrompido.'], 500);
            $stateUserIds = ['mysql-user-' . (int)$targetId, (string)(int)$targetId];
            foreach (($state['users'] ?? []) as $stateUser) {
                if (is_array($stateUser) && (string)($stateUser['ra'] ?? '') === (string)$student['ra']) {
                    $stateUserIds[] = (string)($stateUser['id'] ?? '');
                    $favoriteBookIds = stateIdList($stateUser['favoriteBookIds'] ?? null, 'livros favoritos');
                    $favoriteBookEvents = stateActivityEvents($stateUser['favoriteBookEvents'] ?? null, 'favoritos');
                    break;
                }
            }
            $allowedReservationFields = array_flip(['id','userId','bookId','status','reservedAt','pickupDate','dueDate','returnDate','promotedAt','cancelledAt']);
            foreach (($state['reservations'] ?? []) as $reservation) {
                if (!is_array($reservation) || !in_array((string)($reservation['userId'] ?? ''), $stateUserIds, true)) continue;
                $reservations[] = array_intersect_key($reservation, $allowedReservationFields);
            }
        }
        answer(['user' => safeUser($student), 'reservations' => $reservations, 'favoriteBookIds' => $favoriteBookIds, 'favoriteBookEvents' => $favoriteBookEvents]);
    }

    if ($action === 'admin_student_profile_update' && $method === 'POST') {
        $admin = requireAdmin($pdo);
        requireMutationProtection();
        $data = body();
        $requestedId = filter_var($data['userId'] ?? null, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        $requestedRa = boundedText($data['ra'] ?? '', 30, 'RA');
        if (($requestedId === false || $requestedId === null) && $requestedRa === '') answer(['error' => 'Aluno inválido.'], 422);
        $targetStmt = $pdo->prepare("SELECT * FROM usuarios WHERE " . (($requestedId !== false && $requestedId !== null) ? 'id=?' : 'ra=?') . " AND tipo='ALUNO' LIMIT 1");
        $targetStmt->execute([($requestedId !== false && $requestedId !== null) ? (int)$requestedId : $requestedRa]);
        $student = $targetStmt->fetch();
        if (!$student) answer(['error' => 'Aluno não encontrado.'], 404);

        $classroom = boundedText($data['classroom'] ?? '', 10, 'turma', true);
        $bio = boundedText($data['bio'] ?? '', 240, 'descrição do perfil');
        $theme = boundedText($data['profileTheme'] ?? 'blue', 20, 'tema do perfil', true);
        $classrooms = ['1MTEC', '1EMIF', '2MTEC', '2EMIF', '3MTEC', '3EMIF'];
        $themes = ['blue', 'violet', 'orange', 'green', 'rose', 'cyan'];
        if (!in_array($classroom, $classrooms, true)) answer(['error' => 'Selecione uma turma válida.'], 422);
        if (!in_array($theme, $themes, true)) answer(['error' => 'Selecione um tema de perfil válido.'], 422);
        if (preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', $bio)) answer(['error' => 'A descrição contém caracteres inválidos.'], 422);

        $favoriteBookIdsProvided = array_key_exists('favoriteBookIds', $data);
        $favoriteBookIds = null;
        if ($favoriteBookIdsProvided) {
            if (!is_array($data['favoriteBookIds'])) answer(['error' => 'A lista de favoritos é inválida.'], 422);
            $favoriteBookIds = stateIdList($data['favoriteBookIds'], 'livros favoritos');
        }
        $favoriteBookId = null;
        if (array_key_exists('favoriteBookId', $data) && $data['favoriteBookId'] !== null && $data['favoriteBookId'] !== '') {
            $favoriteBookId = (string)stateIdentifier($data['favoriteBookId'], 'livro favorito');
        }

        $pdo->beginTransaction();
        try {
            $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1 FOR UPDATE')->fetch();
            if (!$row) { $pdo->rollBack(); answer(['error' => 'Estado da biblioteca indisponível.'], 503); }
            $state = json_decode((string)$row['data_json'], true, 512, JSON_THROW_ON_ERROR);
            if (!is_array($state)) { $pdo->rollBack(); answer(['error' => 'O estado salvo no banco está corrompido.'], 500); }
            $bookIds = [];
            foreach (($state['books'] ?? []) as $book) if (is_array($book) && isset($book['id'])) $bookIds[(string)$book['id']] = true;
            if ($favoriteBookIds !== null) {
                foreach ($favoriteBookIds as $bookId) if (!isset($bookIds[$bookId])) { $pdo->rollBack(); answer(['error' => 'Um dos livros favoritos não está disponível.'], 422); }
            }
            if ($favoriteBookId !== null && !isset($bookIds[$favoriteBookId])) { $pdo->rollBack(); answer(['error' => 'O livro favorito selecionado não está disponível.'], 422); }
            if ($favoriteBookIds !== null && $favoriteBookId !== null && !in_array($favoriteBookId, $favoriteBookIds, true)) { $pdo->rollBack(); answer(['error' => 'O favorito destacado precisa estar na lista de favoritos.'], 422); }

            $stateUserIndex = null;
            foreach (($state['users'] ?? []) as $index => $stateUser) {
                if (is_array($stateUser) && ((string)($stateUser['ra'] ?? '') === (string)$student['ra'] || (string)($stateUser['id'] ?? '') === 'mysql-user-' . (int)$student['id'])) { $stateUserIndex = $index; break; }
            }
            if ($stateUserIndex === null) { $pdo->rollBack(); answer(['error' => 'Aluno não sincronizado com o estado da biblioteca.'], 409); }
            $stateUser = $state['users'][$stateUserIndex];
            $stateUser['classroom'] = $classroom;
            $stateUser['bio'] = $bio;
            $stateUser['favoriteBookId'] = $favoriteBookId ?? '';
            $stateUser['profileTheme'] = $theme;
            if ($favoriteBookIds !== null) {
                $events = stateActivityEvents($stateUser['favoriteBookEvents'] ?? null, 'favoritos');
                $known = array_fill_keys(array_map(static fn(array $item): string => (string)$item['bookId'], $events), true);
                foreach ($favoriteBookIds as $bookId) if (!isset($known[$bookId])) { $events[] = ['bookId' => $bookId, 'at' => gmdate('c')]; $known[$bookId] = true; }
                $stateUser['favoriteBookIds'] = $favoriteBookIds;
                $stateUser['favoriteBookEvents'] = array_slice($events, -1000);
            }
            $state['users'][$stateUserIndex] = $stateUser;
            validateStateCollections($state);
            $pdo->prepare('UPDATE usuarios SET turma=?,bio=?,livro_favorito_ref=?,tema_perfil=? WHERE id=?')->execute([$classroom, $bio, $favoriteBookId, $theme, (int)$student['id']]);
            $pdo->prepare(stateUpsertSql())->execute([json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]);
            $pdo->commit();
            $student['turma'] = $classroom; $student['bio'] = $bio; $student['livro_favorito_ref'] = $favoriteBookId; $student['tema_perfil'] = $theme;
            answer(['success' => true, 'user' => safeUser($student), 'favoriteBookIds' => stateIdList($stateUser['favoriteBookIds'] ?? [], 'livros favoritos'), 'favoriteBookEvents' => stateActivityEvents($stateUser['favoriteBookEvents'] ?? null, 'favoritos')]);
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
    }

    if ($action === 'state' && $method === 'GET') {
        $current = requireUser($pdo);
        $row = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
        $state = $row ? json_decode($row['data_json'], true) : null;
        answer([
            'db' => is_array($state) ? sanitizeState($state, $current) : null,
            'teacherRequests' => $current['tipo'] === 'ADM' ? teacherRequests($pdo) : [],
        ]);
    }

    if ($action === 'save_state' && $method === 'POST') {
        $currentUser = requireUser($pdo);
        requireMutationProtection();
        $payload = body();
        $requested = $payload['db'] ?? $payload;
        if (!is_array($requested) || !is_array($requested['users'] ?? null) || !is_array($requested['books'] ?? null) || !is_array($requested['reservations'] ?? null) || !is_array($requested['notifications'] ?? null)) answer(['error' => 'Estrutura de dados inválida.'], 422);
        validateStateCollections($requested);
        $requested = array_intersect_key($requested, array_flip(['users', 'books', 'reservations', 'notifications', 'librarySchedule']));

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

            $stmt = $pdo->prepare(stateUpsertSql());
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
        // O painel salva no app_state: o catálogo público deve ler a mesma fonte.
        $stateRow = $pdo->query('SELECT data_json FROM app_state WHERE id=1')->fetch();
        if ($stateRow) {
            $state = json_decode((string)$stateRow['data_json'], true, 512, JSON_THROW_ON_ERROR);
            $books = is_array($state['books'] ?? null) ? $state['books'] : [];
            usort($books, static fn(array $a, array $b): int => strcasecmp((string)($a['title'] ?? ''), (string)($b['title'] ?? '')));
            $fields = array_flip(['id','title','authorFirst','authorLast','author','publisher','subject','genre','registrationNumber','code','year','pages','total','description','cover','color','accent']);
            answer(['books' => array_map(static fn(array $book): array => array_intersect_key($book, $fields), array_slice($books, $offset, $limit))]);
        }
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
