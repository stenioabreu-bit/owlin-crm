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
    assert.strictEqual(r.local, '/comercial');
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
