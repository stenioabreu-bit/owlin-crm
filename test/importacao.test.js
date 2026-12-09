// Testes da importação de leads por planilha (.csv, .xlsx e .xls).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const XLSX = require('xlsx');
const { iniciarAmbiente } = require('./ajuda');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

const LINHAS = [
  ['Nome', 'Empresa', 'E-mail', 'Telefone'],
  ['Lead Um', 'Empresa Um', 'um@exemplo.invalid', '(11) 90000-1001'],
  ['Lead Dois', 'Empresa Dois', 'dois@exemplo.invalid', '(11) 90000-1002']
];

function planilha(bookType) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(LINHAS), 'Leads');
  return XLSX.write(wb, { type: 'buffer', bookType });
}

async function importar(n, nomeArquivo, conteudo) {
  const fd = new FormData();
  fd.append('planilha', new Blob([conteudo]), nomeArquivo);
  const tela = await n.post('/comercial/importar', fd);
  assert.strictEqual(tela.status, 200, 'deve mostrar a tela de mapeamento');
  const arquivo = tela.texto.match(/name="arquivo" value="([^"]+)"/)[1];
  return n.post('/comercial/importar/confirmar', {
    arquivo, coluna_0: 'nome', coluna_1: 'empresa', coluna_2: 'email', coluna_3: 'telefone'
  });
}

for (const [ext, gerar] of [
  ['csv', () => Buffer.from(LINHAS.map((l) => l.join(',')).join('\n'))],
  ['xlsx', () => planilha('xlsx')],
  ['xls', () => planilha('biff8')]
]) {
  test(`importa planilha .${ext} e ignora duplicados`, async () => {
    amb.db.prepare('DELETE FROM leads').run();
    const n = await amb.logado('equipe@teste.local');
    const r = await importar(n, `leads.${ext}`, gerar());
    assert.strictEqual(r.local, '/comercial/fila', 'importou: vai para a fila pedir carga');
    const leads = amb.db.prepare('SELECT nome, empresa, email, telefone FROM leads ORDER BY nome').all().map((l) => ({ ...l }));
    assert.deepStrictEqual(leads, [
      { nome: 'Lead Dois', empresa: 'Empresa Dois', email: 'dois@exemplo.invalid', telefone: '(11) 90000-1002' },
      { nome: 'Lead Um', empresa: 'Empresa Um', email: 'um@exemplo.invalid', telefone: '(11) 90000-1001' }
    ]);
    await importar(n, `leads.${ext}`, gerar());
    assert.strictEqual(amb.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 2);
  });
}

test('leitura não importa; extensão não permitida é recusada', async () => {
  const leitura = await amb.logado('leitura@teste.local');
  const fd = new FormData();
  fd.append('planilha', new Blob(['a,b\n1,2']), 'leads.csv');
  assert.strictEqual((await leitura.post('/comercial/importar', fd)).status, 403);

  const equipe = await amb.logado('equipe@teste.local');
  const fd2 = new FormData();
  fd2.append('planilha', new Blob(['MZ']), 'virus.exe');
  const r = await equipe.post('/comercial/importar', fd2);
  assert.strictEqual(r.local, '/comercial');
});

// Planilha no formato da "Pesquisa de Leads" (dados fictícios)
const CAB_PESQUISA = ['Nota', 'Empresa', 'Site', 'Segmento', 'Cidade', 'Análise', 'Tipo de site', 'GTM', 'Problemas',
  'CNPJ', 'Razão social', 'Telefone', 'WhatsApp', 'Contato no site', 'E-mail', 'Instagram', 'Anúncios no Google', 'Obs'];
function planilhaPesquisa() {
  const linhas = [CAB_PESQUISA,
    ['40', 'Fábrica Fictícia B', 'fabrica-b.invalid', 'Fábrica', 'Cidade B', 'PERFIL: teste B', 'institucional', 'sim', '', '', '', '', '(11) 90000-2002', 'WhatsApp', '', '', 'ver anúncios', ''],
    ['100', 'Fábrica Fictícia A', 'fabrica-a.invalid', 'Fábrica', 'Cidade A', 'PERFIL: teste A', 'página única', 'NÃO', 'sem_gtm; sem_ga4', '00.000.000/0001-00', 'FABRICA A LTDA', '(11) 3000-1001', '(11) 90000-1001', 'nenhum botão', 'a@fabrica-a.invalid', '@fabricaa', 'ver anúncios', ''],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), 'Leads');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Problema', 'Peso']]), 'Legenda');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

test('planilha da Pesquisa de Leads é reconhecida e importada sem mapear colunas', async () => {
  amb.db.prepare('DELETE FROM leads').run();
  const n = await amb.logado('equipe@teste.local');
  const fd = new FormData();
  fd.append('planilha', new Blob([planilhaPesquisa()]), 'PESQUISA (Fábrica).xlsx');
  const tela = await n.post('/comercial/importar', fd);
  assert.strictEqual(tela.status, 200);
  assert.match(tela.texto, /Pesquisa de Leads reconhecida/);
  assert.match(tela.texto, /PESQUISA \(Fábrica\)\.xlsx/, 'nome do arquivo com acento correto');
  assert.doesNotMatch(tela.texto, /name="coluna_0"/, 'sem tabela de mapeamento');
  assert.match(tela.texto, /Importar 2 lead\(s\)/);
  const arquivo = tela.texto.match(/name="arquivo" value="([^"]+)"/)[1];
  const nome = tela.texto.match(/name="nome_original" value="([^"]+)"/)[1];

  const r = await n.post('/comercial/importar/confirmar', { arquivo, nome_original: nome });
  assert.strictEqual(r.local, '/comercial/fila');
  const leads = amb.db.prepare('SELECT * FROM leads ORDER BY id').all();
  // Entra na base comum, marcado com quem importou e o lote (RN-01, RN-05)
  assert.ok(leads.every((l) => l.responsavel_id === null && l.importado_por === amb.ids.equipe && l.lote_id), 'na base, com lote');
  const lote = amb.db.prepare('SELECT * FROM lotes_importacao WHERE id = ?').get(leads[0].lote_id);
  assert.strictEqual(lote.total, 2);
  assert.strictEqual(lote.arquivo, 'PESQUISA (Fábrica).xlsx');
  assert.deepStrictEqual(leads.map((l) => l.empresa), ['Fábrica Fictícia B', 'Fábrica Fictícia A'], 'maior nota entra por último (fica no topo)');
  const a = leads[1];
  assert.strictEqual(a.site, 'fabrica-a.invalid');
  assert.strictEqual(a.telefone, '(11) 3000-1001');
  assert.strictEqual(a.email, 'a@fabrica-a.invalid');
  assert.strictEqual(a.instagram, '@fabricaa');
  assert.strictEqual(a.cidade, 'Cidade A');
  assert.strictEqual(a.origem, 'Pesquisa de leads');
  assert.match(a.observacoes, /^Planilha: PESQUISA \(Fábrica\)\.xlsx$/m);
  assert.match(a.observacoes, /^Nota: 100$/m);
  assert.match(a.observacoes, /^Análise: PERFIL: teste A$/m);
  assert.match(a.observacoes, /^CNPJ: 00\.000\.000\/0001-00$/m);
  assert.doesNotMatch(a.observacoes, /ver anúncios/);
  assert.strictEqual(leads[0].telefone, null);
  assert.strictEqual(leads[0].whatsapp, '(11) 90000-2002', 'WhatsApp vai para o campo próprio');
  assert.strictEqual(a.whatsapp, '(11) 90000-1001');

  // De novo: nada duplica
  const fd2 = new FormData();
  fd2.append('planilha', new Blob([planilhaPesquisa()]), 'p.xlsx');
  const tela2 = await n.post('/comercial/importar', fd2);
  assert.match(tela2.texto, /Importar 0 lead\(s\)/);
});

test('planilha comum: colunas sugeridas e as demais vão para as observações', async () => {
  amb.db.prepare('DELETE FROM leads').run();
  const n = await amb.logado('equipe@teste.local');
  const fd = new FormData();
  fd.append('planilha', new Blob([Buffer.from('Empresa,Telefone,Ramo de atividade,Comentário extra\nLoja X,(11) 90000-3003,Varejo,ligar à tarde\n')]), 'lista.csv');
  const tela = await n.post('/comercial/importar', fd);
  assert.match(tela.texto, /Colunas reconhecidas/);
  assert.match(tela.texto, /<option value="empresa" selected>/);
  const arquivo = tela.texto.match(/name="arquivo" value="([^"]+)"/)[1];
  await n.post('/comercial/importar/confirmar', { arquivo, coluna_0: 'empresa', coluna_1: 'telefone', coluna_2: 'segmento', guardar_extras: '1' });
  const l = amb.db.prepare('SELECT * FROM leads').get();
  assert.strictEqual(l.segmento, 'Varejo');
  assert.strictEqual(l.observacoes, 'Comentário extra: ligar à tarde');
});
