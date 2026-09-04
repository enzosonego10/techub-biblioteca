<?php
// Copie para config.php apenas no desenvolvimento local. Em produção, prefira
// DATABASE_URL, injetada pela integração Neon no projeto da Vercel.
return [
    'app_env' => getenv('TECHUB_APP_ENV') ?: 'development',
    'database_url' => getenv('DATABASE_URL') ?: getenv('POSTGRES_URL') ?: getenv('NEON_DATABASE_URL') ?: '',
    // Alternativa para ambientes que não fornecem uma URL de conexão:
    'host' => getenv('TECHUB_DB_HOST') ?: '',
    'port' => getenv('TECHUB_DB_PORT') ?: '5432',
    'database' => getenv('TECHUB_DB_NAME') ?: '',
    'username' => getenv('TECHUB_DB_USER') ?: '',
    'password' => getenv('TECHUB_DB_PASSWORD') ?: '',
    'sslmode' => getenv('TECHUB_DB_SSLMODE') ?: 'require',
    'channel_binding' => getenv('TECHUB_DB_CHANNEL_BINDING') ?: 'require',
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
];
