// PDF Builder: monta as apresentações de prospecção OWLIN (12 páginas) e gera o PDF.
// Veio do app "OWLIN Apresentações" (servidor local); aqui roda dentro do CRM, com login.
// Dados em <dados do CRM>/apresentacoes/{biblioteca,empresas}: arquivos YAML + imagens + PDFs.
// Permissões: leitura vê e baixa; equipe cria, edita e gera; admin edita a biblioteca e importa.
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const multer = require('multer');
const AdmZip = require('adm-zip');
const { db, dirDados } = require('../db');
const { auditar } = require('../seguranca');
const motor = require('../pdf-builder/motor');
const { preencherComLead } = require('../pdf-builder/do-lead');

const { P, lerYaml, salvarYaml, lerBiblioteca, conferir, montarHtml, gerarPdf, nomeDoPdf } = motor;
motor.configurar(path.join(dirDados, 'apresentacoes'));

const router = express.Router();
const BASE = '/pdf-builder';
const PUBLICO = path.join(__dirname, '..', 'pdf-builder', 'publico');
const ID_OK = /^[a-z0-9][a-z0-9-]{0,80}$/;
const TIPOS_ARQ = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.pdf']);
const ORDEM = { leitura: 1, equipe: 2, admin: 3 };

const slug = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'empresa';
// Caminho absoluto → endereço servido pelo CRM (só arquivos de dentro da pasta de dados)
const urlDe = (abs) => BASE + '/arq/' + path.relative(P.DADOS, abs).split(path.sep).map(encodeURIComponent).join('/');
const dentroDe = (raiz, abs) => path.resolve(abs).startsWith(raiz + path.sep);

const erro = (res, status, msg) => res.status(status).json({ erro: msg });
// Quem assina o PDF: o usuário do CRM que gera ("Stenio Nycollas Campelo De Abreu" → "Stenio Abreu")
function assinaturaDe(usuario) {
  const p = String(usuario?.nome || '').trim().split(/\s+/).filter(Boolean);
  return p.length > 1 ? `${p[0]} ${p[p.length - 1]}` : (p[0] || '');
}
const nivelMinimo = (nivel) => (req, res, next) =>
  ORDEM[req.session.usuario.nivel] >= ORDEM[nivel] ? next()
    : erro(res, 403, 'Seu nível de acesso não permite esta ação. Fale com um administrador.');
const assincrono = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// As telas usam as fontes do Google (identidade visual da OWLIN): libera só elas aqui.
router.use(BASE, (req, res, next) => {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; script-src 'self'; " +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; " +
    "frame-src 'self'; frame-ancestors 'none'");
  next();
});

// ---------- Telas ----------
// A tela usa o layout do CRM (menu lateral); o conteúdo é montado pelo app.js
router.get(BASE, (req, res) => res.render('pdf-builder', {
  titulo: 'PDF Builder', ativo: 'pdf-builder', largo: true, estilosExtras: [BASE + '/app/app.css']
}));
router.use(BASE + '/app', express.static(PUBLICO, { index: false }));

// Imagens e PDFs da biblioteca e das empresas
router.get(BASE + '/arq/*', (req, res) => {
  const partes = req.params[0].split('/').filter(Boolean);
  const abs = path.resolve(P.DADOS, ...partes);
  const permitido = (dentroDe(P.BIB, abs) || dentroDe(P.EMPRESAS, abs)) && TIPOS_ARQ.has(path.extname(abs).toLowerCase());
  if (!permitido || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).send('Não encontrado');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(abs);
});

// ---------- API ----------
const api = express.Router();
router.use(BASE + '/api', express.json({ limit: '30mb' }), api);

function listarEmpresas() {
  return fs.readdirSync(P.EMPRESAS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('_') && fs.existsSync(path.join(P.EMPRESAS, d.name, 'apresentacao.yml')))
    .map((d) => {
      const pasta = path.join(P.EMPRESAS, d.name);
      const ap = lerYaml(path.join(pasta, 'apresentacao.yml'));
      const nome = ap.empresa?.nome ?? d.name;
      const pdf = (final) => {
        const arq = path.join(pasta, nomeDoPdf(nome, final));
        return fs.existsSync(arq) ? { url: urlDe(arq), quando: fs.statSync(arq).mtime } : null;
      };
      return {
        id: d.name, nome, cidade: ap.empresa?.cidade ?? '', segmento: ap.empresa?.segmento ?? '',
        atualizado: fs.statSync(path.join(pasta, 'apresentacao.yml')).mtime,
        pdfFinal: pdf(true), pdfRascunho: pdf(false)
      };
    })
    .sort((a, b) => b.atualizado - a.atualizado);
}

// Modelo de uma apresentação nova (o que dá para deixar pronto sem inventar nada da empresa).
function modeloNovo(nome) {
  const mes = new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return {
    empresa: { nome, segmento: '', cidade: '' },
    contato_cliente: { nome: '', cargo: '' },
    remetente: 'gustavo',
    data: mes,
    capa: { promessa: '' },
    // Páginas 2, 3, 4 e 7 começam vazias: a tela preenche com os textos prontos da biblioteca.
    diagnostico: { titulo: '', itens: [], marcados: [] },
    vazamentos: [],
    custo: { frase: '', pontos: [] },
    metodo_aplicacao: {},
    operacao: [],
    prova: { cases: [], titulo: 'Como entregamos', alternativa: [] },
    equipe: ['gustavo', 'fernando'],
    plano: [
      { periodo: '30 dias', subtitulo: 'Arrumar a casa', itens: [] },
      { periodo: '60 dias', subtitulo: 'Ligar a captação', itens: [] },
      { periodo: '90 dias', subtitulo: 'Ajustar e crescer', itens: [] }
    ],
    entrega: { titulo: 'O que vocês recebem', itens: [], como_funciona: [], nao_incluso: [], frase_investimento: '' },
    proximo_passo: { acao: '', horarios: ['', ''], resposta: '' }
  };
}
const CABECALHO = '# Apresentação de prospecção OWLIN, editada pelo PDF Builder do CRM.\n\n';

// Estado geral: biblioteca + lista de empresas + o que este usuário pode fazer
api.get('/estado', (req, res) => {
  const bib = lerBiblioteca();
  bib.cases = bib.cases.map((c) => ({ ...c, imagensUrl: (c.imagens ?? []).map((i) => urlDe(path.join(P.BIB, 'cases', c.id, i))) }));
  bib.equipe = bib.equipe.map((p) => ({ ...p, fotoUrl: p.foto ? urlDe(path.join(P.BIB, p.foto)) : '' }));
  const nivel = req.session.usuario.nivel;
  res.set('Cache-Control', 'no-store').json({
    biblioteca: bib,
    empresas: listarEmpresas(),
    bibliotecaVazia: !fs.existsSync(path.join(P.BIB, 'owlin.yml')),
    podeEditar: ORDEM[nivel] >= ORDEM.equipe,
    ehAdmin: nivel === 'admin',
    assinatura: assinaturaDe(req.session.usuario)
  });
});

// Nova empresa
api.post('/empresa', nivelMinimo('equipe'), (req, res) => {
  const nome = String(req.body.nome ?? '').trim();
  if (!nome) return erro(res, 400, 'Escreva o nome da empresa.');
  let id = slug(nome), n = 2;
  while (fs.existsSync(path.join(P.EMPRESAS, id))) id = `${slug(nome)}-${n++}`;
  fs.mkdirSync(path.join(P.EMPRESAS, id), { recursive: true });
  // Criada a partir de um lead: já vem com segmento, cidade e contato
  const ap = modeloNovo(nome);
  const texto = (v) => String(v ?? '').trim().slice(0, 120);
  ap.empresa.segmento = texto(req.body.segmento);
  ap.empresa.cidade = texto(req.body.cidade);
  ap.contato_cliente.nome = texto(req.body.contato);
  salvarYaml(path.join(P.EMPRESAS, id, 'apresentacao.yml'), ap, CABECALHO);
  auditar(req, 'pdf-builder: nova apresentação', id);
  res.json({ id });
});

// Uma empresa: confere o id e a existência antes de qualquer ação
api.use('/empresa/:id', (req, res, next) => {
  const id = req.params.id;
  if (!ID_OK.test(id)) return erro(res, 400, 'Empresa inválida.');
  req.pasta = path.join(P.EMPRESAS, id);
  req.arqAp = path.join(req.pasta, 'apresentacao.yml');
  if (!fs.existsSync(req.arqAp)) return erro(res, 404, 'Empresa não encontrada.');
  next();
});

api.get('/empresa/:id', (req, res) => res.set('Cache-Control', 'no-store').json(lerYaml(req.arqAp)));

api.put('/empresa/:id', nivelMinimo('equipe'), (req, res) => {
  const ap = req.body;
  if (!ap || typeof ap !== 'object' || Array.isArray(ap)) return erro(res, 400, 'Dados inválidos.');
  salvarYaml(req.arqAp, ap, CABECALHO);
  res.json({ ok: true, problemas: conferir(ap, lerBiblioteca()) });
});

api.post('/empresa/:id/gerar', nivelMinimo('equipe'), assincrono(async (req, res) => {
  const final = !!req.body.final;
  const r = await gerarPdf(req.params.id, { final, assinatura: assinaturaDe(req.session.usuario) });
  if (r.ok) auditar(req, 'pdf-builder: gerou PDF ' + (final ? 'final' : 'rascunho'), req.params.id);
  res.json({ ...r, arquivo: undefined, url: r.arquivo ? urlDe(r.arquivo) : null });
}));

// Não apaga: move para empresas/_arquivadas/
api.post('/empresa/:id/arquivar', nivelMinimo('equipe'), (req, res) => {
  const destinoDir = path.join(P.EMPRESAS, '_arquivadas');
  fs.mkdirSync(destinoDir, { recursive: true });
  let destino = path.join(destinoDir, req.params.id), n = 2;
  while (fs.existsSync(destino)) destino = path.join(destinoDir, `${req.params.id}-${n++}`);
  fs.renameSync(req.pasta, destino);
  auditar(req, 'pdf-builder: arquivou apresentação', req.params.id);
  res.json({ ok: true });
});

// Reuniões agendadas de quem está usando, num dia: a página 11 avisa conflito de horário
api.get('/agenda', (req, res) => {
  const data = String(req.query.data || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return erro(res, 400, 'Data inválida.');
  const reunioes = db.prepare(`
    SELECT r.horario, r.duracao_min, r.titulo, c.nome AS cliente
    FROM reunioes r LEFT JOIN clientes c ON c.id = r.cliente_id
    WHERE r.data = ? AND r.status = 'agendado' AND r.usuario_id = ?
    UNION ALL
    SELECT r.horario, r.duracao_min, 'Reunião de venda' AS titulo, COALESCE(l.empresa, l.nome) AS cliente
    FROM reunioes_lead r JOIN leads l ON l.id = r.lead_id
    WHERE r.data = ? AND r.status = 'agendada' AND r.usuario_id = ?
    ORDER BY 1
  `).all(data, req.session.usuario.id, data, req.session.usuario.id);
  res.set('Cache-Control', 'no-store').json({ data, reunioes });
});

// Prévia ao vivo (não salva nada)
api.post('/previa', (req, res) => {
  const ap = req.body || {};
  const bib = lerBiblioteca();
  res.json({ html: montarHtml(ap, bib, { final: true, urlDe, assinatura: assinaturaDe(req.session.usuario) }), problemas: conferir(ap, bib) });
});

// ---------- Biblioteca (só administrador) ----------
api.put('/biblioteca/contatos', nivelMinimo('admin'), (req, res) => {
  const owlin = lerYaml(path.join(P.BIB, 'owlin.yml'));
  const campos = {};
  for (const k of ['instagram', 'site', 'whatsapp', 'email']) if (k in req.body) campos[k] = String(req.body[k] ?? '');
  owlin.contato = { ...owlin.contato, ...campos };
  salvarYaml(path.join(P.BIB, 'owlin.yml'), owlin, '# Dados fixos da OWLIN (editado pelo PDF Builder).\n\n');
  auditar(req, 'pdf-builder: editou contatos da biblioteca');
  res.json({ ok: true });
});

api.put('/biblioteca/equipe', nivelMinimo('admin'), (req, res) => {
  const pessoas = (Array.isArray(req.body.pessoas) ? req.body.pessoas : [])
    .map(({ fotoUrl, ...p }) => ({ ...p, id: ID_OK.test(p.id ?? '') ? p.id : slug(p.nome) }));
  salvarYaml(path.join(P.BIB, 'equipe.yml'), { pessoas }, '# Equipe OWLIN (editado pelo PDF Builder). Fotos em biblioteca/equipe/.\n\n');
  auditar(req, 'pdf-builder: editou equipe da biblioteca');
  res.json({ ok: true });
});

api.put('/biblioteca/case', nivelMinimo('admin'), (req, res) => {
  const { id: idPedido, imagensUrl, ...c } = req.body;
  let id = idPedido && ID_OK.test(idPedido) ? idPedido : null;
  if (!id) { // case novo: nunca sobrescreve outro com o mesmo nome
    id = slug(c.cliente); let n = 2;
    while (fs.existsSync(path.join(P.BIB, 'cases', id))) id = `${slug(c.cliente)}-${n++}`;
  }
  fs.mkdirSync(path.join(P.BIB, 'cases', id), { recursive: true });
  salvarYaml(path.join(P.BIB, 'cases', id, 'case.yml'), c, '# Case OWLIN (editado pelo PDF Builder).\n\n');
  auditar(req, 'pdf-builder: salvou case', id);
  res.json({ ok: true, id });
});

// Envio de imagem (foto da equipe ou print de case)
api.post('/upload', nivelMinimo('admin'), (req, res) => {
  const { destino, nome, dados } = req.body;
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(dados ?? '');
  if (!m) return erro(res, 400, 'Envie uma imagem PNG, JPG ou WEBP.');
  const conteudo = Buffer.from(m[2], 'base64');
  if (conteudo.length > 20 * 1024 * 1024) return erro(res, 400, 'Imagem grande demais (máximo 20 MB).');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const base = slug(path.parse(String(nome ?? 'imagem')).name) + '-' + Date.now().toString(36) + '.' + ext;
  let pastaDestino, relativo;
  if (destino === 'equipe') { pastaDestino = path.join(P.BIB, 'equipe'); relativo = 'equipe/' + base; }
  else if (typeof destino === 'string' && destino.startsWith('case:') && ID_OK.test(destino.slice(5))) {
    pastaDestino = path.join(P.BIB, 'cases', destino.slice(5)); relativo = base;
  } else return erro(res, 400, 'Destino inválido.');
  fs.mkdirSync(pastaDestino, { recursive: true });
  const abs = path.join(pastaDestino, base);
  fs.writeFileSync(abs, conteudo);
  res.json({ arquivo: relativo, url: urlDe(abs) });
});

// ---------- Importar a pasta do app antigo (zip) ----------
// Aceita o zip da pasta "apresentacoes" (ou da pasta de dados compartilhada): usa só
// biblioteca/ e empresas/. A biblioteca é substituída; empresas que já existem aqui não
// são tocadas. Só entram YAML, imagens e PDFs.
const EXT_IMPORTAVEIS = new Set(['.yml', '.yaml', '.md', '.txt', ...TIPOS_ARQ]);
const LIMITE_ZIP = 200 * 1024 * 1024;
const LIMITE_ARQUIVO = 25 * 1024 * 1024;
const uploadZip = multer({ dest: os.tmpdir(), limits: { fileSize: LIMITE_ZIP, files: 1 } }).single('arquivo');

function importarZip(arquivo) {
  const zip = new AdmZip(arquivo);
  const entradas = zip.getEntries().filter((e) => !e.isDirectory);
  const nome = (e) => e.entryName.replace(/\\/g, '/');
  const ref = entradas.map(nome)
    .filter((n) => /(^|\/)biblioteca\/owlin\.yml$/.test(n) && !/(^|\/)(pacote|node_modules|__MACOSX)\//.test(n))
    .sort((a, b) => a.length - b.length)[0];
  if (!ref) throw Object.assign(new Error('O zip não tem a pasta "biblioteca" (com o owlin.yml).'), { status: 400 });
  const prefixo = ref.slice(0, ref.length - 'biblioteca/owlin.yml'.length);

  const empresasAntes = new Set(fs.readdirSync(P.EMPRESAS));
  const r = { biblioteca: 0, empresas: new Set(), ignoradas: new Set() };
  for (const e of entradas) {
    const n = nome(e);
    if (!n.startsWith(prefixo)) continue;
    const partes = n.slice(prefixo.length).split('/');
    if (!['biblioteca', 'empresas'].includes(partes[0])) continue;
    if (partes.some((p) => !p || p === '.' || p === '..' || p.startsWith('.'))) continue;
    if (!EXT_IMPORTAVEIS.has(path.extname(n).toLowerCase())) continue;
    if (e.header.size > LIMITE_ARQUIVO) continue;
    if (partes[0] === 'empresas') {
      const id = partes[1];
      if (partes.length < 3 || !ID_OK.test(id) || id === 'exemplo-ficticio') continue;
      if (empresasAntes.has(id)) { r.ignoradas.add(id); continue; }
      r.empresas.add(id);
    } else r.biblioteca++;
    const destino = path.resolve(P.DADOS, ...partes);
    if (!dentroDe(P.DADOS, destino)) continue;
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, e.getData());
  }
  return { biblioteca: r.biblioteca, empresas: [...r.empresas], ignoradas: [...r.ignoradas] };
}

api.post('/importar', nivelMinimo('admin'), (req, res, next) => {
  uploadZip(req, res, (err) => {
    if (err) return erro(res, 400, err.code === 'LIMIT_FILE_SIZE' ? 'Zip grande demais (máximo 200 MB).' : 'Não foi possível receber o arquivo.');
    if (!req.file) return erro(res, 400, 'Escolha o arquivo .zip.');
    try {
      const r = importarZip(req.file.path);
      auditar(req, 'pdf-builder: importou biblioteca/empresas',
        `${r.biblioteca} arquivos da biblioteca; empresas: ${r.empresas.join(', ') || 'nenhuma'}`);
      res.json(r);
    } catch (e) {
      if (e.status) return erro(res, e.status, e.message);
      next(e);
    } finally {
      fs.rm(req.file.path, { force: true }, () => {});
    }
  });
});

api.use((req, res) => erro(res, 404, 'Rota não encontrada.'));
// Erros da API respondem em JSON (a tela mostra a mensagem)
api.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return erro(res, 413, 'Conteúdo grande demais.');
  if (err.type === 'entity.parse.failed') return erro(res, 400, 'Dados inválidos.');
  console.error(err);
  erro(res, 500, 'Algo deu errado: ' + err.message);
});

// ---------- Ligação com o funil de leads (usado por rotas/comercial.js) ----------
// Situação da apresentação de um lead: existe? quais PDFs já saíram?
function situacaoApresentacao(id) {
  if (!id || !ID_OK.test(id)) return null;
  const pasta = path.join(P.EMPRESAS, id);
  const arq = path.join(pasta, 'apresentacao.yml');
  if (!fs.existsSync(arq)) return null;
  const ap = lerYaml(arq);
  const nome = ap.empresa?.nome ?? id;
  const pdf = (final) => {
    const f = path.join(pasta, nomeDoPdf(nome, final));
    return fs.existsSync(f) ? { url: urlDe(f), quando: fs.statSync(f).mtime } : null;
  };
  return { id, editor: `${BASE}#editor/${id}`, rascunho: pdf(false), final: pdf(true), pendencias: conferir(ap, lerBiblioteca()) };
}

// Cria a apresentação de um lead já com o diagnóstico que ele comprova. Devolve { id, problemas }.
function criarApresentacaoDoLead(req, lead, validacao) {
  const nome = String(lead.empresa || lead.nome || 'Empresa').trim();
  let id = slug(nome), n = 2;
  while (fs.existsSync(path.join(P.EMPRESAS, id))) id = `${slug(nome)}-${n++}`;
  fs.mkdirSync(path.join(P.EMPRESAS, id), { recursive: true });
  const ap = modeloNovo(nome);
  const texto = (v) => String(v ?? '').trim().slice(0, 120);
  ap.lead_id = lead.id; // a tela do PDF Builder mostra o atalho de volta para o lead
  ap.empresa.segmento = texto(lead.segmento);
  ap.empresa.cidade = texto(lead.cidade);
  ap.contato_cliente.nome = lead.empresa ? texto(lead.nome) : '';
  const problemas = preencherComLead(ap, lerBiblioteca(), lead, validacao);
  salvarYaml(path.join(P.EMPRESAS, id, 'apresentacao.yml'), ap, CABECALHO);
  auditar(req, 'pdf-builder: nova apresentação do lead', `${id} (lead ${lead.id})`);
  return { id, problemas };
}

async function gerarPdfDaApresentacao(req, id, final) {
  const r = await gerarPdf(id, { final, assinatura: assinaturaDe(req.session.usuario) });
  if (r.ok) auditar(req, 'pdf-builder: gerou PDF ' + (final ? 'final' : 'rascunho') + ' pelo funil', id);
  return r;
}

const bibliotecaPronta = () => fs.existsSync(path.join(P.BIB, 'owlin.yml'));

module.exports = router;
Object.assign(module.exports, { situacaoApresentacao, criarApresentacaoDoLead, gerarPdfDaApresentacao, bibliotecaPronta });
