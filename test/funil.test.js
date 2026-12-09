// Testes do funil de leads, da nota por faixa e do preenchimento de contatos pela validação.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { iniciarAmbiente } = require('./ajuda');
const { extrairContatos, contatosDasObservacoes, planoPreenchimento } = require('../src/contatos-site');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

const novoLead = (empresa, obs, extra = {}) => amb.db.prepare(
  'INSERT INTO leads (empresa, site, observacoes, status) VALUES (?, ?, ?, ?)'
).run(empresa, extra.site || null, obs, extra.status || 'novo').lastInsertRowid;

test('nota com cor por faixa: 80+ verde, 50-79 amarela, até 49 vermelha', async () => {
  novoLead('Alta Fictícia', 'Nota: 85');
  novoLead('Média Fictícia', 'Nota: 50');
  novoLead('Baixa Fictícia', 'Nota: 49');
  const n = await amb.logado('equipe@teste.local');
  const funil = (await n.get('/comercial')).texto;
  assert.match(funil, /class="nota verde"[^>]*>85</);
  assert.match(funil, /class="nota amarela"[^>]*>50</);
  assert.match(funil, /class="nota vermelha"[^>]*>49</);
  assert.ok(funil.indexOf('Alta Fictícia') < funil.indexOf('Baixa Fictícia'), 'maior nota primeiro');
  assert.match((await n.get('/comercial?ver=lista')).texto, /class="nota verde"/);
  assert.doesNotMatch(funil, /prospeccao/, 'a Prospecção saiu do CRM');
  assert.strictEqual((await n.get('/prospeccao')).status, 404);
});

test('arrastar no funil muda a etapa (JSON) e a ficha mostra o próximo passo', async () => {
  const id = novoLead('Arrasto Fictício', 'Nota: 70');
  const n = await amb.logado('equipe@teste.local');
  const r = await fetch(`${amb.base}/comercial/${id}/status`, {
    method: 'POST',
    headers: { cookie: n.cookie(), 'sec-fetch-site': 'same-origin', accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'status=em_contato'
  });
  assert.deepStrictEqual(await r.json(), { ok: true, status: 'em_contato' });
  const ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /Próximo passo/);
  assert.match(ficha, /\/pdf-builder#nova\?nome=Arrasto%20Fict%C3%ADcio/);
  assert.match(ficha, /class="nota amarela"[^>]*>Nota 70</);
});

test('acha contatos no HTML do site', () => {
  const html = `
    <a href="mailto:contato@loja-ficticia.invalid?subject=oi">fale</a>
    <a href="tel:+5566999990000">ligue</a>
    <a href="https://wa.me/5566988887777">zap</a>
    <a href="https://www.instagram.com/lojaficticia/">insta</a>
    <a href="https://instagram.com/p/abc123">post</a>
    <a href="https://www.facebook.com/sharer/sharer.php?u=x">compartilhar</a>
    <a href="https://facebook.com/LojaFicticia">face</a>
    <a href="https://www.linkedin.com/company/loja-ficticia">li</a>
    <a href="https://www.youtube.com/@lojaficticia">yt</a>
    <a href="https://maps.app.goo.gl/abc">mapa</a>
    <a href="/contato">Contato</a>
    <img src="logo@2x.png"> <p>vendas&#64;loja-ficticia.invalid · CNPJ 12.345.678/0001-90</p>`;
  const c = extrairContatos(html, 'https://loja-ficticia.invalid/');
  assert.deepStrictEqual(c.emails, ['contato@loja-ficticia.invalid', 'vendas@loja-ficticia.invalid']);
  assert.deepStrictEqual(c.telefones, ['(66) 99999-0000']);
  assert.deepStrictEqual(c.whatsapp, ['(66) 98888-7777']);
  assert.strictEqual(c.redes.instagram, 'https://instagram.com/lojaficticia');
  assert.strictEqual(c.redes.facebook, 'https://facebook.com/LojaFicticia');
  assert.strictEqual(c.redes.linkedin, 'https://linkedin.com/company/loja-ficticia');
  assert.strictEqual(c.redes.youtube, 'https://youtube.com/@lojaficticia');
  assert.ok(c.redes.google_business.startsWith('https://maps.app.goo.gl/'));
  assert.strictEqual(c.cnpj, '12.345.678/0001-90');
  assert.deepStrictEqual(c.paginasContato, ['https://loja-ficticia.invalid/contato']);
});

test('preenche só os campos vazios e usa os sócios e o contato da Receita da pesquisa', () => {
  const obs = contatosDasObservacoes('Nota: 90\nSócios: MARIA DA SILVA (Sócio); JOAO DOS SANTOS (Sócio-Administrador)\nContato na Receita: (11) 3000-1000, receita@ficticia.invalid');
  assert.strictEqual(obs.nome, 'Joao dos Santos');
  const site = extrairContatos('<a href="mailto:oi@ficticia.invalid">x</a><a href="https://wa.me/5511977776666">z</a><a href="https://instagram.com/ficticia">i</a>', 'https://ficticia.invalid');
  const lead = { site: 'ficticia.invalid', telefone: '(11) 2222-3333', email: '', instagram: '', observacoes: 'Nota: 90' };
  const p = planoPreenchimento(lead, site, obs);
  assert.deepStrictEqual(p.campos, { nome: 'Joao dos Santos', email: 'oi@ficticia.invalid', instagram: 'https://instagram.com/ficticia' });
  assert.ok(!('telefone' in p.campos), 'não troca o que já está preenchido');
  assert.deepStrictEqual(p.observacoesExtras, ['WhatsApp (site): (11) 97777-6666']);
  // sem site: usa o que veio da pesquisa
  const semSite = planoPreenchimento({ observacoes: '' }, null, obs);
  assert.strictEqual(semSite.campos.telefone, '(11) 3000-1000');
  assert.strictEqual(semSite.campos.email, 'receita@ficticia.invalid');
});

test('validar um lead sem site preenche pelos dados da pesquisa', async () => {
  const id = novoLead('Sem Site Fictícia', 'Nota: 60\nSócios: ANA PEREIRA (Sócio-Administrador)\nWhatsApp: (21) 98888-1111');
  const n = await amb.logado('equipe@teste.local');
  const r = await n.post(`/comercial/${id}/validar`);
  assert.strictEqual(r.status, 302);
  const l = amb.db.prepare('SELECT nome, telefone, status FROM leads WHERE id = ?').get(id);
  assert.strictEqual(l.nome, 'Ana Pereira');
  assert.strictEqual(l.telefone, '(21) 98888-1111');
  assert.strictEqual(l.status, 'validado');
});
