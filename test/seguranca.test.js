// Testes de autenticação, autorização e proteção de sessão.
//   npm test
// Cada execução usa uma pasta temporária com dados fictícios; data/ nunca é tocada.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { iniciarAmbiente } = require('./ajuda');

let db, base, ids, navegador, logado, bcrypt, SENHA, encerrar;
let codigoTotp, gerarSegredoTotp, hashToken;

before(async () => {
  ({ db, base, ids, navegador, logado, bcrypt, SENHA, encerrar } = await iniciarAmbiente());
  ({ codigoTotp, gerarSegredoTotp, hashToken } = require('../src/seguranca'));
});

after(() => encerrar());

// Testes não acumulam bloqueios de tentativas entre si
beforeEach(() => db.prepare('DELETE FROM tentativas_login').run());

// ---- Autenticação ----

test('sem sessão, rota privada leva ao login', async () => {
  const r = await navegador().get('/clientes');
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.local, '/login');
});

test('login válido entra; senha incorreta é recusada com mensagem genérica', async () => {
  const n = await logado('equipe@teste.local');
  assert.strictEqual((await n.get('/clientes')).status, 200);

  const errado = await navegador().post('/login', { email: 'equipe@teste.local', senha: 'errada-123' });
  assert.strictEqual(errado.status, 401);
  assert.match(errado.texto, /E-mail ou senha incorretos/);
  const inexistente = await navegador().post('/login', { email: 'ninguem@teste.local', senha: 'errada-123' });
  assert.strictEqual(inexistente.status, 401);
  assert.match(inexistente.texto, /E-mail ou senha incorretos/);
});

test('o login troca o ID da sessão (sem fixação de sessão)', async () => {
  const n = await logado('equipe@teste.local');
  const antes = n.cookie();
  await n.post('/login', { email: 'equipe@teste.local', senha: SENHA });
  assert.ok(n.cookie());
  assert.notStrictEqual(n.cookie(), antes);
  // O ID antigo não vale mais
  const velho = await fetch(base + '/clientes', { headers: { cookie: antes }, redirect: 'manual' });
  assert.strictEqual(velho.headers.get('location'), '/login');
});

test('5 falhas seguidas bloqueiam o login por e-mail', async () => {
  const n = navegador();
  for (let i = 0; i < 5; i++) await n.post('/login', { email: 'leitura@teste.local', senha: 'errada-123' });
  const r = await n.post('/login', { email: 'leitura@teste.local', senha: SENHA });
  assert.strictEqual(r.status, 429);
});

test('logout encerra a sessão', async () => {
  const n = await logado('equipe@teste.local');
  await n.get('/logout');
  const r = await n.get('/clientes');
  assert.strictEqual(r.local, '/login');
});

test('com 2FA ativo, o login só termina com o código do aplicativo', async () => {
  const segredo = gerarSegredoTotp();
  db.prepare('UPDATE usuarios SET totp_ativo = 1, totp_segredo = ? WHERE id = ?').run(segredo, ids.leitura);
  try {
    const n = navegador();
    const r = await n.post('/login', { email: 'leitura@teste.local', senha: SENHA });
    assert.strictEqual(r.local, '/verificar-2fa');
    assert.strictEqual((await n.get('/clientes')).local, '/login');
    assert.strictEqual((await n.post('/verificar-2fa', { codigo: '000000' })).status, 401);
    const ok = await n.post('/verificar-2fa', { codigo: codigoTotp(segredo) });
    assert.strictEqual(ok.local, '/');
    assert.strictEqual((await n.get('/clientes')).status, 200);
  } finally {
    db.prepare('UPDATE usuarios SET totp_ativo = 0, totp_segredo = NULL WHERE id = ?').run(ids.leitura);
  }
});

// ---- Autorização ----

test('leitura não grava; equipe grava', async () => {
  const leitura = await logado('leitura@teste.local');
  assert.strictEqual((await leitura.post('/servicos', { nome: 'Serviço L' })).status, 403);
  const equipe = await logado('equipe@teste.local');
  assert.strictEqual((await equipe.post('/servicos', { nome: 'Serviço E' })).status, 302);
  assert.ok(db.prepare("SELECT 1 FROM servicos WHERE nome = 'Serviço E'").get());
  assert.ok(!db.prepare("SELECT 1 FROM servicos WHERE nome = 'Serviço L'").get());
});

test('equipe não acessa administração nem exclui', async () => {
  const n = await logado('equipe@teste.local');
  assert.strictEqual((await n.get('/usuarios')).status, 403);
  assert.strictEqual((await n.post('/usuarios', { nome: 'X', email: 'x@teste.local', senha: 'qualquer-123', nivel: 'admin' })).status, 403);
  assert.strictEqual((await n.post(`/usuarios/${ids.equipe}`, { nivel: 'admin', ativo: '1' })).status, 403);
  assert.strictEqual((await n.post(`/clientes/${ids.cliente}/excluir`)).status, 403);
  assert.strictEqual(db.prepare('SELECT nivel FROM usuarios WHERE id = ?').get(ids.equipe).nivel, 'equipe');
  assert.ok(db.prepare('SELECT 1 FROM clientes WHERE id = ?').get(ids.cliente));
});

test('administrador não rebaixa nem desativa a si mesmo', async () => {
  const n = await logado('admin@teste.local');
  await n.post(`/usuarios/${ids.admin}`, { nivel: 'leitura', ativo: '1' });
  await n.post(`/usuarios/${ids.admin}`, { nivel: 'admin', ativo: '0' });
  const u = db.prepare('SELECT nivel, ativo FROM usuarios WHERE id = ?').get(ids.admin);
  assert.deepStrictEqual({ ...u }, { nivel: 'admin', ativo: 1 });
});

test('rebaixar o nível vale na hora, sem novo login', async () => {
  const equipe = await logado('equipe@teste.local');
  const admin = await logado('admin@teste.local');
  await admin.post(`/usuarios/${ids.equipe}`, { nivel: 'leitura', ativo: '1' });
  try {
    assert.strictEqual((await equipe.post('/servicos', { nome: 'Depois de rebaixado' })).status, 403);
  } finally {
    db.prepare("UPDATE usuarios SET nivel = 'equipe' WHERE id = ?").run(ids.equipe);
  }
});

test('desativar o usuário derruba a sessão aberta e impede novo login', async () => {
  const equipe = await logado('equipe@teste.local');
  const admin = await logado('admin@teste.local');
  await admin.post(`/usuarios/${ids.equipe}`, { nivel: 'equipe', ativo: '0' });
  try {
    assert.strictEqual((await equipe.get('/clientes')).local, '/login');
    assert.strictEqual((await navegador().post('/login', { email: 'equipe@teste.local', senha: SENHA })).status, 401);
  } finally {
    db.prepare('UPDATE usuarios SET ativo = 1 WHERE id = ?').run(ids.equipe);
  }
  // Reativado, a sessão antiga continua inválida (é preciso entrar de novo)
  assert.strictEqual((await equipe.get('/clientes')).local, '/login');
  await logado('equipe@teste.local');
});

// ---- CSRF ----

test('ação de escrita vinda de outro site é bloqueada', async () => {
  const n = await logado('equipe@teste.local');
  const cross = await n.post('/servicos', { nome: 'CSRF 1' }, { 'sec-fetch-site': 'cross-site' });
  assert.strictEqual(cross.status, 403);
  const origem = await n.post('/servicos', { nome: 'CSRF 2' }, { 'sec-fetch-site': '', origin: 'https://atacante.invalid' });
  assert.strictEqual(origem.status, 403);
  assert.ok(!db.prepare("SELECT 1 FROM servicos WHERE nome LIKE 'CSRF%'").get());
  assert.ok(db.prepare("SELECT 1 FROM auditoria WHERE acao = 'bloqueado: requisição de outro site'").get());
  // Mesmo site, identificado só pelo Origin, passa
  const mesmo = await n.post('/servicos', { nome: 'CSRF ok' }, { 'sec-fetch-site': '', origin: base });
  assert.strictEqual(mesmo.status, 302);
});

// ---- Redefinição de senha ----

async function gerarLink(admin, usuarioId) {
  await admin.post(`/usuarios/${usuarioId}/redefinicao`);
  const tela = await admin.get('/usuarios');
  const m = tela.texto.match(/\/redefinir\/([0-9a-f]+)/);
  assert.ok(m, 'link de redefinição deve aparecer na tela');
  return m[1];
}

test('link de redefinição: guardado só como hash, uso único, derruba sessões', async () => {
  const admin = await logado('admin@teste.local');
  const sessaoAntiga = await logado('leitura@teste.local');
  const token = await gerarLink(admin, ids.leitura);

  assert.ok(!db.prepare('SELECT 1 FROM redefinicao_senha WHERE token = ?').get(token));
  assert.ok(db.prepare('SELECT 1 FROM redefinicao_senha WHERE token = ?').get(hashToken(token)));

  const anon = navegador();
  assert.strictEqual((await anon.get('/redefinir/' + token)).status, 200);
  const r = await anon.post('/redefinir/' + token, { senha: 'nova-senha-456', senha2: 'nova-senha-456' });
  assert.strictEqual(r.local, '/login');
  assert.strictEqual((await anon.get('/redefinir/' + token)).status, 410);
  assert.strictEqual((await sessaoAntiga.get('/clientes')).local, '/login');

  const novo = navegador();
  assert.strictEqual((await novo.post('/login', { email: 'leitura@teste.local', senha: 'nova-senha-456' })).local, '/');
  db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(bcrypt.hashSync(SENHA, 4), ids.leitura);
});

test('gerar um link novo invalida o anterior; link inválido é recusado', async () => {
  const admin = await logado('admin@teste.local');
  const primeiro = await gerarLink(admin, ids.leitura);
  const segundo = await gerarLink(admin, ids.leitura);
  assert.notStrictEqual(primeiro, segundo);
  assert.strictEqual((await navegador().get('/redefinir/' + primeiro)).status, 410);
  assert.strictEqual((await navegador().get('/redefinir/' + segundo)).status, 200);
  assert.strictEqual((await navegador().get('/redefinir/nao-e-token')).status, 410);
});

test('admin trocando a própria senha continua logado', async () => {
  const admin = await logado('admin@teste.local');
  await admin.post(`/usuarios/${ids.admin}`, { nivel: 'admin', ativo: '1', nova_senha: 'outra-senha-789' });
  assert.strictEqual((await admin.get('/usuarios')).status, 200);
  db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(bcrypt.hashSync(SENHA, 4), ids.admin);
});
