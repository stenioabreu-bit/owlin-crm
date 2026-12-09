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

test('perfis: SDR agenda mas não fecha; lead de outro só o gestor mexe; funil mostra só a própria fila e a base', async () => {
  limpar();
  amb.db.prepare('DELETE FROM reunioes_lead').run();
  amb.db.prepare("UPDATE usuarios SET perfil_vendas = 'sdr' WHERE id = ?").run(amb.ids.equipe);
  try {
    const ins = amb.db.prepare("INSERT INTO leads (empresa, status, responsavel_id) VALUES (?, 'em_contato', ?)");
    const meu = ins.run('Do SDR Fictício', amb.ids.equipe).lastInsertRowid;
    const doAdmin = ins.run('Do Admin Fictício', amb.ids.admin).lastInsertRowid;
    ins.run('Da Base Fictícia', null);
    const sdr = await amb.logado('equipe@teste.local');

    const funil = (await sdr.get('/comercial?ver=lista')).texto;
    assert.match(funil, /Do SDR Fictício/);
    assert.match(funil, /Da Base Fictícia/);
    assert.doesNotMatch(funil, /Do Admin Fictício/, 'não vê a fila dos outros');
    assert.match(funil, /Meus e base/);

    // Lead do admin: vê em modo leitura, não mexe
    assert.match((await sdr.get(`/comercial/${doAdmin}`)).texto, /está na fila de Admin/);
    assert.strictEqual((await sdr.post(`/comercial/${doAdmin}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' })).status, 403);

    // Agenda, mas não marca show nem converte
    await sdr.post(`/comercial/${meu}/reuniao`, { data: '2026-12-22', hora: '09:00' });
    const r = amb.db.prepare('SELECT * FROM reunioes_lead WHERE lead_id = ?').get(meu);
    assert.ok(r, 'SDR agenda');
    await sdr.post(`/comercial/${meu}/reuniao/${r.id}`, { acao: 'show' });
    assert.strictEqual(amb.db.prepare('SELECT status FROM reunioes_lead WHERE id = ?').get(r.id).status, 'agendada');
    await sdr.post(`/comercial/${meu}/converter`, {});
    assert.strictEqual(amb.db.prepare('SELECT cliente_id FROM leads WHERE id = ?').get(meu).cliente_id, null);
    assert.doesNotMatch((await sdr.get(`/comercial/${meu}`)).texto, /show é venda, cadastrar cliente/);

    // Gestor (admin) vê tudo e mexe em qualquer lead
    const adm = await amb.logado('admin@teste.local');
    assert.match((await adm.get('/comercial?ver=lista')).texto, /Do SDR Fictício/);
    assert.strictEqual((await adm.post(`/comercial/${meu}/tentativa`, { canal: 'ligacao', resultado: 'contato_realizado' })).status, 302);

    // Perfil é editado na tela de usuários
    await adm.post(`/usuarios/${amb.ids.equipe}`, { nivel: 'equipe', ativo: '1', perfil_vendas: 'gestor' });
    assert.strictEqual(amb.db.prepare('SELECT perfil_vendas FROM usuarios WHERE id = ?').get(amb.ids.equipe).perfil_vendas, 'gestor');
    assert.match((await sdr.get('/comercial?ver=lista')).texto, /Do Admin Fictício/, 'gestor vê todas as filas');
  } finally {
    amb.db.prepare("UPDATE usuarios SET perfil_vendas = 'vendedor' WHERE id = ?").run(amb.ids.equipe);
  }
});

test('contador de horas, tempo por lead, metas e painel de vendas', async () => {
  limpar();
  amb.db.prepare('DELETE FROM sessoes_trabalho').run();
  const n = await amb.logado('equipe@teste.local');
  let tela = (await n.get('/comercial/fila')).texto;
  assert.match(tela, /value="iniciar"/);
  await n.post('/trabalho', { acao: 'iniciar', voltar: '/comercial/fila' });
  amb.db.prepare("UPDATE sessoes_trabalho SET inicio = datetime('now','localtime','-2 hours')").run();
  tela = (await n.get('/comercial/fila')).texto;
  assert.match(tela, /data-segundos="7\d{3}"/, 'cerca de 2h rodando');
  await n.post('/trabalho', { acao: 'pausar' });
  assert.match((await n.get('/')).texto, /value="retomar"/);
  await n.post('/trabalho', { acao: 'retomar' });
  const fim = await n.post('/trabalho', { acao: 'encerrar', voltar: 'https://fora.invalid' });
  assert.strictEqual(fim.local, '/', 'não volta para fora do site');
  assert.ok(amb.db.prepare('SELECT fim FROM sessoes_trabalho').get().fim);

  // Tempo por lead: abrir a ficha e tabular
  popularBase(1);
  const id = amb.db.prepare('SELECT id FROM leads').get().id;
  await n.get(`/comercial/${id}`);
  await n.post(`/comercial/${id}/tentativa`, { canal: 'ligacao', resultado: 'contato_realizado' });
  const t = amb.db.prepare('SELECT duracao_seg FROM tentativas_contato WHERE lead_id = ?').get(id);
  assert.ok(t.duracao_seg !== null && t.duracao_seg < 60);

  // Painel: vendedor vê só os próprios números + equipe; metas só o gestor
  const painel = (await n.get('/comercial/painel?periodo=semana')).texto;
  assert.match(painel, /Painel de vendas/);
  assert.match(painel, /Horas trabalhadas/);
  assert.match(painel, /2h00|1h5\d/);
  assert.doesNotMatch(painel, /id="metas"/);
  assert.doesNotMatch(painel, /<h2>Admin /);
  assert.strictEqual((await n.post('/comercial/painel/metas', { usuario_id: '0', dia: '5', semana: '25' })).status, 403);
  const adm = await amb.logado('admin@teste.local');
  await adm.post('/comercial/painel/metas', { usuario_id: '0', dia: '4', semana: '20' });
  await adm.post('/comercial/painel/metas', { usuario_id: String(amb.ids.equipe), dia: '6', semana: '30' });
  const pAdm = (await adm.get('/comercial/painel?periodo=hoje')).texto;
  assert.match(pAdm, /de 6 agendamentos \(0%\) · meta própria/);
  assert.match(pAdm, /id="metas"/);
  await adm.post('/comercial/painel/metas', { usuario_id: String(amb.ids.equipe), remover: '1' });
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM metas_vendas WHERE usuario_id = ?').get(amb.ids.equipe).n, 0);
});

test('RN-02/03/04: duplicado pelo CNPJ; reimportação completa vazios e alerta o que mudou', async () => {
  limpar();
  const n = await amb.logado('equipe@teste.local');
  const csv = (linhas) => {
    const fd = new FormData();
    fd.append('planilha', new Blob([Buffer.from(linhas.join('\n'))]), 'lista.csv');
    return fd;
  };
  const importar = async (linhas) => {
    const tela = await n.post('/comercial/importar', csv(linhas));
    const arquivo = tela.texto.match(/name="arquivo" value="([^"]+)"/)[1];
    return n.post('/comercial/importar/confirmar', { arquivo, nome_original: 'lista.csv', coluna_0: 'empresa', coluna_1: 'cnpj', coluna_2: 'email', coluna_3: 'cidade' });
  };
  await importar(['Empresa,CNPJ,E-mail,Cidade', 'Cnpj Fictícia,11.222.333/0001-81,,Cidade A']);
  const id = amb.db.prepare('SELECT id, cnpj FROM leads').get();
  assert.strictEqual(id.cnpj, '11.222.333/0001-81');
  // Mesmo CNPJ sem pontuação, com e-mail novo e cidade diferente
  await importar(['Empresa,CNPJ,E-mail,Cidade', 'Cnpj Fictícia Ltda,11222333000181,oi@cnpj-ficticia.invalid,Cidade B']);
  assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1, 'não duplicou pelo CNPJ');
  const l = amb.db.prepare('SELECT * FROM leads WHERE id = ?').get(id.id);
  assert.strictEqual(l.email, 'oi@cnpj-ficticia.invalid', 'campo vazio completado');
  assert.strictEqual(l.cidade, 'Cidade A', 'o que já tinha não muda');
  assert.match(l.alerta_importacao, /Cidade: planilha "Cidade B", ficha "Cidade A"/);
  assert.match(l.alerta_importacao, /Empresa: planilha "Cnpj Fictícia Ltda"/);
  assert.match((await n.get(`/comercial/${l.id}`)).texto, /A reimportação trouxe dados diferentes/);
  await n.post(`/comercial/${l.id}/alerta`, {});
  assert.strictEqual(amb.db.prepare('SELECT alerta_importacao FROM leads WHERE id = ?').get(l.id).alerta_importacao, null);
});

test('RN-06 e RN-21: gestor retrabalha o lote e redistribui retorno parado', async () => {
  limpar();
  const lote = amb.db.prepare("INSERT INTO lotes_importacao (arquivo, total) VALUES ('lote.xlsx', 5)").run().lastInsertRowid;
  const ins = amb.db.prepare('INSERT INTO leads (empresa, status, motivo_perda, responsavel_id, carregado_em, lote_id, reciclar_em) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const parado = ins.run('Parado', 'novo', null, amb.ids.equipe, '2026-01-01 10:00:00', lote, null).lastInsertRowid;
  const reciclado = ins.run('Reciclado', 'perdido', 'Reciclagem: não quer agora', amb.ids.equipe, null, lote, '2027-06-01').lastInsertRowid;
  const definitivo = ins.run('Faliu', 'perdido', 'Perda definitiva: faliu', amb.ids.equipe, null, lote, null).lastInsertRowid;
  const inexistente = ins.run('Sem número', 'perdido', 'Número inexistente', amb.ids.equipe, null, lote, null).lastInsertRowid;
  const conversa = ins.run('Conversando', 'em_contato', null, amb.ids.equipe, null, lote, null).lastInsertRowid;
  const st = (id) => amb.db.prepare('SELECT status, responsavel_id FROM leads WHERE id = ?').get(id);

  const n = await amb.logado('equipe@teste.local');
  assert.strictEqual((await n.post(`/comercial/fila/lotes/${lote}/retrabalhar`, {})).status, 403);
  const adm = await amb.logado('admin@teste.local');
  await adm.post(`/comercial/fila/lotes/${lote}/retrabalhar`, {});
  assert.deepStrictEqual({ ...st(parado) }, { status: 'novo', responsavel_id: null });
  assert.deepStrictEqual({ ...st(reciclado) }, { status: 'novo', responsavel_id: null });
  assert.strictEqual(st(definitivo).status, 'perdido');
  assert.strictEqual(st(inexistente).status, 'perdido');
  assert.deepStrictEqual({ ...st(conversa) }, { status: 'em_contato', responsavel_id: amb.ids.equipe });

  // Retorno vencido há 3 dias: aparece para o gestor, que passa para outra pessoa
  amb.db.prepare("UPDATE leads SET proxima_tentativa_em = date('now','localtime','-3 days') WHERE id = ?").run(conversa);
  const tela = (await adm.get('/comercial/fila')).texto;
  assert.match(tela, /Retornos sem dono/);
  assert.match(tela, new RegExp(`/comercial/${conversa}/redistribuir`));
  await adm.post(`/comercial/${conversa}/redistribuir`, { usuario_id: String(amb.ids.admin), voltar: 'fila' });
  assert.strictEqual(st(conversa).responsavel_id, amb.ids.admin);
  await adm.post(`/comercial/${conversa}/redistribuir`, { usuario_id: String(amb.ids.leitura) });
  assert.strictEqual(st(conversa).responsavel_id, amb.ids.admin, 'leitura não recebe lead');
});

test('follow-up: etapa no funil, aba da fila, agenda, painel inicial, próximo passo e indicadores', async () => {
  limpar();
  const uid = amb.ids.equipe;
  const ins = amb.db.prepare('INSERT INTO leads (empresa, status, responsavel_id, observacoes) VALUES (?, ?, ?, ?)');
  const retorno = ins.run('Retorno Fictício', 'validado', uid, 'Nota: 87').lastInsertRowid;
  const cadencia = ins.run('Cadência Fictícia', 'validado', uid, 'Nota: 60').lastInsertRowid;
  const atrasado = ins.run('Atrasado Fictício', 'em_contato', uid, 'Nota: 70').lastInsertRowid;
  const n = await amb.logado('equipe@teste.local');
  const lead = (id) => amb.db.prepare('SELECT * FROM leads WHERE id = ?').get(id);

  // Pediu retorno com data → Follow-up; o último "falou com" aparece na ficha
  const em3 = amb.db.prepare("SELECT date('now','localtime','+3 days') AS d").get().d;
  await n.post(`/comercial/${retorno}/tentativa`, { canal: 'ligacao', resultado: 'pediu_retorno', retorno: `${em3}T14:00`, falou_com: 'Marcos, sócio' });
  // Sem contato → próxima tentativa da cadência (D2) → também Follow-up
  await n.post(`/comercial/${cadencia}/tentativa`, { canal: 'whatsapp', resultado: 'sem_contato' });
  // Data vencida → atrasado
  await n.post(`/comercial/${atrasado}/tentativa`, { canal: 'ligacao', resultado: 'pediu_retorno', retorno: '2026-01-05T10:00' });
  assert.strictEqual(lead(retorno).status, 'em_contato');

  const funil = (await n.get('/comercial?de=meus')).texto;
  const colFU = funil.slice(funil.indexOf('data-status="follow_up"'), funil.indexOf('data-status="proposta"'));
  for (const nome of ['Retorno Fictício', 'Cadência Fictícia', 'Atrasado Fictício']) assert.ok(colFU.includes(nome), `${nome} na coluna Follow-up`);
  assert.match(colFU, /1 de 8/);
  assert.match(colFU, /class="prox-atrasada">05\/01 10h · atrasado/);
  assert.match(colFU, /class="prox-ok">D2 · /);
  // Lista filtrada pela etapa
  const lista = (await n.get('/comercial?ver=lista&status=follow_up')).texto;
  assert.match(lista, /Retorno Fictício/);
  assert.match(lista, /badge lead-follow_up/);

  // Minha fila: aba Follow-up com Atrasados, Hoje e Próximos
  const aba = (await n.get('/comercial/fila?aba=follow-up')).texto;
  assert.match(aba, /Follow-up \(3\)/);
  const atrasados = aba.slice(aba.indexOf('<h2>Atrasados'), aba.indexOf('<h2>Hoje'));
  assert.ok(atrasados.includes('Atrasado Fictício') && !atrasados.includes('Retorno Fictício'));
  const proximos = aba.slice(aba.indexOf('<h2>Próximos'));
  assert.ok(proximos.includes('Retorno Fictício') && proximos.includes('Retorno combinado'));

  // Agenda do dia e painel inicial contam o retorno do lead
  const agenda = (await n.get('/agenda')).texto;
  assert.match(agenda, new RegExp(`/comercial/${atrasado}#tentativas`));
  assert.match(agenda, /Retorno Fictício<\/a> <span class="mini">\(lead/);
  assert.match((await n.get('/')).texto, /<span class="numero">1<\/span>\s*<span class="rotulo">Retornos para fazer/);

  // Próximo passo: a data da cadência / do retorno, não a proposta
  const ficha = (await n.get(`/comercial/${retorno}`)).texto;
  assert.match(ficha, /retorno combinado com Marcos, sócio/);
  assert.match(ficha, /É a tentativa 2 de 8/);
  assert.doesNotMatch(ficha.slice(ficha.indexOf('Próximo passo'), ficha.indexOf('id="tentativas"')), /Enviei a proposta/);
  assert.match(ficha, /falamos por último com/);
  assert.match(ficha, /passo-cadencia feito/);

  // Voltar para Validado tira do follow-up
  await n.post(`/comercial/${cadencia}/status`, { status: 'validado' });
  assert.strictEqual(lead(cadencia).proxima_tentativa_em, null);

  // Indicadores: retorno no prazo (atendeu a data marcada) e 8ª tentativa
  await n.post(`/comercial/${retorno}/tentativa`, { canal: 'ligacao', resultado: 'contato_realizado' });     // no prazo
  await n.post(`/comercial/${atrasado}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });          // atrasado
  for (let i = 0; i < 7; i++) await n.post(`/comercial/${cadencia}/tentativa`, { canal: 'ligacao', resultado: 'sem_contato' });
  const ind = require('../src/vendas').indicadores(uid, 'semana');
  assert.strictEqual(ind.oitava, 1);
  assert.ok(ind.retornosPrevistos >= 2 && ind.retornosNoPrazo >= 1 && ind.retornosNoPrazo < ind.retornosPrevistos);
  assert.match((await n.get('/comercial/painel')).texto, /Chegaram à 8ª tentativa/);
});
