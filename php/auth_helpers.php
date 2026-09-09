<?php
declare(strict_types=1);

const TECHUB_NEW_PASSWORD_MIN_BYTES = 5;
const TECHUB_PASSWORD_MAX_BYTES = 72;
const TECHUB_RM_LENGTH = 9;

function normalizeEmailAddress(mixed $value): string
{
    return strtolower(trim((string)$value));
}

function institutionalEmailError(string $email, string $role): ?string
{
    $email = normalizeEmailAddress($email);
    if ($email === '' || strlen($email) > 180 || filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
        return 'Informe um e-mail institucional válido.';
    }

    $separator = strrpos($email, '@');
    $domain = $separator === false ? '' : substr($email, $separator + 1);
    $expected = $role === 'PROFESSOR' ? 'cps.sp.gov.br' : 'aluno.cps.sp.gov.br';
    if (!in_array($role, ['ALUNO', 'PROFESSOR'], true) || !hash_equals($expected, $domain)) {
        return $role === 'PROFESSOR'
            ? 'Professores devem usar um e-mail terminado exatamente em @cps.sp.gov.br.'
            : 'Alunos devem usar um e-mail terminado exatamente em @aluno.cps.sp.gov.br.';
    }

    return null;
}

function newPasswordError(string $password, string $ra = '', string $email = ''): ?string
{
    $length = strlen($password);
    if ($length < TECHUB_NEW_PASSWORD_MIN_BYTES || $length > TECHUB_PASSWORD_MAX_BYTES) {
        return 'Use um RM com 5 a 72 caracteres.';
    }
    if (str_contains($password, "\0") || preg_match('/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/', $password)) {
        return 'A senha contém caracteres de controle não permitidos.';
    }

    $normalized = strtolower(trim($password));
    $emailLocal = strstr(normalizeEmailAddress($email), '@', true) ?: '';
    $weakValues = ['123456789012', 'senha12345678', 'password1234', 'techub123456', strtolower($ra), $emailLocal];
    if (in_array($normalized, array_filter($weakValues, static fn(string $value): bool => $value !== ''), true)) {
        return 'Escolha uma senha menos previsível e diferente do RA ou do e-mail.';
    }

    return null;
}

function rmFormatError(string $rm): ?string
{
    if (preg_match('/^[A-Za-z0-9]{9}$/D', $rm) !== 1 || preg_match_all('/[A-Za-z]/', $rm) > 1) {
        return 'O RM deve ter exatamente 9 caracteres alfanuméricos, com no máximo 1 letra (ex.: 12345A789).';
    }
    return null;
}

function validRm(string $rm): bool
{
    return rmFormatError($rm) === null;
}

function strongPasswordHash(string $password): string
{
    return password_hash($password, PASSWORD_DEFAULT);
}

function verificationCode(): string
{
    return str_pad((string)random_int(0, 999999), 6, '0', STR_PAD_LEFT);
}

function maskEmailAddress(string $email): string
{
    [$local, $domain] = array_pad(explode('@', $email, 2), 2, '');
    if ($local === '' || $domain === '') return 'e-mail informado';
    $visible = substr($local, 0, min(2, strlen($local)));
    return $visible . str_repeat('*', max(3, strlen($local) - strlen($visible))) . '@' . $domain;
}

function validRa(string $ra): bool
{
    return preg_match('/^\d{5}$/D', $ra) === 1;
}
