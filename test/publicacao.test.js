// Testes do primeiro acesso e do que a hospedagem (Railway) precisa.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { iniciarAmbiente } = require('./ajuda');

let amb, seg;
before(async () => {
  amb = await iniciarAmbiente({ semUsuarios: true });
  seg = require('../src/seguranca');
});
after(() => amb.encerrar());

const ADMIN = { nome: 'Primeiro Admin', email: 'primeiro@teste.local', senha: 'senha-forte-123', senha2: 'senha-forte-123' };

test('verificação de saúde responde sem login', async () => {
  const r = await amb.navegador().get('/saude');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.texto, 'ok');
});

test('sem usuários, tudo leva ao primeiro acesso', async () => {
  assert.strictEqual((await amb.navegador().get('/clientes')).local, '/setup');
  assert.strictEqual((await amb.navegador().get('/setup')).status, 200);
});

test('primeiro acesso exige o código do servidor', async () => {
  const n = amb.navegador();
  const sem = await n.post('/setup', ADMIN);
  assert.strictEqual(sem.status, 401);
  const errado = await n.post('/setup', { ...ADMIN, codigo: 'AAAA-AAAA-AAAA' });
  assert.strictEqual(errado.status, 401);
  assert.match(errado.texto, /value="primeiro@teste.local"/, 'mantém o que foi preenchido');
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n, 0);
  amb.db.prepare('DELETE FROM tentativas_login').run();

  const codigo = seg.codigoPrimeiroAcesso().match(/.{4}/g).join('-').toLowerCase(); // aceita minúsculas e hífens
  const ok = await n.post('/setup', { ...ADMIN, codigo });
  assert.strictEqual(ok.local, '/login');
  const u = amb.db.prepare('SELECT nivel FROM usuarios WHERE email = ?').get('primeiro@teste.local');
  assert.strictEqual(u.nivel, 'admin');

  // Depois de criado, o primeiro acesso fecha
  assert.strictEqual((await amb.navegador().get('/setup')).local, '/login');
  const outro = await amb.navegador().post('/setup', { ...ADMIN, email: 'intruso@teste.local', codigo });
  assert.strictEqual(outro.local, '/login');
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n, 1);
});

test('atrás de HTTPS (hospedagem), o cookie de sessão sai com Secure', async () => {
  const n = amb.navegador();
  const https = await n.post('/login', { email: 'primeiro@teste.local', senha: 'senha-forte-123' }, { 'x-forwarded-proto': 'https' });
  assert.strictEqual(https.local, '/');
  assert.match(https.cookieBruto, /Secure/i);
  const http = await amb.navegador().post('/login', { email: 'primeiro@teste.local', senha: 'senha-forte-123' });
  assert.doesNotMatch(http.cookieBruto, /Secure/i);
});

function abrirBanco(env) {
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', "require('./src/db')"], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }
  });
}

test('na Railway sem volume, o CRM se recusa a subir (dados seriam apagados)', () => {
  const r = abrirBanco({ RAILWAY_ENVIRONMENT_NAME: 'production' });
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /precisa de um volume/);
});

test('na Railway com volume, os dados vão para o volume', () => {
  const vol = fs.mkdtempSync(path.join(os.tmpdir(), 'owlin-volume-'));
  try {
    const r = abrirBanco({ RAILWAY_ENVIRONMENT_NAME: 'production', RAILWAY_VOLUME_MOUNT_PATH: vol });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(vol, 'owlin.db')));
    assert.ok(fs.existsSync(path.join(vol, 'chave-credenciais.txt')));
  } finally {
    fs.rmSync(vol, { recursive: true, force: true });
  }
});
