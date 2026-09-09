-- TecHUB Biblioteca Escolar
-- Esquema principal para MySQL/MariaDB (XAMPP).
-- O app_state é mantido apenas como ponte de compatibilidade do protótipo;
-- os endpoints PHP também trabalham nas tabelas normalizadas abaixo.

CREATE DATABASE IF NOT EXISTS techub_biblioteca_site
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE techub_biblioteca_site;

CREATE TABLE usuarios (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(180) NOT NULL,
  ra VARCHAR(30) NOT NULL UNIQUE,
  senha_hash VARCHAR(255) NOT NULL,
  email VARCHAR(180) NULL,
  email_verificado_em DATETIME NULL,
  turma VARCHAR(10) NULL,
  bio VARCHAR(240) NOT NULL DEFAULT '',
  livro_favorito_ref VARCHAR(100) NULL,
  tema_perfil VARCHAR(20) NOT NULL DEFAULT 'blue',
  cpf VARCHAR(20) NULL,
  tipo ENUM('ALUNO', 'PROFESSOR', 'EXTERNO', 'ADM') NOT NULL DEFAULT 'ALUNO',
  ativo TINYINT(1) NOT NULL DEFAULT 1,
  sessao_versao INT UNSIGNED NOT NULL DEFAULT 1,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_usuarios_email (email),
  INDEX idx_usuarios_nome (nome),
  INDEX idx_usuarios_tipo_ativo (tipo, ativo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE email_verificacoes (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  nome VARCHAR(180) NOT NULL,
  ra VARCHAR(30) NOT NULL,
  senha_hash VARCHAR(255) NOT NULL,
  email VARCHAR(180) NOT NULL,
  tipo ENUM('ALUNO', 'PROFESSOR') NOT NULL,
  codigo_hash VARCHAR(255) NOT NULL,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expira_em DATETIME NOT NULL,
  reenviar_apos DATETIME NOT NULL,
  solicitado_ip_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_email_verificacoes_ra (ra),
  UNIQUE KEY uq_email_verificacoes_email (email),
  INDEX idx_email_verificacoes_expira (expira_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE recuperacoes_senha (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  codigo_hash VARCHAR(255) NOT NULL,
  tentativas TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expira_em DATETIME NOT NULL,
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  confirmado_em DATETIME NULL,
  token_expira_em DATETIME NULL,
  solicitado_ip_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_recuperacao_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  INDEX idx_recuperacoes_usuario (usuario_id, criado_em),
  INDEX idx_recuperacoes_expira (expira_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE solicitacoes_professores (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  nome VARCHAR(180) NOT NULL,
  email VARCHAR(180) NOT NULL,
  status ENUM('PENDENTE', 'APROVADA', 'RECUSADA') NOT NULL DEFAULT 'PENDENTE',
  solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decidido_em DATETIME NULL,
  decidido_por BIGINT UNSIGNED NULL,
  CONSTRAINT fk_solicitacao_professor_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_solicitacao_professor_decisor FOREIGN KEY (decidido_por) REFERENCES usuarios(id) ON DELETE SET NULL,
  INDEX idx_solicitacoes_professores_status (status, solicitado_em),
  INDEX idx_solicitacoes_professores_usuario (usuario_id, solicitado_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE livros (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  numero_tombo VARCHAR(60) NOT NULL UNIQUE,
  titulo VARCHAR(240) NOT NULL,
  autor_nome VARCHAR(120) NOT NULL DEFAULT '',
  autor_sobrenome VARCHAR(140) NOT NULL DEFAULT '',
  editora VARCHAR(180) NOT NULL DEFAULT '',
  assunto VARCHAR(180) NOT NULL DEFAULT 'Geral',
  isbn VARCHAR(30) NULL,
  ano_publicacao SMALLINT UNSIGNED NULL,
  paginas INT UNSIGNED NULL,
  descricao TEXT NULL,
  capa_mime VARCHAR(80) NULL,
  capa_blob MEDIUMBLOB NULL,
  capa_url MEDIUMTEXT NULL,
  quantidade_exemplares INT UNSIGNED NOT NULL DEFAULT 1,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_livros_titulo (titulo),
  INDEX idx_livros_autor_sobrenome (autor_sobrenome),
  INDEX idx_livros_assunto (assunto),
  INDEX idx_livros_editora (editora)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE exemplares (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  livro_id BIGINT UNSIGNED NOT NULL,
  codigo_exemplar VARCHAR(80) NOT NULL UNIQUE,
  situacao ENUM('DISPONIVEL', 'RESERVADO', 'EMPRESTADO', 'MANUTENCAO') NOT NULL DEFAULT 'DISPONIVEL',
  CONSTRAINT fk_exemplar_livro FOREIGN KEY (livro_id) REFERENCES livros(id) ON DELETE CASCADE,
  INDEX idx_exemplares_livro_situacao (livro_id, situacao)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE reservas (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  livro_id BIGINT UNSIGNED NOT NULL,
  status ENUM('RESERVADO', 'AGUARDANDO', 'RETIRADO', 'DEVOLVIDO', 'CANCELADO') NOT NULL DEFAULT 'RESERVADO',
  reservado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  retirada_em DATETIME NULL,
  devolucao_prevista DATETIME NULL,
  devolucao_em DATETIME NULL,
  promovido_em DATETIME NULL,
  cancelado_em DATETIME NULL,
  CONSTRAINT fk_reserva_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT fk_reserva_livro FOREIGN KEY (livro_id) REFERENCES livros(id),
  INDEX idx_reservas_fila (livro_id, status, reservado_em),
  INDEX idx_reservas_usuario_status (usuario_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE historico (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  livro_id BIGINT UNSIGNED NOT NULL,
  reserva_id BIGINT UNSIGNED NULL,
  retirada_em DATETIME NULL,
  devolucao_prevista DATETIME NULL,
  devolucao_em DATETIME NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_historico_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id),
  CONSTRAINT fk_historico_livro FOREIGN KEY (livro_id) REFERENCES livros(id),
  CONSTRAINT fk_historico_reserva FOREIGN KEY (reserva_id) REFERENCES reservas(id) ON DELETE SET NULL,
  INDEX idx_historico_usuario (usuario_id, criado_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE notificacoes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  usuario_id BIGINT UNSIGNED NOT NULL,
  titulo VARCHAR(180) NOT NULL,
  mensagem VARCHAR(600) NOT NULL,
  lida TINYINT(1) NOT NULL DEFAULT 0,
  criada_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notificacao_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
  INDEX idx_notificacoes_usuario (usuario_id, lida, criada_em)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE biblioteca_horarios (
  dia_semana TINYINT UNSIGNED PRIMARY KEY,
  nome VARCHAR(20) NOT NULL,
  disponivel TINYINT(1) NOT NULL DEFAULT 1,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO biblioteca_horarios (dia_semana, nome, disponivel) VALUES
  (1, 'segunda', 1), (2, 'terca', 1), (3, 'quarta', 1),
  (4, 'quinta', 1), (5, 'sexta', 1);

CREATE TABLE app_state (
  id TINYINT UNSIGNED PRIMARY KEY,
  data_json LONGTEXT NOT NULL,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE web_sessions (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  payload LONGTEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX idx_web_sessions_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE rate_limits (
  bucket CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  since_at BIGINT NOT NULL,
  attempts INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- O arquivo banco/Banco de dados Atual do Site.txt contém o estado enviado
-- para migração. Execute php/migrar_app_state.php após importar este arquivo.
