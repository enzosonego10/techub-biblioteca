<?php
declare(strict_types=1);

if (!defined('TECHUB_SESSION_LIFETIME')) define('TECHUB_SESSION_LIFETIME', 7 * 24 * 60 * 60);

// Locks por sessão serializam requisições concorrentes entre instâncias.
final class DatabaseSessionHandler implements SessionHandlerInterface, SessionUpdateTimestampHandlerInterface {
    private ?string $lockedId = null;
    public function __construct(private PDO $db) {}
    public function open(string $path, string $name): bool { return true; }
    private function lock(string $id): void {
        if ($this->lockedId === $id) return;
        $this->close();
        if ($this->db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql') {
            $stmt = $this->db->prepare('SELECT pg_advisory_lock(hashtextextended(?,0))');
            $stmt->execute(['session:' . $id]);
        } else {
            $stmt = $this->db->prepare('SELECT GET_LOCK(?,10)');
            $stmt->execute(['techub-session-' . substr(hash('sha256', $id), 0, 40)]);
            if ((int)$stmt->fetchColumn() !== 1) throw new RuntimeException('Sessão ocupada.');
        }
        $this->lockedId = $id;
    }
    public function close(): bool {
        if ($this->lockedId !== null) {
            if ($this->db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql') {
                $stmt = $this->db->prepare('SELECT pg_advisory_unlock(hashtextextended(?,0))');
                $stmt->execute(['session:' . $this->lockedId]);
            } else {
                $stmt = $this->db->prepare('SELECT RELEASE_LOCK(?)');
                $stmt->execute(['techub-session-' . substr(hash('sha256', $this->lockedId), 0, 40)]);
            }
            $this->lockedId = null;
        }
        return true;
    }
    public function validateId(string $id): bool {
        $stmt = $this->db->prepare('SELECT 1 FROM web_sessions WHERE id=? AND expires_at>?');
        $stmt->execute([hash('sha256', $id), time()]);
        return (bool)$stmt->fetchColumn();
    }
    public function read(string $id): string|false {
        $this->lock($id);
        $stmt = $this->db->prepare('SELECT payload FROM web_sessions WHERE id=? AND expires_at>?');
        $stmt->execute([hash('sha256', $id), time()]);
        return (string)($stmt->fetchColumn() ?: '');
    }
    public function write(string $id, string $data): bool {
        $this->lock($id);
        $sql = $this->db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'pgsql'
            ? 'INSERT INTO web_sessions (id,payload,expires_at) VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload,expires_at=EXCLUDED.expires_at'
            : 'INSERT INTO web_sessions (id,payload,expires_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE payload=VALUES(payload),expires_at=VALUES(expires_at)';
        return $this->db->prepare($sql)->execute([hash('sha256', $id), $data, time() + TECHUB_SESSION_LIFETIME]);
    }
    public function updateTimestamp(string $id, string $data): bool { return $this->write($id, $data); }
    public function destroy(string $id): bool {
        $result = $this->db->prepare('DELETE FROM web_sessions WHERE id=?')->execute([hash('sha256', $id)]);
        $this->close();
        return $result;
    }
    public function gc(int $max_lifetime): int|false {
        $stmt = $this->db->prepare('DELETE FROM web_sessions WHERE expires_at<?');
        $stmt->execute([time()]);
        return $stmt->rowCount();
    }
}
