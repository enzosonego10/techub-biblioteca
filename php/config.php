<?php
declare(strict_types=1);

// Configuração local: este arquivo é ignorado pelo Git e bloqueado pelo Apache.
return [
    'app_env' => 'development',
    'host' => '127.0.0.1',
    'port' => '3306',
    'database' => 'techub_biblioteca_site',
    'username' => 'root',
    'password' => '',
    'mail' => [
        'transport' => 'smtp',
        'host' => 'smtp.gmail.com',
        'port' => '587',
        'encryption' => 'tls',
        'username' => 'techubsuporte02@gmail.com',
        // Cole aqui uma senha de app do Google (16 caracteres, sem espaços).
        'password' => 'qrjy bzgd ehtv untj',
        'from_address' => 'techubsuporte02@gmail.com',
        'from_name' => 'TecHUB Suporte',
        'timeout' => 60,
    ],
];
