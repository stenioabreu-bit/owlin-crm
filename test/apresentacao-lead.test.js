// Funil ↔ PDF Builder: apresentação criada a partir do lead (uma só, com o diagnóstico marcado),
// PDF gerado pela ficha e a validação do contato pelo WhatsApp. Biblioteca fictícia.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { iniciarAmbiente } = require('./ajuda');

let amb, bib;
before(async () => {
  amb = await iniciarAmbiente();
  bib = path.join(amb.dir, 'apresentacoes', 'biblioteca');
  const gravar = (nome, dados) => { fs.mkdirSync(path.dirname(path.join(bib, nome)), { recursive: true }); fs.writeFileSync(path.join(bib, nome), yaml.dump(dados)); };
  gravar('owlin.yml', { conceito: 'Visão que Posiciona', ano: 2026, contato: { site: 'exemplo.test' } });
  gravar('equipe.yml', { pessoas: [{ id: 'gustavo', nome: 'Pessoa Um' }, { id: 'fernando', nome: 'Pessoa Dois' }] });
  gravar('metodo.yml', { nome: 'Método', revisado: true, etapas: [{ nome: 'Ver', descricao: 'Olhar.' }] });
  gravar('servicos.yml', { revisado: true, servicos: [{ id: 'trafego', nome: 'Tráfego', foco: true }, { id: 'seo', nome: 'SEO', foco: true }, { id: 'site', nome: 'Site' }] });
  const prob = (id, servico, situacao = 'atencao') => ({ id, rotulo: 'Rótulo ' + id, texto: `Texto ${id} da {empresa}.`, situacao, servico,
    vazamento: { titulo: 'Vaz ' + id, texto: 'Perde {busca}.' }, custo: 'Custo ' + id });
  gravar('diagnostico.yml', {
    canais: [
      { nome: 'Google e Maps', servicos: ['seo'], problemas: [prob('nao-aparece', 'seo', 'critico')] },
      { nome: 'Site', servicos: ['site', 'seo'], problemas: [prob('sem-site', 'site', 'critico'), prob('sem-whatsapp', 'site', 'critico'), prob('pagina-unica', 'seo'), prob('lento', 'seo'), prob('titulos', 'seo')] },
      { nome: 'Anúncios', servicos: ['trafego'], problemas: [prob('sem-anuncios', 'trafego', 'critico'), prob('sem-pixel', 'trafego')] }
    ],
    vazamentos_gerais: [{ titulo: 'Geral', texto: 'Texto geral.' }],
    custo_frases: [{ frase: 'Frase de custo da {empresa}.' }],
    custo_gerais: ['Ponto geral.']
  });
  gravar('etapas.yml', { subtitulos: ['A', 'B', 'C'], comum: { d30: ['Comum 30'] }, servicos: { seo: { d30: ['SEO 30'], d60: ['SEO 60'], d90: ['SEO 90'] }, site: { d30: ['Site 30'] }, trafego: { d30: ['Tráfego 30'] } } });
  gravar('escopos.yml', { servicos: { seo: { itens: ['Item SEO'], como_funciona: ['Como SEO'] }, site: { itens: ['Item site'] }, trafego: { planos: { essencial: { itens: ['Item tráfego'] } } } } });
  gravar('prova.yml', { opcoes: [{ titulo: 'Prova SEO', texto: 'Texto.', servicos: ['seo'] }, { titulo: 'Prova geral', texto: 'Texto.' }] });
});
after(() => amb.encerrar());

const novoLead = (dados) => amb.db.prepare(
  'INSERT INTO leads (empresa, site, segmento, cidade, telefone, whatsapp, whatsapp_origem, observacoes, status) VALUES (@empresa, @site, @segmento, @cidade, @telefone, @whatsapp, @whatsapp_origem, @observacoes, @status)'
).run({ site: null, segmento: null, cidade: null, telefone: null, whatsapp: null, whatsapp_origem: null, observacoes: null, status: 'em_contato', ...dados }).lastInsertRowid;

test('cria a apresentação do lead com o diagnóstico comprovado e não duplica', async () => {
  const id = novoLead({
    empresa: 'Fábrica Fictícia', site: 'fabrica.invalid', segmento: 'Fábrica', cidade: 'Cidade X',
    observacoes: 'Nota: 90\nProblemas: sem_gtm; sem_ga4; sem_pixel_meta; sem_contato; lento\nTipo de site: página única'
  });
  const n = await amb.logado('equipe@teste.local');
  const ficha = (await n.get(`/comercial/${id}`)).texto;
  for (const r of ['Rótulo sem-whatsapp', 'Rótulo pagina-unica', 'Rótulo lento', 'Rótulo sem-pixel']) assert.ok(ficha.includes(r), r);
  assert.ok(!ficha.includes('Rótulo nao-aparece'), 'não marca o que não foi comprovado');

  const r = await n.post(`/comercial/${id}/apresentacao`);
  const idAp = amb.db.prepare('SELECT apresentacao_id FROM leads WHERE id = ?').get(id).apresentacao_id;
  assert.strictEqual(idAp, 'fabrica-ficticia');
  assert.strictEqual(r.local, '/pdf-builder#editor/fabrica-ficticia');
  const ap = yaml.load(fs.readFileSync(path.join(amb.dir, 'apresentacoes', 'empresas', idAp, 'apresentacao.yml'), 'utf8'));
  assert.strictEqual(ap.lead_id, Number(id));
  assert.deepStrictEqual(ap.empresa, { nome: 'Fábrica Fictícia', segmento: 'Fábrica', cidade: 'Cidade X' });
  assert.deepStrictEqual(ap.diagnostico.marcados.sort(), ['Anúncios:sem-pixel', 'Site:lento', 'Site:pagina-unica', 'Site:sem-whatsapp']);
  assert.deepStrictEqual(ap.diagnostico.itens.map((c) => [c.canal, c.situacao]), [['Site', 'critico'], ['Anúncios', 'atencao']]);
  assert.match(ap.diagnostico.itens[0].achado, /Texto sem-whatsapp da Fábrica Fictícia\./);
  assert.deepStrictEqual(ap.operacao.map((o) => o.servico), ['trafego', 'seo', 'site']);
  assert.ok(ap.vazamentos.length >= 3, 'página 3 montada');
  assert.strictEqual(ap.custo.frase, 'Frase de custo da Fábrica Fictícia.');
  assert.ok(ap.plano[0].itens.includes('SEO 30') && ap.plano[0].itens.includes('Comum 30'), 'página 9 montada');
  assert.ok(ap.entrega.itens.includes('Item SEO') && ap.entrega.itens.includes('Item tráfego'), 'página 10 montada');
  assert.strictEqual(ap.prova.alternativa[0].titulo, 'Prova SEO');

  const de_novo = await n.post(`/comercial/${id}/apresentacao`);
  assert.strictEqual(de_novo.local, '/pdf-builder#editor/fabrica-ficticia', 'abre a mesma');
  assert.strictEqual(fs.readdirSync(path.join(amb.dir, 'apresentacoes', 'empresas')).length, 1);

  const editor = await fetch(`${amb.base}/pdf-builder/api/empresa/${idAp}`, { headers: { cookie: n.cookie() } }).then((x) => x.json());
  assert.strictEqual(editor.lead_id, Number(id));
});

test('gera o rascunho pela ficha; o final só sai sem pendências', async () => {
  const id = amb.db.prepare("SELECT id FROM leads WHERE empresa = 'Fábrica Fictícia'").get().id;
  const n = await amb.logado('equipe@teste.local');
  const final = await n.post(`/comercial/${id}/apresentacao/gerar`, { final: '1' });
  assert.strictEqual(final.local, `/comercial/${id}#apresentacao`);
  let ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /O PDF final ainda não pode sair/);
  assert.match(ficha, /Falta a promessa da capa/);

  await n.post(`/comercial/${id}/apresentacao/gerar`, { final: '0' });
  ficha = (await n.get(`/comercial/${id}`)).texto;
  assert.match(ficha, /Rascunho pronto/);
  const link = ficha.match(/href="(\/pdf-builder\/arq\/empresas\/fabrica-ficticia\/[^"]+\.pdf)"/)[1];
  const pdf = await fetch(amb.base + link, { headers: { cookie: n.cookie() } });
  assert.strictEqual(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

  const leitura = await amb.logado('leitura@teste.local');
  assert.strictEqual((await leitura.post(`/comercial/${id}/apresentacao/gerar`, { final: '0' })).status, 403);
  assert.strictEqual((await leitura.post(`/comercial/${id}/apresentacao`)).status, 403);
});

test('lead sem site: marca "não tem site"; sem biblioteca, avisa em vez de criar', async () => {
  const id = novoLead({ empresa: 'Sem Site Fictícia' });
  const n = await amb.logado('equipe@teste.local');
  assert.match((await n.get(`/comercial/${id}`)).texto, /Rótulo sem-site/);
  fs.renameSync(path.join(bib, 'owlin.yml'), path.join(bib, 'owlin.yml.bak'));
  try {
    await n.post(`/comercial/${id}/apresentacao`);
    assert.match((await n.get(`/comercial/${id}`)).texto, /ainda não tem a biblioteca/);
    assert.strictEqual(amb.db.prepare('SELECT apresentacao_id FROM leads WHERE id = ?').get(id).apresentacao_id, null);
  } finally {
    fs.renameSync(path.join(bib, 'owlin.yml.bak'), path.join(bib, 'owlin.yml'));
  }
});

test('Contato validado confirma o WhatsApp e leva para Em contato; Número não existe tira o número', async () => {
  const n = await amb.logado('equipe@teste.local');
  const ok = novoLead({ empresa: 'Zap Existe', whatsapp: '(11) 94762-5291', whatsapp_origem: 'celular da base, não confirmado', status: 'validado' });
  const ficha = (await n.get(`/comercial/${ok}`)).texto;
  assert.match(ficha, /Contato validado/);
  assert.match(ficha, /Número não existe/);
  assert.doesNotMatch(ficha, /Fiz o contato/);
  await n.post(`/comercial/${ok}/contato`, { acao: 'existe' });
  const l = amb.db.prepare('SELECT status, whatsapp, whatsapp_origem FROM leads WHERE id = ?').get(ok);
  assert.deepStrictEqual({ ...l }, { status: 'em_contato', whatsapp: '(11) 94762-5291', whatsapp_origem: 'confirmado pela equipe' });
  assert.doesNotMatch((await n.get(`/comercial/${ok}`)).texto, /\(não confirmado\)/);

  const nao = novoLead({ empresa: 'Zap Não Existe', telefone: '(11) 98888-0000', status: 'validado' });
  await n.post(`/comercial/${nao}/contato`, { acao: 'nao_existe' });
  const x = amb.db.prepare('SELECT status, motivo_perda, whatsapp, observacoes FROM leads WHERE id = ?').get(nao);
  assert.strictEqual(x.status, 'perdido');
  assert.strictEqual(x.motivo_perda, 'Número inexistente');
  assert.match(x.observacoes, /^WhatsApp que não existe: \(11\) 98888-0000 \(conferido em /);
  const fichaNao = (await n.get(`/comercial/${nao}`)).texto;
  assert.doesNotMatch(fichaNao, /wa\.me/, 'o número que não existe não ganha botão de novo');
  assert.match(fichaNao, /Perdido · Número inexistente/);
  assert.match((await n.get('/comercial')).texto, /class="mini motivo-perda">Número inexistente</, 'o motivo aparece no cartão do funil');

  // reabrir tira o motivo
  await n.post(`/comercial/${nao}/status`, { status: 'em_contato' });
  assert.strictEqual(amb.db.prepare('SELECT motivo_perda FROM leads WHERE id = ?').get(nao).motivo_perda, null);
});

test('página 11: agenda do dia traz só as reuniões agendadas de quem está usando', async () => {
  const cli = amb.ids.cliente;
  const ins = amb.db.prepare('INSERT INTO reunioes (titulo, cliente_id, usuario_id, data, horario, duracao_min, status) VALUES (?, ?, ?, ?, ?, ?, ?)');
  ins.run('Minha reunião', cli, amb.ids.equipe, '2027-03-16', '18:00', 60, 'agendado');
  ins.run('Cancelada', cli, amb.ids.equipe, '2027-03-16', '10:00', 60, 'cancelado');
  ins.run('De outra pessoa', cli, amb.ids.admin, '2027-03-16', '09:00', 60, 'agendado');
  ins.run('Outro dia', cli, amb.ids.equipe, '2027-03-17', '18:00', 60, 'agendado');
  const n = await amb.logado('equipe@teste.local');
  const r = await fetch(`${amb.base}/pdf-builder/api/agenda?data=2027-03-16`, { headers: { cookie: n.cookie() } }).then((x) => x.json());
  assert.deepStrictEqual(r.reunioes.map((x) => ({ ...x })), [{ horario: '18:00', duracao_min: 60, titulo: 'Minha reunião', cliente: 'Cliente Fictício' }]);
  const ruim = await fetch(`${amb.base}/pdf-builder/api/agenda?data=amanha`, { headers: { cookie: n.cookie() } });
  assert.strictEqual(ruim.status, 400);
});

test('texto padrão de "Como responder" no PDF', () => {
  const { montarHtml, lerBiblioteca } = require('../src/pdf-builder/motor');
  const html = montarHtml({ empresa: { nome: 'X' }, proximo_passo: { horarios: ['a', 'b'] } }, lerBiblioteca(), { final: true, urlDe: (p) => p });
  assert.match(html, /Basta me enviar uma mensagem com a melhor opção da sua agenda e marcamos uma reunião\./);
});

test('PDF assinado por quem gera e capa com empresa, segmento e cidade (sem cargo e data)', async () => {
  const { montarHtml, lerBiblioteca, conferir } = require('../src/pdf-builder/motor');
  const ap = { empresa: { nome: 'Qualitel', segmento: 'Provedor de internet', cidade: 'Jundiaí' }, contato_cliente: { nome: 'Ana', cargo: 'Diretora' }, data: 'dezembro de 2026', remetente: 'gustavo' };
  const html = montarHtml(ap, lerBiblioteca(), { final: true, urlDe: (p) => p, assinatura: 'Stenio Abreu' });
  assert.match(html, /Preparado para <strong>Ana<\/strong> · Qualitel · Provedor de internet · Jundiaí<\/div>/);
  assert.doesNotMatch(html, /Diretora|dezembro de 2026/);
  assert.match(html, /<div class="assinatura">Stenio Abreu, OWLIN 2026<\/div>/);
  assert.ok(!conferir({ ...ap, remetente: '' }, lerBiblioteca()).some((p) => /quem assina/.test(p)), 'não exige mais escolher quem assina');

  // a prévia e o estado usam o usuário logado (primeiro e último nome)
  amb.db.prepare("UPDATE usuarios SET nome = 'Maria da Silva Souza' WHERE id = ?").run(amb.ids.equipe);
  const n = await amb.logado('equipe@teste.local');
  const est = await fetch(`${amb.base}/pdf-builder/api/estado`, { headers: { cookie: n.cookie() } }).then((x) => x.json());
  assert.strictEqual(est.assinatura, 'Maria Souza');
  const previa = await fetch(`${amb.base}/pdf-builder/api/previa`, {
    method: 'POST', headers: { cookie: n.cookie(), 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: JSON.stringify(ap)
  }).then((x) => x.json());
  assert.match(previa.html, /Maria Souza, OWLIN 2026/);
  amb.db.prepare("UPDATE usuarios SET nome = 'Equipe' WHERE id = ?").run(amb.ids.equipe);
});
