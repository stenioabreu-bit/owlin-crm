// Apoio aos testes: sobe o CRM numa pasta temporária com usuários fictícios
// (um de cada nível) e oferece um "navegador" mínimo com cookie de sessão.
// Cada arquivo de teste roda em processo próprio, com banco próprio.
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SENHA = 'senha-teste-123';

async function iniciarAmbiente({ semUsuarios = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owlin-teste-'));
  process.env.DADOS_DIR = dir;
  delete process.env.CHAVE_CREDENCIAIS;

  const bcrypt = require('bcryptjs');
  const { db } = require('../src/db');
  const app = require('../server');

  const ids = {};
  if (!semUsuarios) {
    const hash = bcrypt.hashSync(SENHA, 4);
    const ins = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, nivel) VALUES (?, ?, ?, ?)');
    ids.admin = ins.run('Admin', 'admin@teste.local', hash, 'admin').lastInsertRowid;
    ids.equipe = ins.run('Equipe', 'equipe@teste.local', hash, 'equipe').lastInsertRowid;
    ids.leitura = ins.run('Leitura', 'leitura@teste.local', hash, 'leitura').lastInsertRowid;
    ids.cliente = db.prepare("INSERT INTO clientes (nome) VALUES ('Cliente Fictício')").run().lastInsertRowid;
  }

  const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${servidor.address().port}`;

  // Navegador mínimo: guarda o cookie de sessão e envia os cabeçalhos de um formulário do próprio site.
  function navegador() {
    let cookie = '';
    async function req(metodo, caminho, corpo, cabecalhos = {}) {
      const h = { 'sec-fetch-site': 'same-origin', ...cabecalhos };
      if (cookie) h.cookie = cookie;
      let body;
      if (corpo instanceof FormData) {
        body = corpo;
      } else if (corpo) {
        body = new URLSearchParams(corpo).toString();
        h['content-type'] = 'application/x-www-form-urlencoded';
      }
      const r = await fetch(base + caminho, { method: metodo, headers: h, body, redirect: 'manual' });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0];
      return { status: r.status, local: r.headers.get('location'), cookieBruto: sc, texto: await r.text() };
    }
    return {
      get: (c, h) => req('GET', c, null, h),
      post: (c, corpo, h) => req('POST', c, corpo || {}, h),
      cookie: () => cookie
    };
  }

  async function logado(email) {
    const n = navegador();
    const r = await n.post('/login', { email, senha: SENHA });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.local, '/');
    return n;
  }

  function encerrar() {
    servidor.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { db, base, ids, dir, navegador, logado, encerrar, bcrypt, SENHA };
}

module.exports = { iniciarAmbiente };
