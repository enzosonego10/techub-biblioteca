-- Schema exclusivo desta aplicação. Não altera tabelas de outros projetos.
CREATE SCHEMA IF NOT EXISTS techub;
SET search_path TO techub;
CREATE TABLE usuarios (
 id BIGSERIAL PRIMARY KEY, nome VARCHAR(180) NOT NULL, ra VARCHAR(30) NOT NULL UNIQUE,
 senha_hash VARCHAR(255) NOT NULL, email VARCHAR(180) UNIQUE, email_verificado_em TIMESTAMP,
 turma VARCHAR(10), bio VARCHAR(240) NOT NULL DEFAULT '', livro_favorito_ref VARCHAR(100),
 tema_perfil VARCHAR(20) NOT NULL DEFAULT 'blue', cpf VARCHAR(20),
 tipo VARCHAR(20) NOT NULL DEFAULT 'ALUNO' CHECK(tipo IN ('ALUNO','PROFESSOR','EXTERNO','ADM')),
 ativo SMALLINT NOT NULL DEFAULT 1 CHECK(ativo IN (0,1)), sessao_versao INTEGER NOT NULL DEFAULT 1,
 criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX usuarios_email_lower ON usuarios (LOWER(email));
CREATE TABLE livros (
 id BIGSERIAL PRIMARY KEY, numero_tombo VARCHAR(60) NOT NULL UNIQUE, titulo VARCHAR(240) NOT NULL,
 autor_nome VARCHAR(120) NOT NULL DEFAULT '', autor_sobrenome VARCHAR(140) NOT NULL DEFAULT '',
 editora VARCHAR(180) NOT NULL DEFAULT '', assunto VARCHAR(180) NOT NULL DEFAULT 'Geral', isbn VARCHAR(30),
 ano_publicacao INTEGER, paginas INTEGER, descricao TEXT, capa_mime VARCHAR(80), capa_blob BYTEA,
 capa_url TEXT, quantidade_exemplares INTEGER NOT NULL DEFAULT 1 CHECK(quantidade_exemplares>0),
 criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX livros_titulo ON livros(titulo);
CREATE TABLE exemplares (
 id BIGSERIAL PRIMARY KEY, livro_id BIGINT NOT NULL REFERENCES livros(id) ON DELETE CASCADE,
 codigo_exemplar VARCHAR(80) NOT NULL UNIQUE, situacao VARCHAR(20) NOT NULL DEFAULT 'DISPONIVEL'
);
CREATE TABLE reservas (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id), livro_id BIGINT NOT NULL REFERENCES livros(id),
 status VARCHAR(20) NOT NULL DEFAULT 'RESERVADO', reservado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 retirada_em TIMESTAMP, devolucao_prevista TIMESTAMP, devolucao_em TIMESTAMP, promovido_em TIMESTAMP, cancelado_em TIMESTAMP
);
CREATE TABLE historico (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id), livro_id BIGINT NOT NULL REFERENCES livros(id),
 reserva_id BIGINT REFERENCES reservas(id) ON DELETE SET NULL, retirada_em TIMESTAMP, devolucao_prevista TIMESTAMP,
 devolucao_em TIMESTAMP, criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE notificacoes (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 titulo VARCHAR(180) NOT NULL, mensagem VARCHAR(600) NOT NULL, lida SMALLINT NOT NULL DEFAULT 0,
 criada_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE biblioteca_horarios (
 dia_semana SMALLINT PRIMARY KEY, nome VARCHAR(20) NOT NULL, disponivel SMALLINT NOT NULL DEFAULT 1,
 atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE app_state (
 id SMALLINT PRIMARY KEY, data_json TEXT NOT NULL CHECK(jsonb_typeof(data_json::jsonb)='object'),
 atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE email_verificacoes (
 id CHAR(64) PRIMARY KEY, nome VARCHAR(180) NOT NULL, ra VARCHAR(30) NOT NULL UNIQUE,
 senha_hash VARCHAR(255) NOT NULL, email VARCHAR(180) NOT NULL UNIQUE, tipo VARCHAR(20) NOT NULL,
 codigo_hash VARCHAR(255) NOT NULL, tentativas SMALLINT NOT NULL DEFAULT 0, expira_em TIMESTAMP NOT NULL,
 reenviar_apos TIMESTAMP NOT NULL, solicitado_ip_hash CHAR(64) NOT NULL, criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE recuperacoes_senha (
 id CHAR(64) PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 codigo_hash VARCHAR(255) NOT NULL, tentativas SMALLINT NOT NULL DEFAULT 0, expira_em TIMESTAMP NOT NULL,
 token_hash CHAR(64), confirmado_em TIMESTAMP, token_expira_em TIMESTAMP, solicitado_ip_hash CHAR(64) NOT NULL,
 criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX recuperacoes_usuario ON recuperacoes_senha(usuario_id);
CREATE TABLE solicitacoes_professores (
 id BIGSERIAL PRIMARY KEY, usuario_id BIGINT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
 nome VARCHAR(180) NOT NULL, email VARCHAR(180) NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'PENDENTE' CHECK(status IN ('PENDENTE','APROVADA','RECUSADA')),
 solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, decidido_em TIMESTAMP,
 decidido_por BIGINT REFERENCES usuarios(id) ON DELETE SET NULL
);
CREATE INDEX solicitacoes_professores_status ON solicitacoes_professores(status, solicitado_em);
CREATE INDEX solicitacoes_professores_usuario ON solicitacoes_professores(usuario_id, solicitado_em);
CREATE TABLE web_sessions (id CHAR(64) PRIMARY KEY, payload TEXT NOT NULL, expires_at BIGINT NOT NULL);
CREATE INDEX web_sessions_expiry ON web_sessions(expires_at);
CREATE TABLE rate_limits (bucket CHAR(64) PRIMARY KEY, since_at BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
