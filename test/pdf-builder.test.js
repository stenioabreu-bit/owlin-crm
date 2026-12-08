// Testes do PDF Builder: importação, permissões, edição, prévia e geração do PDF.
// Usa uma biblioteca fictícia montada aqui (a real da OWLIN não fica no repositório).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { iniciarAmbiente } = require('./ajuda');

let amb;
before(async () => { amb = await iniciarAmbiente(); });
after(() => amb.encerrar());

// PNG 1x1 transparente
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

function zipFicticio({ prefixo = 'apresentacoes/', extras = {} } = {}) {
  const z = new AdmZip();
  const add = (nome, conteudo) => z.addFile(prefixo + nome, Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo));
  add('biblioteca/owlin.yml', 'conceito: Visão que Posiciona\nano: 2026\nlogo_fundo_escuro: owlin/logo.png\ncontato:\n  site: exemplo.test\n  email: contato@exemplo.test\n');
  add('biblioteca/owlin/logo.png', PNG);
  add('biblioteca/equipe.yml', 'pessoas:\n  - id: gustavo\n    nome: Pessoa Um\n    funcao: Direção\n    responsabilidade: Cuida do projeto.\n  - id: fernando\n    nome: Pessoa Dois\n    funcao: Tráfego\n    responsabilidade: Cuida dos anúncios.\n');
  add('biblioteca/metodo.yml', 'nome: Método Fictício\nrevisado: true\netapas:\n  - nome: Ver\n    descricao: Olhar tudo.\n');
  add('biblioteca/servicos.yml', 'revisado: true\nservicos:\n  - id: seo\n    nome: SEO\n    resultado: Aparecer no Google.\n    etapa: Ver\n');
  add('biblioteca/planos.yml', 'interno: true\n');
  add('biblioteca/cases/_modelo/case.yml', 'cliente: Modelo\n');
  add('empresas/empresa-ficticia/apresentacao.yml', 'empresa:\n  nome: Empresa Fictícia\n');
  add('empresas/exemplo-ficticio/apresentacao.yml', 'empresa:\n  nome: Exemplo\n');
  add('empresas/empresa-ficticia/script.js', 'alert(1)');
  add('pacote/saida/biblioteca/owlin.yml', 'conceito: errado\n');
  for (const [k, v] of Object.entries(extras)) add(k, v);
  return z.toBuffer();
}

async function enviarZip(n, buf) {
  const fd = new FormData();
  fd.append('arquivo', new Blob([buf], { type: 'application/zip' }), 'apresentacoes.zip');
  const r = await n.post('/pdf-builder/api/importar', fd);
  return { ...r, json: JSON.parse(r.texto) };
}

async function json(n, metodo, caminho, corpo) {
  const r = await fetch(amb.base + caminho, {
    method: metodo,
    headers: { cookie: n.cookie(), 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    redirect: 'manual'
  });
  const texto = await r.text();
  let dados; try { dados = JSON.parse(texto); } catch { dados = null; }
  return { status: r.status, dados, texto, local: r.headers.get('location'), csp: r.headers.get('content-security-policy') };
}

test('exige login', async () => {
  const r = await amb.navegador().get('/pdf-builder');
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.local, '/login');
});

test('sem biblioteca, a tela avisa e só o administrador importa', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const est = await json(equipe, 'GET', '/pdf-builder/api/estado');
  assert.strictEqual(est.dados.bibliotecaVazia, true);
  const r = await enviarZip(equipe, zipFicticio());
  assert.strictEqual(r.status, 403);
});

test('importa o zip: biblioteca e empresas, sem arquivos estranhos', async () => {
  const admin = await amb.logado('admin@teste.local');
  const r = await enviarZip(admin, zipFicticio());
  assert.strictEqual(r.status, 200, r.texto);
  assert.deepStrictEqual(r.json.empresas, ['empresa-ficticia']);
  const dados = path.join(amb.dir, 'apresentacoes');
  assert.ok(fs.existsSync(path.join(dados, 'biblioteca', 'owlin.yml')));
  assert.match(fs.readFileSync(path.join(dados, 'biblioteca', 'owlin.yml'), 'utf8'), /Visão que Posiciona/, 'ignora a cópia dentro de pacote/');
  assert.ok(!fs.existsSync(path.join(dados, 'empresas', 'empresa-ficticia', 'script.js')), 'só YAML, imagens e PDF');
  assert.ok(!fs.existsSync(path.join(dados, 'empresas', 'exemplo-ficticio')));

  // De novo: a empresa que já existe não é sobrescrita
  fs.appendFileSync(path.join(dados, 'empresas', 'empresa-ficticia', 'apresentacao.yml'), 'marca: local\n');
  const r2 = await enviarZip(admin, zipFicticio());
  assert.deepStrictEqual(r2.json.ignoradas, ['empresa-ficticia']);
  assert.match(fs.readFileSync(path.join(dados, 'empresas', 'empresa-ficticia', 'apresentacao.yml'), 'utf8'), /marca: local/);
});

test('zip sem biblioteca é recusado', async () => {
  const admin = await amb.logado('admin@teste.local');
  const z = new AdmZip(); z.addFile('qualquer/coisa.yml', Buffer.from('a: 1'));
  const r = await enviarZip(admin, z.toBuffer());
  assert.strictEqual(r.status, 400);
  assert.match(r.json.erro, /biblioteca/);
});

test('tela e arquivos: CSP libera só as fontes e não serve arquivos internos', async () => {
  const leitura = await amb.logado('leitura@teste.local');
  const tela = await json(leitura, 'GET', '/pdf-builder');
  assert.strictEqual(tela.status, 200);
  assert.match(tela.csp, /fonts\.googleapis\.com/);
  assert.match(tela.csp, /script-src 'self';/);
  assert.strictEqual((await json(leitura, 'GET', '/pdf-builder/app/app.js')).status, 200);
  assert.strictEqual((await json(leitura, 'GET', '/pdf-builder/arq/biblioteca/owlin/logo.png')).status, 200);
  assert.strictEqual((await json(leitura, 'GET', '/pdf-builder/arq/biblioteca/planos.yml')).status, 404);
  assert.strictEqual((await json(leitura, 'GET', '/pdf-builder/arq/..%2F..%2Fowlin.db')).status, 404);
  assert.strictEqual((await json(leitura, 'GET', '/pdf-builder/arq/biblioteca/..%2F..%2Fsegredo-sessao.txt')).status, 404);
});

test('leitura não cria nem edita; equipe não mexe na biblioteca', async () => {
  const leitura = await amb.logado('leitura@teste.local');
  assert.strictEqual((await json(leitura, 'POST', '/pdf-builder/api/empresa', { nome: 'X' })).status, 403);
  assert.strictEqual((await json(leitura, 'PUT', '/pdf-builder/api/empresa/empresa-ficticia', { empresa: { nome: 'Y' } })).status, 403);
  const equipe = await amb.logado('equipe@teste.local');
  assert.strictEqual((await json(equipe, 'PUT', '/pdf-builder/api/biblioteca/contatos', { site: 'x' })).status, 403);
  assert.strictEqual((await json(equipe, 'GET', '/pdf-builder/api/empresa/..%2F..%2Fx')).status, 400);
});

test('pedido de outro site é bloqueado', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const r = await fetch(amb.base + '/pdf-builder/api/empresa', {
    method: 'POST',
    headers: { cookie: equipe.cookie(), 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
    body: JSON.stringify({ nome: 'Ataque' })
  });
  assert.strictEqual(r.status, 403);
});

test('equipe cria, edita, vê a prévia e gera o rascunho; o final respeita as travas', async () => {
  const equipe = await amb.logado('equipe@teste.local');
  const nova = await json(equipe, 'POST', '/pdf-builder/api/empresa', { nome: 'Padaria Fictícia' });
  assert.strictEqual(nova.status, 200);
  const id = nova.dados.id;
  assert.strictEqual(id, 'padaria-ficticia');

  const ap = (await json(equipe, 'GET', `/pdf-builder/api/empresa/${id}`)).dados;
  ap.capa.promessa = 'Ser achada por quem procura pão R$ 10';
  const salvo = await json(equipe, 'PUT', `/pdf-builder/api/empresa/${id}`, ap);
  assert.strictEqual(salvo.status, 200);
  assert.ok(salvo.dados.problemas.some((p) => /preço/.test(p)), 'trava do preço');

  const previa = await json(equipe, 'POST', '/pdf-builder/api/previa', ap);
  assert.match(previa.dados.html, /Padaria Fictícia/);
  assert.match(previa.dados.html, /\/pdf-builder\/arq\/biblioteca\/owlin\/logo\.png/);

  const final = await json(equipe, 'POST', `/pdf-builder/api/empresa/${id}/gerar`, { final: true });
  assert.strictEqual(final.dados.ok, false);

  const rasc = await json(equipe, 'POST', `/pdf-builder/api/empresa/${id}/gerar`, { final: false });
  assert.strictEqual(rasc.status, 200, rasc.texto);
  assert.strictEqual(rasc.dados.ok, true);
  assert.strictEqual(rasc.dados.arquivo, undefined, 'não expõe o caminho no servidor');
  const pdf = await fetch(amb.base + rasc.dados.url, { headers: { cookie: equipe.cookie() } });
  assert.strictEqual(pdf.status, 200);
  assert.strictEqual(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

  const arq = await json(equipe, 'POST', `/pdf-builder/api/empresa/${id}/arquivar`);
  assert.strictEqual(arq.status, 200);
  const lista = (await json(equipe, 'GET', '/pdf-builder/api/estado')).dados.empresas.map((e) => e.id);
  assert.ok(!lista.includes(id));
  assert.ok(fs.existsSync(path.join(amb.dir, 'apresentacoes', 'empresas', '_arquivadas', id)), 'arquivar não apaga');
  const log = amb.db.prepare("SELECT COUNT(*) AS n FROM auditoria WHERE acao LIKE 'pdf-builder:%'").get().n;
  assert.ok(log >= 4);
});
