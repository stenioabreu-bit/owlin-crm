// Testes das credenciais de integração: gravadas cifradas, nunca reexibidas,
// só o administrador altera, e migração das credenciais antigas em texto.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { iniciarAmbiente } = require('./ajuda');

let amb, cofre;
const CRED = '{"client_email":"robo@exemplo.invalid","private_key":"CHAVE-FICTICIA-123"}';

before(async () => {
  amb = await iniciarAmbiente();
  cofre = require('../src/cofre');
});
after(() => amb.encerrar());

test('cifrar e decifrar: ida e volta, IV aleatório e detecção de adulteração', () => {
  const a = cofre.cifrar(CRED);
  const b = cofre.cifrar(CRED);
  assert.ok(a.startsWith('enc:v1:'));
  assert.ok(!a.includes('CHAVE-FICTICIA'));
  assert.notStrictEqual(a, b);
  assert.strictEqual(cofre.decifrar(a), CRED);
  assert.strictEqual(cofre.cifrar(''), null);
  assert.strictEqual(cofre.decifrar(null), null);

  const bruto = Buffer.from(a.slice(7), 'base64');
  bruto[bruto.length - 1] ^= 1;
  assert.throws(() => cofre.decifrar('enc:v1:' + bruto.toString('base64')));
  assert.throws(() => cofre.decifrar('texto puro'));
});

test('a chave fica fora do banco, em arquivo próprio', () => {
  const arq = path.join(amb.dir, 'chave-credenciais.txt');
  assert.ok(fs.existsSync(arq));
  assert.strictEqual(Buffer.from(fs.readFileSync(arq, 'utf8'), 'base64').length, 32);
});

test('admin salva credenciais: banco guarda cifrado, tela nunca reexibe', async () => {
  const admin = await amb.logado('admin@teste.local');
  const r = await admin.post('/integracoes', {
    cliente_id: amb.ids.cliente, provedor: 'gsc', nome: 'GSC', status: 'configurada', credenciais: CRED, config: '{"site":"x"}'
  });
  assert.strictEqual(r.status, 302);
  const linha = amb.db.prepare("SELECT id, credenciais FROM integracoes WHERE provedor = 'gsc'").get();
  assert.ok(cofre.estaCifrado(linha.credenciais));
  assert.strictEqual(cofre.decifrar(linha.credenciais), CRED);

  const tela = await admin.get(`/integracoes/${linha.id}/editar`);
  assert.strictEqual(tela.status, 200);
  assert.ok(!tela.texto.includes('CHAVE-FICTICIA'));
  assert.ok(!tela.texto.includes('enc:v1:'));
  assert.match(tela.texto, /Há credenciais salvas/);

  // Campo vazio mantém as credenciais; texto novo substitui (cifrado)
  await admin.post(`/integracoes/${linha.id}`, { nome: 'GSC 2', status: 'configurada', credenciais: '', config: '' });
  assert.strictEqual(cofre.decifrar(amb.db.prepare('SELECT credenciais FROM integracoes WHERE id = ?').get(linha.id).credenciais), CRED);
  await admin.post(`/integracoes/${linha.id}`, { nome: 'GSC 2', status: 'configurada', credenciais: '{"novo":1}', config: '' });
  const depois = amb.db.prepare('SELECT credenciais FROM integracoes WHERE id = ?').get(linha.id).credenciais;
  assert.ok(cofre.estaCifrado(depois));
  assert.strictEqual(cofre.decifrar(depois), '{"novo":1}');

  // Listas e ficha do cliente não carregam o conteúdo das credenciais
  for (const p of ['/integracoes', `/clientes/${amb.ids.cliente}`]) {
    const t = await admin.get(p);
    assert.strictEqual(t.status, 200);
    assert.ok(!t.texto.includes('enc:v1:'));
  }
  // Auditoria grava o campo como [oculto]
  const aud = amb.db.prepare("SELECT detalhe FROM auditoria WHERE acao = 'POST /integracoes'").get();
  assert.match(aud.detalhe, /\[oculto\]/);
  assert.ok(!aud.detalhe.includes('CHAVE-FICTICIA'));
});

test('equipe não cria nem altera conexões', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const r = await equipe.post('/integracoes', { cliente_id: amb.ids.cliente, provedor: 'ga4', credenciais: CRED });
  assert.strictEqual(r.status, 403);
  assert.ok(!amb.db.prepare("SELECT 1 FROM integracoes WHERE provedor = 'ga4'").get());
});

test('migração cifra credenciais antigas gravadas em texto', () => {
  const id = amb.db.prepare("INSERT INTO integracoes (cliente_id, provedor, credenciais) VALUES (?, 'gtm', ?)")
    .run(amb.ids.cliente, CRED).lastInsertRowid;
  cofre.migrarCredenciais(amb.db);
  const v = amb.db.prepare('SELECT credenciais FROM integracoes WHERE id = ?').get(id).credenciais;
  assert.ok(cofre.estaCifrado(v));
  assert.strictEqual(cofre.decifrar(v), CRED);
  // Rodar de novo não cifra duas vezes
  cofre.migrarCredenciais(amb.db);
  assert.strictEqual(amb.db.prepare('SELECT credenciais FROM integracoes WHERE id = ?').get(id).credenciais, v);
});
