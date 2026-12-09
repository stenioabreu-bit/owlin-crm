// Testes da fila do time de vendas: cargas, tentativas, cadência, reciclagem e desqualificação
// (regras do quadro "Owlin: processos em sprints").
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { iniciarAmbiente } = require('./ajuda');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

// Base com leads fictícios
function popularBase(qtd, extra = {}) {
  const ins = amb.db.prepare('INSERT INTO leads (empresa, segmento, cidade, estado, observacoes) VALUES (?, ?, ?, ?, ?)');
  for (let i = 0; i < qtd; i++) ins.run(`${extra.prefixo || 'Empresa'} Fictícia ${i}`, extra.segmento || 'Fábrica', extra.cidade || 'Cidade X', 'SP', `Nota: ${50 + (i % 50)}`);
}
const meus = (uid) => amb.db.prepare("SELECT * FROM leads WHERE responsavel_id = ? AND status IN ('novo','validado','em_contato','proposta') ORDER BY id").all(uid);
const limpar = () => { for (const t of ['tentativas_contato', 'carga_leads', 'cargas', 'leads']) amb.db.prepare(`DELETE FROM ${t}`).run(); };

test('carga: 50 leads, filtro, metade tabulada para a próxima e no máximo 150 ativos', async () => {
  limpar();
  popularBase(200);
  popularBase(5, { prefixo: 'Clínica', segmento: 'Clínica', cidade: 'Cidade Y' });
  const n = await amb.logado('equipe@teste.local');
  const uid = amb.ids.equipe;

  // Filtrada por segmento: só vem o que existe
  let r = await n.post('/comercial/fila/carga', { segmento: 'Clínica' });
  assert.strictEqual(r.local, '/comercial/fila');
  assert.strictEqual(meus(uid).length, 5);
  assert.ok(meus(uid).every((l) => l.segmento === 'Clínica' && l.carregado_em));

  // Nada tabulado: a próxima carga fica bloqueada
  await n.post('/comercial/fila/carga', {});
  assert.strictEqual(meus(uid).length, 5, 'bloqueada sem tabular metade');
  assert.match((await n.get('/comercial/fila')).texto, /Tabule mais 3 para liberar/);

  // Tabula 3 de 5 → libera; vem a carga padrão de 50 (aleatória)
  for (const l of meus(uid).slice(0, 3)) {
    await n.post(`/comercial/${l.id}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  }
  await n.post('/comercial/fila/carga', {});
  assert.strictEqual(meus(uid).length, 55);

  // Até 150 ativos: tabula tudo e pede até travar
  const tabularTudo = async () => { for (const l of meus(uid).filter((x) => !x.ultima_tentativa_em)) await n.post(`/comercial/${l.id}/tentativa`, { canal: 'whatsapp', resultado: 'sem_contato' }); };
  await tabularTudo(); await n.post('/comercial/fila/carga', {});
  await tabularTudo(); await n.post('/comercial/fila/carga', {});
  assert.strictEqual(meus(uid).length, 150, 'para nos 150');
  await tabularTudo();
  r = await n.post('/comercial/fila/carga', {});
  assert.strictEqual(meus(uid).length, 150);
  assert.match((await n.get('/comercial/fila')).texto, /máximo 150/);

  // Leitura não pede carga
  const leitura = await amb.logado('leitura@teste.local');
  assert.strictEqual((await leitura.post('/comercial/fila/carga', {})).status, 403);
});

test('lead carregado sem tabulação em 15 dias volta para a base; o tabulado fica', async () => {
  limpar();
  popularBase(4);
  const n = await amb.logado('equipe@teste.local');
  await n.post('/comercial/fila/carga', {});
  const [a, b] = meus(amb.ids.equipe);
  await n.post(`/comercial/${b.id}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  amb.db.prepare("UPDATE leads SET carregado_em = datetime('now','localtime','-16 days')").run();
  amb.db.prepare("UPDATE leads SET ultima_tentativa_em = datetime('now','localtime','-10 days') WHERE id = ?").run(b.id);
  await n.get('/comercial/fila'); // as regras rodam ao abrir a fila
  assert.strictEqual(amb.db.prepare('SELECT responsavel_id FROM leads WHERE id = ?').get(a.id).responsavel_id, null);
  assert.strictEqual(amb.db.prepare('SELECT responsavel_id FROM leads WHERE id = ?').get(b.id).responsavel_id, amb.ids.equipe);
});

test('cadência: sugere a próxima tentativa, 8 sem contato recicla por 6 meses e volta como novo', async () => {
  limpar();
  popularBase(1);
  const n = await amb.logado('equipe@teste.local');
  await n.post('/comercial/fila/carga', {});
  const id = meus(amb.ids.equipe)[0].id;
  const lead = () => amb.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  const hoje = amb.db.prepare("SELECT date('now','localtime') AS d").get().d;
  const mais = (d) => amb.db.prepare('SELECT date(?, ?) AS d').get(hoje, `+${d} days`).d;

  await n.post(`/comercial/${id}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  assert.strictEqual(lead().proxima_tentativa_em, mais(1), 'D2 = dia seguinte');
  assert.strictEqual(lead().status, 'validado', 'tabulou: qualificado');
  await n.post(`/comercial/${id}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  assert.strictEqual(lead().proxima_tentativa_em, mais(3), 'D4');
  for (let i = 3; i <= 7; i++) await n.post(`/comercial/${id}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  assert.strictEqual(lead().proxima_tentativa_em, mais(20), 'D21 é a 8ª');
  const ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /Tentativa <strong>7<\/strong> de 8/);

  await n.post(`/comercial/${id}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  const l = lead();
  assert.strictEqual(l.status, 'perdido');
  assert.match(l.motivo_perda, /Reciclagem: 8 tentativas sem contato/);
  assert.strictEqual(l.reciclar_em, amb.db.prepare("SELECT date('now','localtime','+6 months') AS d").get().d);

  // Venceu a reciclagem: volta para a base como novo, cadência zerada
  amb.db.prepare("UPDATE leads SET reciclar_em = date('now','localtime','-1 day') WHERE id = ?").run(id);
  await n.get('/comercial/fila');
  const v = lead();
  assert.deepStrictEqual([v.status, v.responsavel_id, v.motivo_perda, v.cadencia_inicio], ['novo', null, null, null]);
});

test('resultados: retorno exige data, agendou vai para Proposta, impeditivo é perda definitiva', async () => {
  limpar();
  popularBase(3);
  const n = await amb.logado('equipe@teste.local');
  await n.post('/comercial/fila/carga', {});
  const [a, b, c] = meus(amb.ids.equipe).map((l) => l.id);
  const lead = (id) => amb.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);

  await n.post(`/comercial/${a}/tentativa`, { canal: 'whatsapp', resultado: 'pediu_retorno' });
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM tentativas_contato').get().n, 0, 'sem data não registra');
  await n.post(`/comercial/${a}/tentativa`, { canal: 'whatsapp', resultado: 'pediu_retorno', retorno: '2026-12-20T10:30' });
  assert.deepStrictEqual([lead(a).status, lead(a).proxima_tentativa_em], ['em_contato', '2026-12-20 10:30']);

  await n.post(`/comercial/${b}/tentativa`, { canal: 'ligacao', resultado: 'agendou', retorno: '2026-12-18T15:00' });
  assert.strictEqual(lead(b).status, 'proposta');

  await n.post(`/comercial/${c}/tentativa`, { canal: 'ligacao', resultado: 'impeditivo', observacao: 'faliu' });
  assert.deepStrictEqual([lead(c).status, lead(c).motivo_perda, lead(c).reciclar_em], ['perdido', 'Perda definitiva: faliu', null]);

  const ficha = (await n.get(`/comercial/${a}`)).texto;
  assert.match(ficha, /Pediu retorno/);
  assert.match(ficha, /para 20\/12\/2026 10:30/);
});

test('desqualificar exige motivo; "sem dinheiro para pagar" vira follow-up; gestor edita os motivos', async () => {
  limpar();
  popularBase(2);
  const n = await amb.logado('equipe@teste.local');
  await n.post('/comercial/fila/carga', {});
  const [a, b] = meus(amb.ids.equipe).map((l) => l.id);
  const lead = (id) => amb.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  const ticket = amb.db.prepare("SELECT id FROM motivos_desqualificacao WHERE nome = 'Ticket baixo'").get().id;

  await n.post(`/comercial/${a}/desqualificar`, {});
  assert.strictEqual(lead(a).status, 'novo', 'sem motivo não desqualifica');
  await n.post(`/comercial/${a}/desqualificar`, { motivos: String(ticket), outro: 'Já tem agência' });
  assert.deepStrictEqual([lead(a).status, lead(a).motivo_perda], ['perdido', 'Desqualificado: Ticket baixo, Já tem agência']);

  await n.post(`/comercial/${b}/desqualificar`, { sem_dinheiro: '1' });
  assert.strictEqual(lead(b).status, 'em_contato');
  assert.ok(lead(b).proxima_tentativa_em, 'follow-up agendado');
  assert.match(lead(b).observacoes, /Sem dinheiro para pagar agora/);

  // Motivos: equipe não mexe; admin adiciona e tira
  assert.strictEqual((await n.post('/comercial/fila/motivos', { nome: 'X' })).status, 403);
  const adm = await amb.logado('admin@teste.local');
  await adm.post('/comercial/fila/motivos', { nome: 'Já tem agência' });
  const novo = amb.db.prepare("SELECT * FROM motivos_desqualificacao WHERE nome = 'Já tem agência'").get();
  assert.strictEqual(novo.ativo, 1);
  await adm.post(`/comercial/fila/motivos/${novo.id}`, { ativo: '0' });
  assert.strictEqual(amb.db.prepare('SELECT ativo FROM motivos_desqualificacao WHERE id = ?').get(novo.id).ativo, 0);
  const fichaB = (await n.get(`/comercial/${b}`)).texto;
  assert.doesNotMatch(fichaB, new RegExp(`name="motivos" value="${novo.id}"`), 'motivo tirado some da ficha');
  assert.match(fichaB, new RegExp(`name="motivos" value="${ticket}"`));
  const tela = (await adm.get('/comercial/fila')).texto;
  assert.match(tela, /Equipe \(visão do gestor\)/);
  assert.match(tela, /Motivos de desqualificação/);
});

test('fila mostra os de hoje primeiro; pegar da base pela ficha; filtro Meus/Na base no funil', async () => {
  limpar();
  popularBase(3);
  const n = await amb.logado('equipe@teste.local');
  const [x, y] = amb.db.prepare('SELECT id FROM leads ORDER BY id').all().map((l) => l.id);
  let ficha = (await n.get(`/comercial/${x}`)).texto;
  assert.match(ficha, /na base \(sem responsável\)/);
  assert.match(ficha, /Pegar para minha fila/);
  await n.post(`/comercial/${x}/pegar`, {});
  await n.post(`/comercial/${y}/pegar`, {});
  await n.post(`/comercial/${y}/tentativa`, { canal: 'ligacao', resultado: 'pediu_retorno', retorno: '2020-01-02' });
  const tela = (await n.get('/comercial/fila')).texto;
  const iHoje = tela.indexOf('Para hoje');
  const iY = tela.indexOf('Empresa Fictícia 1');
  const iX = tela.indexOf('Empresa Fictícia 0');
  assert.ok(iHoje < iY && iY < iX, 'atrasado aparece em "Para hoje", antes dos sem tentativa');
  assert.match(tela, /\(atrasada\)/);

  const base = (await n.get('/comercial?ver=lista&de=base')).texto;
  assert.match(base, /Empresa Fictícia 2/);
  assert.doesNotMatch(base, /Empresa Fictícia 0/);
  const meusL = (await n.get('/comercial?ver=lista&de=meus')).texto;
  assert.match(meusL, /Empresa Fictícia 0/);
  assert.doesNotMatch(meusL, /Empresa Fictícia 2/);
});

test('reunião: agendar pela tabulação, no-show conta, show é venda e o cliente leva o dossiê', async () => {
  limpar();
  amb.db.prepare('DELETE FROM reunioes_lead').run();
  amb.db.prepare("INSERT INTO leads (empresa, nome, whatsapp, email, observacoes, status, responsavel_id) VALUES ('Reunião Fictícia', 'Ana Teste', '(11) 98888-0000', 'ana@ficticia.invalid', ?, 'em_contato', ?)")
    .run('Nota: 88\nSócios: ANA TESTE (Sócio)\nCNPJ: 00.000.000/0001-00', amb.ids.equipe);
  const id = amb.db.prepare("SELECT id FROM leads WHERE empresa = 'Reunião Fictícia'").get().id;
  const n = await amb.logado('equipe@teste.local');

  // "Agendou" sem hora não registra
  await n.post(`/comercial/${id}/tentativa`, { canal: 'whatsapp', resultado: 'agendou', retorno: '2026-12-18' });
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM reunioes_lead').get().n, 0);
  await n.post(`/comercial/${id}/tentativa`, { canal: 'whatsapp', resultado: 'agendou', retorno: '2026-12-18T15:00' });
  let r = amb.db.prepare('SELECT * FROM reunioes_lead WHERE lead_id = ?').get(id);
  assert.deepStrictEqual([r.data, r.horario, r.status], ['2026-12-18', '15:00', 'agendada']);
  assert.strictEqual(amb.db.prepare('SELECT status FROM leads WHERE id = ?').get(id).status, 'proposta');

  let ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.match(ficha, /dates=20261218T150000%2F20261218T160000/);

  // Conflito: o PDF Builder vê a reunião do lead na agenda do vendedor
  const ag = await fetch(`${amb.base}/pdf-builder/api/agenda?data=2026-12-18`, { headers: { cookie: n.cookie() } }).then((x) => x.json());
  assert.ok(ag.reunioes.some((x) => x.horario === '15:00' && x.cliente === 'Reunião Fictícia'));

  // No-show e remarcação
  await n.post(`/comercial/${id}/reuniao/${r.id}`, { acao: 'no_show' });
  assert.strictEqual(amb.db.prepare('SELECT status FROM reunioes_lead WHERE id = ?').get(r.id).status, 'no_show');
  ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /No-shows deste lead: 1/);
  assert.match(ficha, /Remarcar reunião/);
  const resp = await n.post(`/comercial/${id}/reuniao`, { data: '2026-12-21', hora: '10:00', duracao: '30', link: 'https://meet.google.com/abc-defg-hij' });
  assert.strictEqual(resp.status, 302);
  r = amb.db.prepare("SELECT * FROM reunioes_lead WHERE lead_id = ? AND status = 'agendada'").get(id);
  assert.deepStrictEqual([r.horario, r.duracao_min, r.link], ['10:00', 30, 'https://meet.google.com/abc-defg-hij']);

  // Show é venda: vira cliente com o dossiê
  const show = await n.post(`/comercial/${id}/reuniao/${r.id}`, { acao: 'show', promessas: 'Site novo em 30 dias' });
  const lead = amb.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  assert.strictEqual(lead.status, 'ganho');
  assert.strictEqual(show.local, `/clientes/${lead.cliente_id}/editar`);
  const cli = amb.db.prepare('SELECT * FROM clientes WHERE id = ?').get(lead.cliente_id);
  assert.strictEqual(cli.cnpj, '00.000.000/0001-00');
  assert.strictEqual(cli.vendedor, 'Equipe');
  assert.match(cli.observacoes, /Dossiê de venda/);
  assert.match(cli.observacoes, /Promessas feitas: Site novo em 30 dias/);
  assert.match(cli.observacoes, /no-shows: 1/);
  assert.match(cli.observacoes, /Sócios: ANA TESTE/);
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM interacoes WHERE cliente_id = ?').get(cli.id).n, 1);
});
