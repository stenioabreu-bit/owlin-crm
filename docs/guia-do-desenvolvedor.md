# CRM Owlin Digital — Guia do desenvolvedor

Para quem vai mexer no código. O funcionamento das telas, o banco e os métodos de segurança estão no [manual](manual.md); este guia cobre o que você precisa para rodar, testar e entregar mudanças.

## Regra número 1: dados reais nunca saem do servidor

O sistema guarda dados de clientes reais (contatos, contratos, boletos, comprovantes). Esses dados ficam só na pasta `data/` do computador que roda o CRM em produção e **não estão neste repositório**.

- Nunca peça, copie ou envie o conteúdo de `data/` (banco `owlin.db`, `anexos/`, `segredo-sessao.txt`, `chave-credenciais.txt`, `logs/`).
- Para desenvolver e testar, use sempre a base fictícia gerada pelo script (seção "Rodar com dados de teste").
- `data/` e `dados-teste/` estão no `.gitignore`. Antes de cada commit, confira com `git status` que nenhum dos dois aparece.

## Requisitos

- **Node.js 24 LTS ou mais novo** (mínimo 22.13). O banco usa o SQLite embutido no Node (`node:sqlite`), que não existe em versões antigas. Confira com `node --version`.
- **Git**.
- Windows, Mac ou Linux. Não precisa instalar banco de dados, compilar nada nem configurar variáveis de ambiente.
- Editor: qualquer um. No VS Code, a extensão "EJS language support" ajuda nas telas.

## Instalação

```bash
git clone <url-do-repositório>
cd owlin-digital
npm install
```

## Rodar com dados de teste (o jeito certo de desenvolver)

```bash
npm run dados-teste
npm run teste
```

Testes automatizados (usam uma pasta temporária própria, nunca `data/` nem `dados-teste/`):

```bash
npm test
```

- O primeiro comando cria a pasta `dados-teste/` com uma base fictícia: 3 clientes, contratos, interações (incluindo tentativas sem resposta), health scores, parcelas, leads, uma tarefa e uma reunião de hoje.
- O segundo sobe o sistema usando essa base, em **http://localhost:3100**.
- Usuários de teste (senha de todos: `senha-teste-123`): `admin@teste.local`, `equipe@teste.local`, `leitura@teste.local` — um de cada nível de permissão.
- Para recomeçar do zero: pare o servidor (Ctrl+C), apague a pasta `dados-teste/` e rode `npm run dados-teste` de novo.

`npm start` (ou dois cliques em `Iniciar CRM.cmd`, como faz quem usa o sistema) sobe o sistema na porta 3000 com a pasta `data/` — é o modo de produção. Na sua máquina ele começa vazio e pede a criação de um administrador.

O servidor não recarrega sozinho: depois de alterar um arquivo `.js`, pare (Ctrl+C) e suba de novo. Mudanças em `.ejs` e `.css` aparecem só recarregando a página.

## Como o código está organizado

JavaScript puro em Node.js, renderizado no servidor, sem etapa de build:

```
server.js              Entrada: middlewares, rótulos usados nas telas (app.locals) e montagem das rotas
src/db.js              Abre o banco, cria as tabelas e aplica migrações
src/auth.js            Sessões, requireLogin, requireNivel e as regras de perfil de vendas (ehGestor, podeFechar,
                       requireGestor, requireDonoDoLead: lead de outra pessoa só o dono ou o gestor altera)
src/seguranca.js       2FA (TOTP), limite de tentativas, cabeçalhos, CSRF, redefinição de senha e auditoria
src/cofre.js           Criptografia das credenciais de integração
src/util.js            Regras: Health Score, tentativas sem resposta, parseMoeda
src/validador-site.js  Varredura do site dos leads e regras de produto sugerido
src/fila.js            Fila do time de vendas: base, cargas, tentativas, cadência, reciclagem, desqualificação,
                       reunião (show/no-show) e conversão com dossiê. Constantes no topo (CARGA, MAX_ATIVOS...)
src/vendas.js          Painel de vendas (indicadores por período), metas e contador de horas do expediente
src/rotas/*.js         Um arquivo por módulo (clientes, financeiro, comercial...)
src/rotas/pdf-builder.js  PDF Builder: API JSON + tela própria em /pdf-builder (CSP libera só as fontes do Google)
src/pdf-builder/       Motor das apresentações (motor.js, estilo.css), a tela (publico/, JS puro) e do-lead.js
                       (apresentação montada a partir de um lead; as funções montar* espelham as de publico/app.js)
src/vistas/*.ejs       As telas; partials/topo.ejs tem o menu lateral
public/style.css       Todo o estilo
scripts/               Dados de teste, inicialização em modo teste e o iniciar.js do atalho "Iniciar CRM.cmd"
test/                  Testes automatizados (npm test)
docs/                  Manual e este guia
```

Fluxo de uma requisição: navegador → rota em `src/rotas/` → consulta ou gravação via `db.prepare(...)` → `res.render('tela', dados)` → HTML pronto.

O PDF Builder é a exceção: uma tela em JS puro (`src/pdf-builder/publico/app.js`) que conversa com `/pdf-builder/api/*` em JSON. Os dados dele são arquivos YAML em `data/apresentacoes/` (biblioteca + empresas), não tabelas. O PDF é gerado pelo Playwright: no Windows usa o Edge do computador; na Railway, o Chromium instalado no Dockerfile. A biblioteca real não vai para o repositório (é público): os testes montam uma fictícia.

As regras do comercial vêm do quadro do Miro "Owlin: processos em sprints" (documento "Regras de negócio: time de vendas", RN-01 a RN-34). Os comentários citam o número da regra. `fila.aplicarRegras()` roda ao abrir a fila, ao pedir carga e de hora em hora (lead parado 15 dias volta para a base; reciclagem vencida volta como novo).

Os nomes no código estão em português (rotas, variáveis, tabelas, colunas). Mantenha o padrão.

## Receitas

### Nova tela ou módulo

1. Crie `src/rotas/<modulo>.js` com um `express.Router()`, seguindo um módulo existente (ex.: `tarefas.js`).
2. Proteja as rotas de escrita com `requireNivel('equipe')` e as exclusões com `requireNivel('admin')`. O login já é exigido para tudo que é montado depois de `requireLogin` em `server.js`.
3. Registre em `server.js`: `app.use(require('./src/rotas/<modulo>'))`.
4. Crie `src/vistas/<modulo>.ejs` começando com `include('partials/topo')` e terminando com `include('partials/rodape')`.
5. Adicione o link no menu em `src/vistas/partials/topo.ejs`.

### Mudar o banco

- **Tabela nova**: adicione o `CREATE TABLE IF NOT EXISTS` no bloco principal de `src/db.js`.
- **Coluna nova em tabela existente**: use `garantirColuna('tabela', 'coluna', 'TIPO')` em `src/db.js`. Ela só cria a coluna se não existir, então roda com segurança em toda inicialização.
- Nunca apague nem renomeie coluna sem combinar antes: a base de produção já tem dados.
- SQL sempre com parâmetros `?` — nunca concatene valor vindo do formulário dentro da string SQL.

### Rótulos e listas de opções

Os textos exibidos para status, tipos e níveis (ex.: `STATUS_PARCELA`, `TIPOS_REUNIAO`) ficam em `app.locals` no `server.js` e valem em todas as telas.

## Segurança: o que não pode quebrar

- Toda rota de escrita valida o nível no servidor (`requireNivel`). Esconder um botão na tela não é proteção.
- `requireLogin` relê o usuário no banco a cada requisição: nível e desativação valem na hora. Para derrubar as sessões de alguém, use `encerrarSessoesDe(id)` (`src/auth.js`); para trocar senha, `aplicarNovaSenha` (`src/seguranca.js`). Login sempre por `iniciarSessao` (gera ID de sessão novo).
- Ações de escrita vindas de outro site são recusadas por `protecaoCsrf` (`src/seguranca.js`), que confere os cabeçalhos `Sec-Fetch-Site`/`Origin`. Não remova; formulários não precisam de campo extra.
- Nas vistas, use `<%= %>` (escapa HTML). `<%- %>` só para incluir partials.
- Ações financeiras sensíveis (abono) exigem a senha de quem executa — mantenha.
- O validador de site recusa endereços internos (proteção contra SSRF em `src/validador-site.js`) — não remova.
- Toda ação POST de usuário logado é registrada na tabela `auditoria` automaticamente; campos com "senha", "credencial", "token" ou "segredo" no nome são gravados como `[oculto]`. Ao criar campo sensível, use um nome que contenha uma dessas palavras.
- Credenciais e senhas nunca vão para o código nem para o repositório.
- Credenciais de integração são gravadas com `cifrar()` e lidas com `decifrar()` (`src/cofre.js`). Nunca grave nem devolva para a tela o valor em texto, e não faça `SELECT *` em `integracoes` onde as credenciais não são necessárias.
- `xlsx` vem do canal oficial da SheetJS (URL fixa no `package.json`), não do registro npm, cuja versão está abandonada. Para atualizar, troque a URL pela versão nova listada em cdn.sheetjs.com e rode `npm install` e `npm test`.

## Antes de entregar uma mudança

1. Rode `npm test` — todos precisam passar. Se mexeu em login, sessão ou permissões, acrescente o teste em `test/seguranca.test.js`.
2. Teste com `npm run teste` logado como **admin**, **equipe** e **leitura** — confira que cada nível vê e faz só o que deve.
3. Olhe o terminal do servidor e `dados-teste/logs/erros.log`: nenhum erro novo.
4. Se mudou comportamento de tela, regra ou banco, atualize `docs/manual.md` na mesma entrega.
5. `git status`: nada de `data/`, `dados-teste/`, `node_modules/` ou `.zip`.

## Fluxo no GitHub

O repositório é privado. Não trabalhe direto na `main`:

```bash
git checkout -b nome-da-mudanca
```

Faça commits pequenos e com mensagem que diga o porquê, envie a branch e abra um Pull Request:

```bash
git push -u origin nome-da-mudanca
```

O Fernando revisa e faz o merge. Para atualizar o CRM de produção, ele roda no computador servidor `git pull`, depois `npm install` (se mudaram dependências) e reinicia o sistema — as migrações de banco são aplicadas sozinhas na inicialização.

## Limitações conhecidas (bom lugar para começar)

- Testes automatizados cobrem só autenticação, autorização e sessão (`test/`); o restante ainda é verificado à mão.
- CSP com 'unsafe-inline' por causa dos scripts dentro das telas.
- Migração planejada para Docker + PostgreSQL (caminho descrito no manual).
