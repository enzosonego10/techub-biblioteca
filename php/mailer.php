<?php
declare(strict_types=1);

final class MailDeliveryException extends RuntimeException {}

function smtpReadResponse($socket): array
{
    $lines = [];
    do {
        $line = fgets($socket, 2048);
        if ($line === false) throw new MailDeliveryException('O servidor SMTP encerrou a conexão inesperadamente.');
        $lines[] = rtrim($line, "\r\n");
    } while (strlen($line) >= 4 && $line[3] === '-');

    $code = isset($lines[0]) ? (int)substr($lines[0], 0, 3) : 0;
    return [$code, implode("\n", $lines)];
}

function smtpExpect($socket, array $expectedCodes): string
{
    [$code, $message] = smtpReadResponse($socket);
    if (!in_array($code, $expectedCodes, true)) {
        throw new MailDeliveryException('Falha SMTP (' . $code . '): ' . preg_replace('/[\r\n]+/', ' ', $message));
    }
    return $message;
}

function smtpCommand($socket, string $command, array $expectedCodes): string
{
    if (str_contains($command, "\r") || str_contains($command, "\n")) throw new MailDeliveryException('Comando SMTP inválido.');
    if (fwrite($socket, $command . "\r\n") === false) throw new MailDeliveryException('Não foi possível escrever no servidor SMTP.');
    return smtpExpect($socket, $expectedCodes);
}

function sendViaSmtp(array $mail, string $to, string $subject, string $body): void
{
    $host = trim((string)($mail['host'] ?? ''));
    $port = (int)($mail['port'] ?? 587);
    $encryption = strtolower(trim((string)($mail['encryption'] ?? 'tls')));
    $timeout = max(3, min(30, (int)($mail['timeout'] ?? 10)));
    $from = normalizeEmailAddress($mail['from_address'] ?? '');
    if ($host === '' || $port < 1 || $port > 65535 || filter_var($from, FILTER_VALIDATE_EMAIL) === false) {
        throw new MailDeliveryException('Configuração SMTP incompleta.');
    }

    $context = stream_context_create(['ssl' => [
        'verify_peer' => true,
        'verify_peer_name' => true,
        'allow_self_signed' => false,
        'peer_name' => $host,
    ]]);
    $target = ($encryption === 'ssl' ? 'ssl://' : 'tcp://') . $host . ':' . $port;
    $socket = @stream_socket_client($target, $errorNumber, $errorMessage, $timeout, STREAM_CLIENT_CONNECT, $context);
    if (!$socket) throw new MailDeliveryException('Não foi possível conectar ao servidor SMTP.');
    stream_set_timeout($socket, $timeout);

    try {
        smtpExpect($socket, [220]);
        $clientName = preg_replace('/[^A-Za-z0-9.-]/', '', (string)($_SERVER['SERVER_NAME'] ?? 'localhost')) ?: 'localhost';
        smtpCommand($socket, 'EHLO ' . $clientName, [250]);

        if ($encryption === 'tls') {
            smtpCommand($socket, 'STARTTLS', [220]);
            $crypto = @stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT);
            if ($crypto !== true) throw new MailDeliveryException('Não foi possível ativar TLS no SMTP.');
            smtpCommand($socket, 'EHLO ' . $clientName, [250]);
        } elseif (!in_array($encryption, ['', 'none', 'ssl'], true)) {
            throw new MailDeliveryException('Criptografia SMTP inválida.');
        }

        $username = (string)($mail['username'] ?? '');
        $password = (string)($mail['password'] ?? '');
        if ($username !== '') {
            smtpCommand($socket, 'AUTH LOGIN', [334]);
            smtpCommand($socket, base64_encode($username), [334]);
            smtpCommand($socket, base64_encode($password), [235]);
        }

        smtpCommand($socket, 'MAIL FROM:<' . $from . '>', [250]);
        smtpCommand($socket, 'RCPT TO:<' . $to . '>', [250, 251]);
        smtpCommand($socket, 'DATA', [354]);

        $fromName = trim((string)($mail['from_name'] ?? 'TecHUB Biblioteca'));
        $encodedName = '=?UTF-8?B?' . base64_encode($fromName) . '?=';
        $encodedSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';
        $headers = [
            'Date: ' . date(DATE_RFC2822),
            'From: ' . $encodedName . ' <' . $from . '>',
            'To: <' . $to . '>',
            'Subject: ' . $encodedSubject,
            'Message-ID: <' . bin2hex(random_bytes(16)) . '@' . $clientName . '>',
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=UTF-8',
            'Content-Transfer-Encoding: 8bit',
        ];
        $normalizedBody = preg_replace('/\r\n|\r|\n/', "\r\n", $body);
        $normalizedBody = preg_replace('/(?m)^\./', '..', $normalizedBody);
        $payload = implode("\r\n", $headers) . "\r\n\r\n" . $normalizedBody . "\r\n.\r\n";
        if (fwrite($socket, $payload) === false) throw new MailDeliveryException('Falha ao enviar a mensagem ao SMTP.');
        smtpExpect($socket, [250]);
        smtpCommand($socket, 'QUIT', [221]);
    } finally {
        fclose($socket);
    }
}

function sendVerificationCodeEmail(array $config, string $to, string $name, string $code, int $validMinutes, string $purpose = 'registration'): void
{
    $mail = is_array($config['mail'] ?? null) ? $config['mail'] : [];
    $transport = strtolower(trim((string)($mail['transport'] ?? 'disabled')));
    $to = normalizeEmailAddress($to);
    if (filter_var($to, FILTER_VALIDATE_EMAIL) === false || preg_match('/[\r\n]/', $to)) {
        throw new MailDeliveryException('Destinatário inválido.');
    }

    $safeName = trim(preg_replace('/[\r\n]+/', ' ', $name));
    $isRecovery = $purpose === 'recovery';
    $subject = $isRecovery ? 'Código para recuperar seu acesso à TecHUB' : 'Código de verificação da TecHUB';
    $requestLabel = $isRecovery ? 'recuperação de acesso' : 'cadastro';
    $recoveryNotice = $isRecovery ? "\n\nDepois de confirmar o código, você poderá entrar sem alterar seu RM/senha atual." : '';
    $body = "Olá, {$safeName}.\n\nSeu código da TecHUB é: {$code}\n\nEle expira em {$validMinutes} minutos e só pode ser usado uma vez.{$recoveryNotice}\n\nSe você não solicitou esta {$requestLabel}, ignore esta mensagem.\n\nA equipe TecHUB Biblioteca";

    if ($transport === 'smtp') {
        sendViaSmtp($mail, $to, $subject, $body);
        return;
    }

    if ($transport === 'mail') {
        $from = normalizeEmailAddress($mail['from_address'] ?? '');
        if (filter_var($from, FILTER_VALIDATE_EMAIL) === false) throw new MailDeliveryException('Remetente de e-mail inválido.');
        $encodedSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';
        $headers = "From: TecHUB Biblioteca <{$from}>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8";
        if (!mail($to, $encodedSubject, $body, $headers)) throw new MailDeliveryException('A função de e-mail do servidor recusou a mensagem.');
        return;
    }

    if ($transport === 'file' && ($config['app_env'] ?? '') === 'testing') {
        $path = (string)($mail['test_path'] ?? '');
        if ($path === '' || file_put_contents($path, "TO={$to}\nCODE={$code}\n", LOCK_EX) === false) {
            throw new MailDeliveryException('Não foi possível gravar a mensagem de teste.');
        }
        return;
    }

    throw new MailDeliveryException('O envio de e-mail ainda não foi configurado no servidor.');
}
