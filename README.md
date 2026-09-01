# TecHUB Biblioteca Escolar

Sistema web funcional baseado no arquivo `TecHUB - Desenvolvimento.txt`.

## Como testar agora

Inicie o Apache e o MySQL no XAMPP e acesse `http://localhost/techub-biblioteca/`. O site usa PHP/MySQL como backend principal; o modo `index.html` aberto diretamente serve apenas como fallback local para demonstração.

Contas de demonstração:

- Aluna Ana Clara: RA `12345` · senha `123456789`
- Bibliotecária Haidê Augusta Rosa: RA `99999` · senha `111111111`

Na tela de login, o botão `Criar usuário` permite cadastrar um aluno com nome, RA de 5 dígitos e RG/senha sem limite fixo de tamanho, aceitando letras, números e símbolos. O RA vira o login e o RG vira a senha protegida.

O botão de sair encerra a sessão atual. Para restaurar os dados iniciais, remova os dados do site para esta página no navegador ou execute no console:

```js
localStorage.removeItem('techub-biblioteca-db-v1');
sessionStorage.removeItem('techub-biblioteca-user');
location.reload();
```

## Funcionalidades implementadas

- Página inicial com apresentação, busca e livros em destaque.
- Catálogo com busca por título, autor, assunto, editora, tombo e disponibilidade.
- Filtros por assunto e disponibilidade.
- Tela de detalhes com capa, sinopse, ano, páginas, número de tombo e exemplares; o ISBN não é exibido aos usuários.
- Login separado por perfil de aluno e bibliotecária.
- Área do aluno com reservas, fila de espera, notificações e histórico.
- Reserva de exemplar disponível e entrada automática na fila quando o livro está esgotado.
- Controle de exemplares baseado em reservas e empréstimos ativos.
- Painel ADM com métricas, livros, reservas, filas e usuários.
- Cadastro, edição, exclusão protegida e pesquisa de livros.
- Registro de retirada, devolução e prazo de 14 dias.
- Promoção automática do primeiro usuário da fila após uma devolução, com notificação.
- Cadastro e bloqueio/reativação de usuários.
- Exclusão direta de usuários pelo painel ADM, protegida contra contas com reservas, filas ou empréstimos ativos.
- Pesquisa administrativa sem perda de foco durante a digitação.
- Layout responsivo para celular.
- Senhas armazenadas no protótipo como hash SHA-256 quando o navegador permite Web Crypto.

## Estrutura

```text
techub-biblioteca/
├── index.html
├── assets/
│   └── favicon.png
├── style.css
├── app.js
├── README.md
├── php/
│   ├── api_mysql.php
│   ├── capa.php
│   ├── conexao.php
│   ├── config.example.php
│   ├── importar_banco_atual.php
│   ├── legado/
│   └── README.md
└── banco/
    ├── biblioteca.sql
    ├── Banco de dados Atual do Site.txt
    └── legado/
```

## Backend PHP/MySQL

O site usa `php/api_mysql.php` quando é aberto pelo Apache no XAMPP. Ele possui conexão PDO, sessão de login, compatibilidade com os hashes antigos e estado persistido no MySQL. O arquivo `banco/biblioteca.sql` contém o esquema normalizado para usuários, livros, exemplares, reservas, histórico, notificações e dias de atendimento.

Para instalar, copie `php/config.example.php` para `php/config.php`, importe `banco/biblioteca.sql` e execute `C:\xampp\php\php.exe importar_banco_atual.php` dentro da pasta `php`. O arquivo `banco/Banco de dados Atual do Site.txt` é a cópia do banco enviado e permanece como fonte de migração. O esquema usa `techub_biblioteca_site` para preservar bancos antigos.

## Segurança aplicada

- Sessão PHP com cookie `HttpOnly`, `SameSite=Lax`, modo estrito e regeneração do ID após o login.
- Token CSRF e validação de origem nas operações que alteram dados.
- Senhas novas com `password_hash()`; hashes SHA-256 antigos são atualizados para o formato seguro no primeiro login.
- Validação server-side de usuários, livros, reservas, notificações, capas e tamanho do corpo da requisição.
- Limitação temporária de tentativas de login por origem para reduzir força bruta.
- Usuários comuns só podem cancelar as próprias reservas e marcar as próprias notificações como lidas; ações administrativas exigem perfil `ADM`.
- Erros internos não retornam detalhes do banco para o navegador.
- O diretório do banco, o código legado e scripts de importação ficam bloqueados para acesso web.

O backend do projeto do 3º ano foi usado como referência de sessão, autorização e transações, mas não foi copiado como substituição: ele usa Node/SQLite e teria quebrado o banco MySQL e as funções específicas desta aplicação.
