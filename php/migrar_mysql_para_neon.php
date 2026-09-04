<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/database.php';

$apply = in_array('--apply', $argv ?? [], true);
$configArgument = array_values(array_filter($argv ?? [], static fn(string $argument): bool => str_starts_with($argument, '--mysql-config=')));
$mysqlConfigPath = $configArgument ? substr($configArgument[0], strlen('--mysql-config=')) : __DIR__ . '/config.php';
$mysqlConfigPath = realpath($mysqlConfigPath) ?: $mysqlConfigPath;

if (!is_file($mysqlConfigPath)) {
    fwrite(STDERR, "Configuração MySQL de origem não encontrada: {$mysqlConfigPath}\n");
    exit(1);
}

$mysqlConfig = require $mysqlConfigPath;
if (!is_array($mysqlConfig)) {
    fwrite(STDERR, "A configuração MySQL de origem é inválida.\n");
    exit(1);
}

$databaseUrl = trim((string)(getenv('DATABASE_URL') ?: getenv('POSTGRES_URL') ?: getenv('NEON_DATABASE_URL')));
if ($apply && $databaseUrl === '') {
    fwrite(STDERR, "Defina DATABASE_URL com a conexão do Neon antes de executar esta migração.\n");
    exit(1);
}

$tables = [
    'usuarios' => ['id', 'nome', 'ra', 'senha_hash', 'email', 'email_verificado_em', 'turma', 'bio', 'livro_favorito_ref', 'tema_perfil', 'cpf', 'tipo', 'ativo', 'sessao_versao', 'criado_em'],
    'email_verificacoes' => ['id', 'nome', 'ra', 'senha_hash', 'email', 'tipo', 'codigo_hash', 'tentativas', 'expira_em', 'reenviar_apos', 'solicitado_ip_hash', 'criado_em'],
    'livros' => ['id', 'numero_tombo', 'titulo', 'autor_nome', 'autor_sobrenome', 'editora', 'assunto', 'isbn', 'ano_publicacao', 'paginas', 'descricao', 'capa_mime', 'capa_blob', 'capa_url', 'quantidade_exemplares', 'criado_em', 'atualizado_em'],
    'exemplares' => ['id', 'livro_id', 'codigo_exemplar', 'situacao'],
    'reservas' => ['id', 'usuario_id', 'livro_id', 'status', 'reservado_em', 'retirada_em', 'devolucao_prevista', 'devolucao_em', 'promovido_em', 'cancelado_em'],
    'historico' => ['id', 'usuario_id', 'livro_id', 'reserva_id', 'retirada_em', 'devolucao_prevista', 'devolucao_em', 'criado_em'],
    'notificacoes' => ['id', 'usuario_id', 'titulo', 'mensagem', 'lida', 'criada_em'],
    'recuperacoes_senha' => ['id', 'usuario_id', 'codigo_hash', 'tentativas', 'expira_em', 'token_hash', 'confirmado_em', 'token_expira_em', 'solicitado_ip_hash', 'criado_em'],
    'biblioteca_horarios' => ['dia_semana', 'nome', 'disponivel', 'atualizado_em'],
    'app_state' => ['id', 'data_json', 'atualizado_em'],
];

function quotedColumns(array $columns): string
{
    return implode(', ', array_map(static fn(string $column): string => '"' . $column . '"', $columns));
}

function sourceCounts(PDO $source, array $tables): array
{
    $counts = [];
    foreach (array_keys($tables) as $table) {
        $counts[$table] = (int)$source->query("SELECT COUNT(*) FROM `{$table}`")->fetchColumn();
    }
    return $counts;
}

function copyTable(PDO $source, PDO $target, string $table, array $columns): int
{
    $sourceColumns = implode(', ', array_map(static fn(string $column): string => "`{$column}`", $columns));
    $rows = $source->query("SELECT {$sourceColumns} FROM `{$table}`");
    $placeholders = array_map(
        static fn(string $column): string => $column === 'capa_blob' ? "DECODE(?, 'base64')" : '?',
        $columns
    );
    $insert = $target->prepare(sprintf(
        'INSERT INTO "%s" (%s) VALUES (%s)',
        $table,
        quotedColumns($columns),
        implode(', ', $placeholders)
    ));

    $copied = 0;
    while ($row = $rows->fetch(PDO::FETCH_ASSOC)) {
        $values = [];
        foreach ($columns as $column) {
            $value = $row[$column] ?? null;
            if ($column === 'capa_blob' && is_resource($value)) $value = stream_get_contents($value);
            if ($column === 'capa_blob' && $value !== null) $value = base64_encode((string)$value);
            $values[] = $value;
        }
        $insert->execute($values);
        $copied++;
    }

    return $copied;
}

try {
    $mysql = mysqlPdo($mysqlConfig);
    $mysql->exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    $mysql->beginTransaction();
    $sourceCounts = sourceCounts($mysql, $tables);
    fwrite(STDOUT, "Origem MySQL encontrada:\n");
    foreach ($sourceCounts as $table => $count) fwrite(STDOUT, "  {$table}: {$count}\n");

    if (!$apply) {
        $mysql->rollBack();
        fwrite(STDOUT, "\nSimulação concluída. Nenhum dado foi alterado. Execute novamente com --apply para copiar ao Neon.\n");
        exit(0);
    }

    $neon = postgresPdo(['database_url' => $databaseUrl]);
    $nonEmpty = [];
    $findTable = $neon->prepare('SELECT TO_REGCLASS(?)');
    foreach (array_keys($tables) as $table) {
        if ($table === 'biblioteca_horarios') continue;
        $findTable->execute(['public.' . $table]);
        if ($findTable->fetchColumn() === null) continue;
        $count = (int)$neon->query('SELECT COUNT(*) FROM "' . $table . '"')->fetchColumn();
        if ($count > 0) $nonEmpty[] = "{$table} ({$count})";
    }
    if ($nonEmpty) {
        throw new RuntimeException('O destino Neon não está vazio: ' . implode(', ', $nonEmpty) . '. Use um banco ou branch vazio para evitar sobrescrita.');
    }

    $schemaPath = __DIR__ . '/../banco/biblioteca.sql';
    $schema = file_get_contents($schemaPath);
    if ($schema === false) throw new RuntimeException("Não foi possível ler {$schemaPath}.");
    $neon->exec($schema);

    $neon->beginTransaction();
    try {
        $neon->exec('DELETE FROM biblioteca_horarios');
        foreach ($tables as $table => $columns) {
            $copied = copyTable($mysql, $neon, $table, $columns);
            if ($copied !== $sourceCounts[$table]) {
                throw new RuntimeException("Contagem divergente ao copiar {$table}.");
            }
            fwrite(STDOUT, "Copiado {$table}: {$copied}\n");
        }

        foreach (['usuarios', 'livros', 'exemplares', 'reservas', 'historico', 'notificacoes'] as $table) {
            $neon->exec(
                "SELECT SETVAL(PG_GET_SERIAL_SEQUENCE('{$table}', 'id'), " .
                "COALESCE((SELECT MAX(id) FROM {$table}), 1), " .
                "EXISTS(SELECT 1 FROM {$table}))"
            );
        }

        foreach ($sourceCounts as $table => $expected) {
            $actual = (int)$neon->query('SELECT COUNT(*) FROM "' . $table . '"')->fetchColumn();
            if ($actual !== $expected) {
                throw new RuntimeException("Validação falhou em {$table}: esperado {$expected}, encontrado {$actual}.");
            }
        }
        $neon->commit();
        $mysql->rollBack();
    } catch (Throwable $error) {
        if ($neon->inTransaction()) $neon->rollBack();
        throw $error;
    }

    fwrite(STDOUT, "\nMigração concluída e validada. O MySQL de origem não foi alterado.\n");
} catch (Throwable $error) {
    if (isset($mysql) && $mysql instanceof PDO && $mysql->inTransaction()) $mysql->rollBack();
    fwrite(STDERR, "Falha na migração: {$error->getMessage()}\n");
    exit(1);
}
