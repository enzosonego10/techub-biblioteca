<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require __DIR__ . '/../php/auth_helpers.php';
require __DIR__ . '/../php/mailer.php';

$failures = [];
$check = static function (bool $condition, string $message) use (&$failures): void {
    if (!$condition) $failures[] = $message;
};

$check(institutionalEmailError('aluno@aluno.cps.sp.gov.br', 'ALUNO') === null, 'E-mail de aluno válido foi recusado.');
$check(institutionalEmailError('PROFESSOR@CPS.SP.GOV.BR', 'PROFESSOR') === null, 'E-mail de professor válido foi recusado.');
$check(institutionalEmailError('aluno@cps.sp.gov.br', 'ALUNO') !== null, 'Aluno aceito no domínio de professor.');
$check(institutionalEmailError('professor@aluno.cps.sp.gov.br', 'PROFESSOR') !== null, 'Professor aceito no subdomínio de aluno.');
$check(institutionalEmailError('aluno@aluno.cps.sp.gov.br.exemplo.com', 'ALUNO') !== null, 'Domínio sufixado malicioso foi aceito.');
$check(institutionalEmailError('aluno.cps.sp.gov.br@exemplo.com', 'ALUNO') !== null, 'Domínio inserido no nome local foi aceito.');

$check(validRa('12345'), 'RA válido foi recusado.');
$check(!validRa('1234') && !validRa('12345a'), 'RA inválido foi aceito.');
$check(validRm('123456789') && validRm('12345A789') && validRm('A12345678'), 'RM válido foi recusado.');
$check(!validRm('12345678') && !validRm('1234567890') && !validRm('12AB56789') && !validRm('12345-789') && !validRm('12345 789'), 'RM inválido foi aceito.');
$check(newPasswordError('SenhaForte!2026', '12345', 'aluno@aluno.cps.sp.gov.br') === null, 'Senha forte foi recusada.');
$check(newPasswordError('123456789012', '12345', 'aluno@aluno.cps.sp.gov.br') !== null, 'Senha comum foi aceita.');
$check(newPasswordError('12345', '12345', 'aluno@aluno.cps.sp.gov.br') !== null, 'Senha curta foi aceita.');

for ($index = 0; $index < 100; $index++) {
    $check(preg_match('/^\d{6}$/D', verificationCode()) === 1, 'Código fora do formato de 6 dígitos.');
}

$testPath = tempnam(sys_get_temp_dir(), 'techub-mail-');
if ($testPath === false) {
    $failures[] = 'Não foi possível criar arquivo temporário para o teste de e-mail.';
} else {
    sendVerificationCodeEmail([
        'app_env' => 'testing',
        'mail' => ['transport' => 'file', 'test_path' => $testPath],
    ], 'aluno@aluno.cps.sp.gov.br', 'Aluno Teste', '123456', 10);
    $message = (string)file_get_contents($testPath);
    $check(str_contains($message, 'TO=aluno@aluno.cps.sp.gov.br'), 'Destinatário não foi entregue ao transporte de teste.');
    $check(str_contains($message, 'CODE=123456'), 'Código não foi entregue ao transporte de teste.');
    unlink($testPath);
}

if ($failures) {
    foreach ($failures as $failure) fwrite(STDERR, "FALHA: {$failure}\n");
    exit(1);
}

fwrite(STDOUT, "Todos os testes de segurança passaram.\n");
