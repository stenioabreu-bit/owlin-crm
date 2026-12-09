// Backup (só administrador): .zip com o banco consistente, anexos e a chave; sem o segredo da sessão.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { DatabaseSync } = require('node:sqlite');
const { iniciarAmbiente } = require('./ajuda');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

test('administrador baixa o backup; os demais não', async () => {
  amb.db.prepare("INSERT INTO leads (empresa, status) VALUES ('Backup Fictício', 'novo')").run();
  const dirAnexos = path.join(amb.dir, 'anexos');
  fs.mkdirSync(dirAnexos, { recursive: true });
  fs.writeFileSync(path.join(dirAnexos, 'contrato-ficticio.txt'), 'conteúdo fictício');

  const equipe = await amb.logado('equipe@teste.local');
  assert.strictEqual((await equipe.get('/backup')).status, 403);
  assert.strictEqual((await equipe.post('/backup', {})).status, 403);

  const adm = await amb.logado('admin@teste.local');
  assert.match((await adm.get('/')).texto, /Backup da semana/, 'lembrete sem backup recente');
  assert.match((await adm.get('/backup')).texto, /Nenhum backup baixado ainda/);
  const r = await fetch(`${amb.base}/backup`, {
    method: 'POST',
    headers: { cookie: adm.cookie(), 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' },
    body: ''
  });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('content-type'), 'application/zip');
  assert.match(r.headers.get('content-disposition'), /attachment; filename="owlin-crm-backup-\d{4}-\d{2}-\d{2}-\d{4}\.zip"/);
  const zip = new AdmZip(Buffer.from(await r.arrayBuffer()));
  const nomes = zip.getEntries().map((e) => e.entryName.split(String.fromCharCode(92)).join('/'));
  for (const n of ['owlin.db', 'chave-credenciais.txt', 'anexos/contrato-ficticio.txt', 'LEIA-ME.txt']) assert.ok(nomes.includes(n), `${n} no backup`);
  assert.ok(!nomes.some((n) => /segredo-sessao|owlin\.db-(wal|shm)/.test(n)), 'sem segredo da sessão nem WAL');

  // O banco do backup abre e tem os dados
  const arq = path.join(amb.dir, 'restaurado.db');
  fs.writeFileSync(arq, zip.getEntry('owlin.db').getData());
  const copia = new DatabaseSync(arq);
  assert.strictEqual(copia.prepare("SELECT COUNT(*) AS n FROM leads WHERE empresa = 'Backup Fictício'").get().n, 1);
  copia.close();

  assert.match((await adm.get('/backup')).texto, /Admin/);
  assert.doesNotMatch((await adm.get('/')).texto, /Backup da semana/);
});
