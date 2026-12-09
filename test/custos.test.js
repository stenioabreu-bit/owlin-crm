// Custos mensais (só administrador) e a saudação variada do Painel.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { iniciarAmbiente } = require('./ajuda');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

test('custos mensais: só administrador vê; total, anual dividido por 12, pausar e comparar com a receita', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  assert.strictEqual((await equipe.get('/custos')).status, 403);
  assert.strictEqual((await equipe.post('/custos', { descricao: 'X', valor: '10' })).status, 403);
  assert.doesNotMatch((await equipe.get('/')).texto, /href="\/custos"/, 'menu sem o link para quem não é admin');

  const adm = await amb.logado('admin@teste.local');
  assert.match((await adm.get('/')).texto, /href="\/custos"/);
  await adm.post('/custos', { descricao: 'Hospedagem Fictícia', categoria: 'infraestrutura', valor: '1.200,00', periodicidade: 'mensal', dia_vencimento: '10' });
  await adm.post('/custos', { descricao: 'Domínio Fictício', categoria: 'ferramentas', valor: '120,00', periodicidade: 'anual' });
  await adm.post('/custos', { descricao: '', valor: '5' }); // sem descrição: recusado
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM custos').get().n, 2);

  let tela = (await adm.get('/custos')).texto;
  assert.match(tela, /R\$ 1\.210,00<\/div><div class="rotulo">Custo por mês/);
  assert.match(tela, /Hospedagem e infraestrutura/);

  const dominio = amb.db.prepare("SELECT id FROM custos WHERE descricao = 'Domínio Fictício'").get().id;
  await adm.post(`/custos/${dominio}`, { acao: 'ativo' });
  assert.match((await adm.get('/custos')).texto, /R\$ 1\.200,00<\/div><div class="rotulo">Custo por mês/);
  await adm.post(`/custos/${dominio}`, { descricao: 'Domínio Fictício', categoria: 'ferramentas', valor: '240', periodicidade: 'anual' });
  assert.strictEqual(amb.db.prepare('SELECT valor FROM custos WHERE id = ?').get(dominio).valor, 240);
  await adm.post(`/custos/${dominio}`, { acao: 'excluir' });
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM custos').get().n, 1);
  assert.match((await adm.get('/logs')).texto, /cadastrou custo/);
});

test('saudação muda conforme a hora e usa linguagem neutra', async () => {
  const { saudacao, POR_PERIODO, QUALQUER_HORA, POR_DIA } = require('../src/saudacao');
  const todas = [...Object.values(POR_PERIODO).flat(), ...QUALQUER_HORA, ...Object.values(POR_DIA).flat()];
  assert.ok(todas.length >= 40, 'várias variações');
  for (const f of todas) {
    assert.ok(f.split('{n}').length === 2, `um nome só em: ${f}`);
    assert.doesNotMatch(f, /\b(bem-vindo|bem-vinda|acordado|acordada|pronto|pronta|cansado|cansada)\b(?!\(a\))/i, `neutra: ${f}`);
  }
  // 03h em Brasília (06h UTC) → madrugada; 15h → tarde
  const madrugada = saudacao('Ana', { data: new Date('2026-12-09T06:00:00Z'), sortear: () => 0 });
  assert.strictEqual(madrugada.frase, POR_PERIODO.madrugada[0].replace('{n}', 'Ana'));
  const tarde = saudacao('Ana', { data: new Date('2026-12-09T18:00:00Z'), sortear: () => 0 });
  assert.strictEqual(tarde.frase, POR_PERIODO.tarde[0].replace('{n}', 'Ana'));

  const n = await amb.logado('equipe@teste.local');
  assert.match((await n.get('/')).texto, /<h1>[^<]*<span>Equipe<\/span>/);
});
