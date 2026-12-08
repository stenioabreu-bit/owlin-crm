// Testes do funil de leads e do envio de leads pelo programa de pesquisa (API com chave).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const XLSX = require('xlsx');
const { iniciarAmbiente } = require('./ajuda');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

function planilhaPesquisa(empresas) {
  const linhas = [['Nota', 'Empresa', 'Site', 'Segmento', 'Cidade', 'Análise', 'Telefone', 'E-mail'],
    ...empresas.map(([nota, nome]) => [String(nota), nome, nome.toLowerCase().replace(/\W+/g, '') + '.invalid', 'Fábrica', 'Cidade', 'PERFIL: x', '', ''])];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), 'Leads');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64');
}

const enviar = (chave, corpo) => fetch(amb.base + '/api/prospeccao/leads', {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(chave ? { authorization: 'Bearer ' + chave } : {}) },
  body: JSON.stringify(corpo)
});

async function criarChave(n) {
  const r = await n.post('/prospeccao/chaves', { nome: 'PC de teste' });
  assert.strictEqual(r.status, 302);
  const tela = await n.get('/prospeccao');
  const chave = tela.texto.match(/<code>(owl_[\w-]+)<\/code>/)[1];
  assert.doesNotMatch((await n.get('/prospeccao')).texto, /<code>owl_/, 'a chave aparece uma vez só');
  return chave;
}

test('programa envia a planilha com a chave e os leads entram no funil', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const chave = await criarChave(equipe);
  assert.ok(!amb.db.prepare('SELECT 1 FROM chaves_api WHERE hash = ?').get(chave), 'só o hash é guardado');

  const r = await enviar(chave, { arquivo: 'PESQUISA (Fábrica).xlsx', planilha: planilhaPesquisa([[90, 'Alfa Fictícia'], [40, 'Beta Fictícia']]) });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(await r.json(), { ok: true, importados: 2, duplicados: 0, vazios: 0 });
  const r2 = await enviar(chave, { arquivo: 'p.xlsx', planilha: planilhaPesquisa([[90, 'Alfa Fictícia']]) });
  assert.strictEqual((await r2.json()).duplicados, 1);

  const l = amb.db.prepare("SELECT * FROM leads WHERE empresa = 'Alfa Fictícia'").get();
  assert.strictEqual(l.origem, 'Pesquisa de leads');
  assert.strictEqual(l.responsavel_id, amb.ids.equipe);

  const funil = await equipe.get('/comercial');
  assert.match(funil.texto, /class="funil"/);
  assert.ok(funil.texto.indexOf('Alfa Fictícia') < funil.texto.indexOf('Beta Fictícia'), 'maior nota primeiro');
  assert.match((await equipe.get('/prospeccao')).texto, /PESQUISA \(Fábrica\)\.xlsx/);
});

test('chave errada, revogada ou planilha estranha são recusadas', async () => {
  assert.strictEqual((await enviar(null, {})).status, 401);
  assert.strictEqual((await enviar('owl_errada', {})).status, 401);
  amb.db.prepare('DELETE FROM tentativas_login').run();

  const equipe = await amb.logado('equipe@teste.local');
  const chave = await criarChave(equipe);
  assert.strictEqual((await enviar(chave, { planilha: Buffer.from('oi').toString('base64') })).status, 400);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Nome'], ['X']]), 'A');
  assert.strictEqual((await enviar(chave, { planilha: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64') })).status, 400);

  const id = amb.db.prepare('SELECT id FROM chaves_api ORDER BY id DESC').get().id;
  await equipe.post(`/prospeccao/chaves/${id}/revogar`);
  assert.strictEqual((await enviar(chave, { planilha: planilhaPesquisa([[1, 'Gama']]) })).status, 401);
  amb.db.prepare('DELETE FROM tentativas_login').run();
});

test('chave de quem virou leitura ou foi desativado para de funcionar', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const chave = await criarChave(equipe);
  amb.db.prepare("UPDATE usuarios SET nivel = 'leitura' WHERE id = ?").run(amb.ids.equipe);
  assert.strictEqual((await enviar(chave, { planilha: planilhaPesquisa([[1, 'Delta']]) })).status, 401);
  amb.db.prepare("UPDATE usuarios SET nivel = 'equipe' WHERE id = ?").run(amb.ids.equipe);
  amb.db.prepare('DELETE FROM tentativas_login').run();
  // leitura não cria chave
  const leitura = await amb.logado('leitura@teste.local');
  assert.strictEqual((await leitura.post('/prospeccao/chaves', { nome: 'x' })).status, 403);
});

test('funil: mover de etapa pelo arrastar (JSON) e próximo passo na ficha', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const id = amb.db.prepare("SELECT id FROM leads WHERE empresa = 'Alfa Fictícia'").get().id;
  const r = await fetch(`${amb.base}/comercial/${id}/status`, {
    method: 'POST',
    headers: { cookie: equipe.cookie(), 'sec-fetch-site': 'same-origin', accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'status=em_contato'
  });
  assert.deepStrictEqual(await r.json(), { ok: true, status: 'em_contato' });
  const ficha = await equipe.get(`/comercial/${id}`);
  assert.match(ficha.texto, /Próximo passo/);
  assert.match(ficha.texto, /\/pdf-builder#nova\?nome=Alfa%20Fict%C3%ADcia/, 'atalho para montar a apresentação');
  assert.match(ficha.texto, /Enviei a proposta/);

  const lista = await equipe.get('/comercial?ver=lista');
  assert.match(lista.texto, /tabela-leads/);
});
