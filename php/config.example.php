<?php
<<<<<<< HEAD
// Copie para config.php. Em produção, use variáveis de ambiente e um usuário
// MySQL exclusivo, sem privilégios fora do banco da aplicação.
return [
    'app_env' => getenv('TECHUB_APP_ENV') ?: 'development',
    'host' => getenv('TECHUB_DB_HOST') ?: '127.0.0.1',
    'port' => getenv('TECHUB_DB_PORT') ?: '3306',
    'database' => getenv('TECHUB_DB_NAME') ?: 'techub_biblioteca_site',
    'username' => getenv('TECHUB_DB_USER') ?: 'root',
    'password' => getenv('TECHUB_DB_PASSWORD') ?: '',
    'mail' => [
        // Use "smtp" em produção. "mail" depende da configuração do provedor.
        'transport' => getenv('TECHUB_MAIL_TRANSPORT') ?: 'disabled',
        'host' => getenv('TECHUB_SMTP_HOST') ?: '',
        'port' => getenv('TECHUB_SMTP_PORT') ?: '587',
        'encryption' => getenv('TECHUB_SMTP_ENCRYPTION') ?: 'tls',
        'username' => getenv('TECHUB_SMTP_USERNAME') ?: '',
        'password' => getenv('TECHUB_SMTP_PASSWORD') ?: '',
        'from_address' => getenv('TECHUB_MAIL_FROM_ADDRESS') ?: '',
        'from_name' => getenv('TECHUB_MAIL_FROM_NAME') ?: 'TecHUB Biblioteca',
        'timeout' => 10,
    ],
=======
// Copie este arquivo para config.php e ajuste os dados do seu MySQL.
return [
    'host' => '127.0.0.1',
    'port' => '3306',
    'database' => 'techub_biblioteca_site',
    'username' => 'root',
    'password' => '',
>>>>>>> 2dcf7cf6d9a7829db7318c53fc282689e0329a11
];
