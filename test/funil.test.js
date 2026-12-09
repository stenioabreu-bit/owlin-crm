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
  const mover = (status) => fetch(`${amb.base}/comercial/${id}/status`, {
    method: 'POST',
    headers: { cookie: n.cookie(), 'sec-fetch-site': 'same-origin', accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: 'status=' + status
  });
  // Sem nenhum contato registrado, "Em contato" pede a tabulação (não fica "Em contato" com 0 de 8)
  let r = await mover('em_contato');
  assert.strictEqual(r.status, 409);
  assert.strictEqual((await r.json()).tabular, true);
  assert.strictEqual(amb.db.prepare('SELECT status FROM leads WHERE id = ?').get(id).status, 'novo');
  // O diálogo do funil registra a tentativa e volta para o funil
  r = await n.post(`/comercial/${id}/tentativa`, { canal: 'ligacao', resultado: 'contato_realizado', falou_com: 'Ana, recepção', voltar: '/comercial?de=meus' });
  assert.strictEqual(r.local, '/comercial?de=meus');
  assert.strictEqual(amb.db.prepare('SELECT status FROM leads WHERE id = ?').get(id).status, 'em_contato');
  assert.deepStrictEqual(await (await mover('proposta')).json(), { ok: true, status: 'proposta' });
  assert.deepStrictEqual(await (await mover('em_contato')).json(), { ok: true, status: 'em_contato' }, 'voltar com contato já feito pode');
  const ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /Próximo passo/);
  assert.match(ficha, new RegExp(`action="/comercial/${id}/apresentacao"`), 'botão de montar a apresentação');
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
  assert.deepStrictEqual(p.campos, {
    nome: 'Joao dos Santos', email: 'oi@ficticia.invalid', instagram: 'https://instagram.com/ficticia',
    whatsapp: '(11) 97777-6666', whatsapp_origem: 'divulgado no site'
  });
  assert.ok(!('telefone' in p.campos), 'não troca o que já está preenchido');
  assert.deepStrictEqual(p.observacoesExtras, []);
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
  const l = amb.db.prepare('SELECT nome, whatsapp, whatsapp_origem, status FROM leads WHERE id = ?').get(id);
  assert.strictEqual(l.nome, 'Ana Pereira');
  assert.strictEqual(l.whatsapp, '(21) 98888-1111');
  assert.strictEqual(l.whatsapp_origem, 'pesquisa, não confirmado');
  assert.strictEqual(l.status, 'validado');
});

const { tipoTelefone, linkWhatsapp } = require('../src/contatos-site');

test('WhatsApp: celular abre, fixo e 0800 não (salvo fixo divulgado pela empresa)', () => {
  assert.strictEqual(tipoTelefone('(65) 3682-3377'), 'fixo');
  assert.strictEqual(tipoTelefone('(66) 99637-0548'), 'celular');
  assert.strictEqual(tipoTelefone('0800 123 4567'), '0800');
  assert.strictEqual(tipoTelefone('(00) 99999-9999'), 'invalido');
  assert.strictEqual(linkWhatsapp('+55 (66) 99637-0548'), 'https://wa.me/5566996370548');
  assert.strictEqual(linkWhatsapp('(65) 3682-3377'), null);
  assert.strictEqual(linkWhatsapp('(65) 3682-3377', { aceitaFixo: true }), 'https://wa.me/556536823377');
  assert.strictEqual(linkWhatsapp('0800 123 4567', { aceitaFixo: true }), null);
});

test('ficha: fixo vira "Ligar", e o WhatsApp do site troca o celular não confirmado', async () => {
  const n = await amb.logado('equipe@teste.local');
  const fixo = amb.db.prepare("INSERT INTO leads (empresa, telefone, status) VALUES ('Fixo Fictício', '(65) 3682-3377', 'validado')").run().lastInsertRowid;
  const fichaFixo = (await n.get(`/comercial/${fixo}`)).texto;
  assert.doesNotMatch(fichaFixo, /wa\.me/, 'sem botão de WhatsApp para fixo');
  assert.match(fichaFixo, /Ligar \(fixo\)/);
  assert.match(fichaFixo, /Sem WhatsApp conhecido/);

  const cel = amb.db.prepare("INSERT INTO leads (empresa, telefone, status) VALUES ('Celular Fictício', '(65) 99999-1234', 'validado')").run().lastInsertRowid;
  const fichaCel = (await n.get(`/comercial/${cel}`)).texto;
  assert.match(fichaCel, /href="https:\/\/wa\.me\/5565999991234"/);
  assert.match(fichaCel, /não confirmado/);

  const p = planoPreenchimento({ whatsapp: '(65) 99999-1234', whatsapp_origem: 'celular, não confirmado' },
    { emails: [], telefones: [], whatsapp: ['(65) 98888-0000'], redes: {} }, null);
  assert.deepStrictEqual(p.campos, { whatsapp: '(65) 98888-0000', whatsapp_origem: 'divulgado no site' });
  const manual = planoPreenchimento({ whatsapp: '(65) 99999-1234', whatsapp_origem: 'informado manualmente' },
    { emails: [], telefones: [], whatsapp: ['(65) 98888-0000'], redes: {} }, null);
  assert.ok(!('whatsapp' in manual.campos), 'não troca o que a equipe informou');

  // editar o WhatsApp na ficha marca como informado manualmente
  await n.post(`/comercial/${cel}`, { empresa: 'Celular Fictício', telefone: '(65) 99999-1234', whatsapp: '(65) 97777-1111' });
  const l = amb.db.prepare('SELECT whatsapp, whatsapp_origem FROM leads WHERE id = ?').get(cel);
  assert.deepStrictEqual({ ...l }, { whatsapp: '(65) 97777-1111', whatsapp_origem: 'informado manualmente' });
});

test('administrador exclui um lead pela ficha e vários pela lista; os outros níveis não', async () => {
  const ids = ['Excluir A', 'Excluir B', 'Excluir C', 'Fica D'].map((e) => novoLead(e, null));
  const equipe = await amb.logado('equipe@teste.local');
  assert.doesNotMatch((await equipe.get('/comercial?ver=lista')).texto, /name="ids"/, 'equipe não vê as caixas de marcar');
  assert.doesNotMatch((await equipe.get(`/comercial/${ids[0]}`)).texto, /Excluir lead/);
  assert.strictEqual((await equipe.post('/comercial/excluir', { ids: String(ids[0]) })).status, 403);
  assert.strictEqual((await equipe.post(`/comercial/${ids[0]}/excluir`)).status, 403);

  const admin = await amb.logado('admin@teste.local');
  assert.match((await admin.get('/comercial?ver=lista')).texto, new RegExp(`name="ids" value="${ids[0]}"`));
  assert.match((await admin.get(`/comercial/${ids[0]}`)).texto, /Excluir lead/);

  const r = await admin.post(`/comercial/${ids[0]}/excluir`);
  assert.strictEqual(r.local, '/comercial');
  // vários: o corpo repete "ids" como um formulário com caixas marcadas
  const corpo = new URLSearchParams([['ids', String(ids[1])], ['ids', String(ids[2])], ['voltar', '/comercial?ver=lista&q=Excluir']]);
  const v = await fetch(amb.base + '/comercial/excluir', {
    method: 'POST', redirect: 'manual',
    headers: { cookie: admin.cookie(), 'sec-fetch-site': 'same-origin', 'content-type': 'application/x-www-form-urlencoded' },
    body: corpo.toString()
  });
  assert.strictEqual(v.headers.get('location'), '/comercial?ver=lista&q=Excluir');
  const restantes = amb.db.prepare(`SELECT empresa FROM leads WHERE id IN (${ids.join(',')})`).all().map((l) => l.empresa);
  assert.deepStrictEqual(restantes, ['Fica D']);
  const log = amb.db.prepare("SELECT detalhe FROM auditoria WHERE acao = 'excluiu leads' ORDER BY id DESC").get();
  assert.match(log.detalhe, /^2: Excluir B; Excluir C$/);

  // redirecionamento só para dentro do Comercial
  const fora = await admin.post('/comercial/excluir', { ids: String(ids[3]), voltar: '//site-de-fora.invalid' });
  assert.strictEqual(fora.local, '/comercial?ver=lista');
});
