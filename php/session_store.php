<?php
declare(strict_types=1);

final class PostgresSessionHandler implements SessionHandlerInterface, SessionUpdateTimestampHandlerInterface
{
    public function __construct(private readonly PDO $pdo)
    {
    }

    public function open(string $path, string $name): bool
    {
        return true;
    }

    public function close(): bool
    {
        return true;
    }

    public function read(string $id): string|false
    {
        $stmt = $this->pdo->prepare('SELECT data_base64 FROM web_sessions WHERE id = :id AND expira_em > :agora');
        $stmt->execute(['id' => $id, 'agora' => time()]);
        $encoded = $stmt->fetchColumn();
        if (!is_string($encoded)) return '';
        $data = base64_decode($encoded, true);
        return $data === false ? '' : $data;
    }

    public function write(string $id, string $data): bool
    {
        $stmt = $this->pdo->prepare(
            'INSERT INTO web_sessions (id, data_base64, expira_em, atualizado_em)
             VALUES (:id, :data, :expira, CURRENT_TIMESTAMP)
             ON CONFLICT (id) DO UPDATE SET
               data_base64 = EXCLUDED.data_base64,
               expira_em = EXCLUDED.expira_em,
               atualizado_em = CURRENT_TIMESTAMP'
        );
        return $stmt->execute([
            'id' => $id,
            'data' => base64_encode($data),
            'expira' => time() + (int)ini_get('session.gc_maxlifetime'),
        ]);
    }

    public function destroy(string $id): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM web_sessions WHERE id = :id');
        return $stmt->execute(['id' => $id]);
    }

    public function gc(int $max_lifetime): int|false
    {
        $stmt = $this->pdo->prepare('DELETE FROM web_sessions WHERE expira_em <= :agora');
        if (!$stmt->execute(['agora' => time()])) return false;
        return $stmt->rowCount();
    }

    public function validateId(string $id): bool
    {
        $stmt = $this->pdo->prepare('SELECT 1 FROM web_sessions WHERE id = :id AND expira_em > :agora');
        $stmt->execute(['id' => $id, 'agora' => time()]);
        return (bool)$stmt->fetchColumn();
    }

    public function updateTimestamp(string $id, string $data): bool
    {
        return $this->write($id, $data);
    }
}
