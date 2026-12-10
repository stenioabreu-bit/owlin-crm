// Comercial: leads, importação por planilha, validação automática do site,
// sugestão de produtos e conversão em cliente.
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { db, dirDados } = require('../db');
const { requireNivel, ehGestor, podeFechar } = require('../auth');
const { auditar } = require('../seguranca');
const pdfBuilder = require('./pdf-builder');
const fila = require('../fila');
const { lerBiblioteca } = require('../pdf-builder/motor');
const { problemasDoLead, problemasNaBiblioteca } = require('../pdf-builder/do-lead');
const { validarSite, sugerirProdutos, ROTULOS_CHECKS } = require('../validador-site');
const { contatosDasObservacoes, planoPreenchimento, linkWhatsapp, whatsappConfirmado, formatarTelefone, ORIGEM_MANUAL, ORIGEM_EQUIPE, tipoTelefone } = require('../contatos-site');

const rotas = express.Router();

const dirImportacoes = path.join(dirDados, 'importacoes');
if (!fs.existsSync(dirImportacoes)) fs.mkdirSync(dirImportacoes, { recursive: true });

const uploadPlanilha = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, dirImportacoes),
    filename: (req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ['.csv', '.xlsx', '.xls'].includes(path.extname(file.originalname).toLowerCase()))
});

// Campos do lead que a importação pode preencher (ordem de exibição no mapeamento)
const CAMPOS_LEAD = {
  nome: 'Nome do lead', empresa: 'Empresa', cnpj: 'CNPJ', telefone: 'Telefone', whatsapp: 'WhatsApp', email: 'E-mail', site: 'Site',
  instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube',
  tiktok: 'TikTok', google_business: 'Google Business', rede_outra: 'Outra rede social',
  origem: 'Origem do lead', segmento: 'Segmento', cidade: 'Cidade', estado: 'UF', observacoes: 'Observações'
};

function lerPlanilha(caminho) {
  // CSV: aceita UTF-8 (com ou sem BOM) e o padrão do Excel no Windows (ANSI/latin1)
  let wb;
  if (path.extname(caminho).toLowerCase() === '.csv') {
    const buf = fs.readFileSync(caminho);
    let texto;
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { texto = new TextDecoder('windows-1252').decode(buf); }
    wb = XLSX.read(texto.replace(/^\uFEFF/, ''), { type: 'string', raw: false });
  } else {
    wb = XLSX.readFile(caminho, { raw: false });
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  const linhas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
    .map((l) => l.map((c) => String(c).trim()))
    .filter((l) => l.some(Boolean));
  return linhas;
}

function normalizarChave(v) {
  return String(v || '').toLowerCase().replace(/\s+/g, '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
}

// Sugere o campo do sistema a partir do nome da coluna da planilha
function sugerirCampo(cabecalho) {
  const h = String(cabecalho).toLowerCase();
  const mapa = [
    [/cnpj/, 'cnpj'], [/empresa|raz[aã]o|neg[oó]cio/, 'empresa'], [/nome|contato|respons/, 'nome'],
    [/whats|zap/, 'whatsapp'], [/telefone|fone|celular/, 'telefone'], [/e-?mail/, 'email'],
    [/site|url|dom[ií]nio|www/, 'site'], [/insta/, 'instagram'], [/face/, 'facebook'],
    [/linked/, 'linkedin'], [/youtube/, 'youtube'], [/tik/, 'tiktok'],
    [/google|gmn|gbp|meu neg/, 'google_business'], [/origem|fonte|canal/, 'origem'],
    [/segmento|nicho|ramo|setor/, 'segmento'], [/cidade|munic/, 'cidade'],
    [/estado|^uf$|\buf\b/, 'estado'], [/obs|nota|coment/, 'observacoes']
  ];
  for (const [re, campo] of mapa) if (re.test(h)) return campo;
  return '';
}

// ---- Lista e funil ----
// Nota da Pesquisa de Leads (fica nas observações quando o lead veio de lá)
const notaDe = (l) => { const m = /^Nota: (\d+)/m.exec(l.observacoes || ''); return m ? Number(m[1]) : null; };

// O que fazer em cada etapa do funil (aparece no topo das colunas e na ficha)
const ETAPAS = {
  novo: 'Confira o site e a nota. Os bons, valide.',
  validado: 'Lead bom: faça o primeiro contato.',
  em_contato: 'Conversando: monte a apresentação.',
  follow_up: 'Retorno combinado ou próxima tentativa, com data.',
  proposta: 'Proposta enviada: feche o negócio.',
  ganho: 'Fechou: cadastre como cliente.',
  perdido: 'Fica guardado para outra hora.'
};
const POR_COLUNA = 40;
const STATUS_LEAD_ROTULO = fila.ETAPAS;

rotas.get('/comercial', (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim();
  const ver = req.query.ver === 'lista' || status ? 'lista' : 'funil';
  // De quem: todos, só os meus ou só os da base (sem responsável)
  const de = ['meus', 'base'].includes(req.query.de) ? req.query.de : 'todos';
  // SDR e vendedor veem a própria fila e a base; o gestor vê todas as filas (RN-32a, RN-33)
  const gestor = ehGestor(req.session.usuario);
  let sql = `SELECT l.*, u.nome AS responsavel FROM leads l LEFT JOIN usuarios u ON u.id = l.responsavel_id WHERE 1=1`;
  const params = [];
  if (de === 'meus') { sql += ' AND l.responsavel_id = ?'; params.push(req.session.usuario.id); }
  if (de === 'base') sql += ' AND l.responsavel_id IS NULL';
  if (de === 'todos' && !gestor) { sql += ' AND (l.responsavel_id IS NULL OR l.responsavel_id = ?)'; params.push(req.session.usuario.id); }
  if (q) {
    sql += ' AND (l.nome LIKE ? OR l.empresa LIKE ? OR l.email LIKE ? OR l.site LIKE ? OR l.telefone LIKE ? OR l.whatsapp LIKE ? OR l.cidade LIKE ? OR l.segmento LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like, like);
  }
  if (status && ver === 'lista') { sql += ` AND (${fila.ETAPA_SQL.replace(/(status|proxima_tentativa_em)/g, 'l.$1')}) = ?`; params.push(status); }
  sql += ' ORDER BY l.id DESC';
  if (ver === 'lista') sql += ' LIMIT 300';
  const leads = db.prepare(sql).all(...params).map((l) => ({ ...l, nota: notaDe(l), etapa: fila.etapaDe(l) }));
  const porStatus = {};
  const filtroDe = de === 'meus' ? ' WHERE responsavel_id = ?' : de === 'base' ? ' WHERE responsavel_id IS NULL'
    : gestor ? '' : ' WHERE (responsavel_id IS NULL OR responsavel_id = ?)';
  const pFiltro = de === 'meus' || (de === 'todos' && !gestor) ? [req.session.usuario.id] : [];
  for (const r of db.prepare(`SELECT ${fila.ETAPA_SQL} AS status, COUNT(*) AS n FROM leads${filtroDe} GROUP BY 1`).all(...pFiltro)) porStatus[r.status] = r.n;

  // Funil: uma coluna por etapa, maiores notas primeiro
  const colunas = {};
  if (ver === 'funil') {
    for (const st of Object.keys(ETAPAS)) {
      const da = leads.filter((l) => l.etapa === st);
      // Follow-up: a data mais próxima (e as atrasadas) primeiro; nas outras, maiores notas primeiro
      if (st === 'follow_up') da.sort((a, b) => a.proxima_tentativa_em.localeCompare(b.proxima_tentativa_em));
      else da.sort((a, b) => (b.nota ?? -1) - (a.nota ?? -1) || b.id - a.id);
      const hoje = db.prepare("SELECT date('now','localtime') AS d").get().d;
      // Mini-resumo do cartão: tentativas da cadência e a próxima data (só de quem está na fila de alguém)
      const mostrar = da.slice(0, POR_COLUNA).map((l) => (l.responsavel_id && ['validado', 'em_contato', 'follow_up'].includes(st)
        ? { ...l, cad: fila.cadencia(l), prox: fila.proximaDoLead(l, hoje) } : l));
      colunas[st] = { total: da.length, leads: mostrar };
    }
  }
  res.render('comercial', { titulo: 'Comercial', ativo: 'comercial', leads, q, status, de, gestor, porStatus, ver, colunas, ETAPAS, CANAIS: fila.CANAIS, largo: ver === 'funil' });
});

// ---- Cadastro manual ----
function camposLead(body) {
  const v = (x) => (body[x] || '').trim() || null;
  const c = {};
  for (const campo of Object.keys(CAMPOS_LEAD)) c[campo] = v(campo);
  return c;
}

rotas.post('/comercial', requireNivel('equipe'), (req, res) => {
  const c = camposLead(req.body);
  if (!c.nome && !c.empresa) {
    req.session.flash = 'Informe ao menos o nome do lead ou a empresa.';
    return res.redirect('/comercial');
  }
  const r = db.prepare(`
    INSERT INTO leads (cnpj, nome, empresa, telefone, whatsapp, whatsapp_origem, email, site, instagram, facebook, linkedin, youtube, tiktok,
      google_business, rede_outra, origem, segmento, cidade, estado, observacoes, responsavel_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(c.cnpj, c.nome, c.empresa, c.telefone, c.whatsapp, c.whatsapp ? ORIGEM_MANUAL : null, c.email, c.site, c.instagram, c.facebook, c.linkedin, c.youtube,
    c.tiktok, c.google_business, c.rede_outra, c.origem, c.segmento, c.cidade, c.estado, c.observacoes,
    req.session.usuario.id);
  req.session.flash = 'Lead cadastrado.';
  res.redirect(`/comercial/${r.lastInsertRowid}`);
});

// ---- Importação ----
// Planilha da "Pesquisa de Leads" (projeto pesquisa-com-agentes): formato fixo, reconhecido
// pelo cabeçalho e importado sem mapear nada. As colunas sem campo próprio no lead (nota,
// análise, CNPJ, ferramentas...) vão para as observações, uma por linha.
const PESQUISA = {
  obrigatorias: ['Nota', 'Empresa', 'Site', 'Análise'],
  campos: { Empresa: 'empresa', Site: 'site', Segmento: 'segmento', Cidade: 'cidade', 'E-mail': 'email', Instagram: 'instagram',
    Telefone: 'telefone', WhatsApp: 'whatsapp' },
  origemWhatsapp: 'Origem do WhatsApp', // "divulgado no site" ou "celular da base, não confirmado"
  // texto de link que não serve fora da planilha
  semValor: ['Anúncios no Google', 'Anúncios na Meta', 'Site de quem fez']
};

const ehPesquisa = (cab) => PESQUISA.obrigatorias.every((c) => cab.includes(c));

// Nome do arquivo como o usuário vê (o navegador envia em UTF-8; o multer lê como latin1)
const nomeLegivel = (n) => { try { return Buffer.from(n, 'latin1').toString('utf8'); } catch { return n; } };

// Monta o plano da importação: { campo do lead: índice da coluna } + colunas que viram observações
function planoPesquisa(cab) {
  const mapa = {};
  for (const [col, campo] of Object.entries(PESQUISA.campos)) if (cab.includes(col)) mapa[campo] = cab.indexOf(col);
  const iOrigemZap = cab.indexOf(PESQUISA.origemWhatsapp);
  const usadas = new Set([...Object.values(mapa), iOrigemZap]);
  const extras = cab.map((c, i) => i).filter((i) => !usadas.has(i) && cab[i] && !PESQUISA.semValor.includes(cab[i]));
  return { mapa, extras, iOrigemZap };
}

function planoManual(cab, body) {
  const mapa = {};
  for (let i = 0; i < cab.length; i++) {
    const campo = body['coluna_' + i];
    if (campo && CAMPOS_LEAD[campo] && !(campo in mapa)) mapa[campo] = i;
  }
  const usadas = new Set(Object.values(mapa));
  const extras = body.guardar_extras ? cab.map((c, i) => i).filter((i) => !usadas.has(i)) : [];
  return { mapa, extras, iOrigemZap: -1 };
}

function planoSugerido(cab) {
  const mapa = {};
  cab.forEach((c, i) => { const campo = sugerirCampo(c); if (campo && !(campo in mapa)) mapa[campo] = i; });
  return mapa;
}

// Linha da planilha → lead (só campos preenchidos)
function montarLead(linha, cab, plano) {
  const lead = {};
  for (const [campo, i] of Object.entries(plano.mapa)) lead[campo] = (linha[i] || '').trim() || null;
  if (lead.whatsapp) {
    // Só fica no campo WhatsApp número que pode ter WhatsApp (fixo só se a empresa divulga)
    const origemZap = (plano.iOrigemZap >= 0 && (linha[plano.iOrigemZap] || '').trim()) || 'importado da planilha';
    if (linkWhatsapp(lead.whatsapp, { aceitaFixo: whatsappConfirmado(origemZap) })) {
      lead.whatsapp = formatarTelefone(lead.whatsapp) || lead.whatsapp;
      lead.whatsapp_origem = origemZap;
    } else {
      lead.observacoes = [lead.observacoes, `WhatsApp (não parece válido): ${lead.whatsapp}`].filter(Boolean).join('\n');
      lead.whatsapp = null;
    }
  }
  // CNPJ (coluna "CNPJ" de qualquer planilha) também vai para o campo próprio
  const iCnpj = cab.findIndex((c) => /^cnpj$/i.test(String(c).trim()));
  if (iCnpj >= 0 && chaveCnpj(linha[iCnpj])) lead.cnpj = String(linha[iCnpj]).trim();
  const obs = plano.extras
    .map((i) => [cab[i] || `Coluna ${i + 1}`, (linha[i] || '').trim()])
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`);
  if (obs.length) lead.observacoes = [lead.observacoes, ...obs].filter(Boolean).join('\n');
  return lead;
}

// Chaves de duplicidade: e-mail, telefone, WhatsApp, site e CNPJ (RN-02)
const chaveCnpj = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 14 ? 'cnpj:' + d : null; };
function chavesLead(lead) {
  return [...[lead.email, lead.telefone, lead.whatsapp, lead.site].filter(Boolean).map(normalizarChave), chaveCnpj(lead.cnpj)].filter(Boolean);
}

// chave → id do lead que já tem essa chave
function chavesExistentes() {
  const existentes = new Map();
  for (const l of db.prepare('SELECT id, email, telefone, whatsapp, site, cnpj FROM leads').all()) {
    for (const c of chavesLead(l)) if (!existentes.has(c)) existentes.set(c, l.id);
  }
  return existentes;
}

// Reimportação (RN-03, RN-04): o lead que já existe ganha os campos vazios; valor diferente vira alerta
const CAMPOS_REIMPORTACAO = ['nome', 'empresa', 'cnpj', 'telefone', 'whatsapp', 'email', 'site', 'instagram', 'facebook', 'linkedin',
  'youtube', 'tiktok', 'google_business', 'segmento', 'cidade', 'estado'];
const comparavel = (v) => String(v || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[^a-z0-9@]/g, '');
function completarExistente(id, novo, arquivo) {
  const atual = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!atual) return { completou: 0, alertas: 0 };
  const sets = {}, alertas = [];
  for (const c of CAMPOS_REIMPORTACAO) {
    const v = novo[c];
    if (!v) continue;
    if (!atual[c]) { sets[c] = v; if (c === 'whatsapp') sets.whatsapp_origem = novo.whatsapp_origem || null; }
    else if (comparavel(v) !== comparavel(atual[c])) alertas.push(`${CAMPOS_LEAD[c] || 'CNPJ'}: planilha "${v}", ficha "${atual[c]}"`);
  }
  const cols = Object.keys(sets);
  const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const alerta = alertas.length
    ? [atual.alerta_importacao, `Reimportação em ${hoje}${arquivo ? ' (' + arquivo + ')' : ''}: ${alertas.join('; ')}`].filter(Boolean).join('\n').slice(-2000)
    : atual.alerta_importacao;
  if (cols.length || alertas.length) {
    db.prepare(`UPDATE leads SET ${cols.map((c) => c + ' = ?, ').join('')}alerta_importacao = ?, atualizado_em = datetime('now','localtime') WHERE id = ?`)
      .run(...cols.map((c) => sets[c]), alerta, id);
  }
  return { completou: cols.filter((c) => c !== 'whatsapp_origem').length ? 1 : 0, alertas: alertas.length ? 1 : 0 };
}

const temIdentificacao = (l) => l.nome || l.empresa || l.email || l.telefone || l.whatsapp || l.site;

// Grava as linhas da planilha como leads (sem duplicar).
function gravarLeads(linhas, plano, { pesquisa, origem, arquivoOrigem, usuarioId }) {
  const cab = linhas[0];
  // Na pesquisa, entra da menor para a maior nota: a lista mostra os mais recentes primeiro,
  // então os leads de nota mais alta ficam no topo.
  let dados = linhas.slice(1);
  const iNota = cab.indexOf('Nota');
  if (pesquisa && iNota >= 0) dados = dados.sort((a, b) => (Number(a[iNota]) || 0) - (Number(b[iNota]) || 0));

  const existentes = chavesExistentes();
  // Importado entra na base comum (sem responsável), marcado com quem importou e o lote (RN-01, RN-05)
  const ins = db.prepare(`
    INSERT INTO leads (nome, empresa, telefone, whatsapp, whatsapp_origem, email, site, instagram, facebook, linkedin, youtube, tiktok,
      google_business, rede_outra, origem, segmento, cidade, estado, observacoes, importado_por, lote_id, cnpj)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let importados = 0, duplicados = 0, vazios = 0, completados = 0, comAlerta = 0;
  db.exec('BEGIN');
  try {
    const loteId = db.prepare('INSERT INTO lotes_importacao (arquivo, usuario_id) VALUES (?, ?)').run(arquivoOrigem || null, usuarioId).lastInsertRowid;
    for (const linha of dados) {
      const lead = montarLead(linha, cab, plano);
      if (!temIdentificacao(lead)) { vazios++; continue; }
      if (pesquisa && arquivoOrigem) lead.observacoes = [`Planilha: ${arquivoOrigem}`, lead.observacoes].filter(Boolean).join('\n');
      const chaves = chavesLead(lead);
      const jaExiste = chaves.find((c) => existentes.has(c));
      if (jaExiste) {
        duplicados++;
        const r = completarExistente(existentes.get(jaExiste), lead, arquivoOrigem);
        completados += r.completou; comAlerta += r.alertas;
        continue;
      }
      ins.run(lead.nome || null, lead.empresa || null, lead.telefone || null, lead.whatsapp || null, lead.whatsapp_origem || null,
        lead.email || null, lead.site || null,
        lead.instagram || null, lead.facebook || null, lead.linkedin || null, lead.youtube || null, lead.tiktok || null,
        lead.google_business || null, lead.rede_outra || null, lead.origem || origem, lead.segmento || null,
        lead.cidade || null, lead.estado || null, lead.observacoes || null, usuarioId, loteId, lead.cnpj || null);
      const novoId = db.prepare('SELECT last_insert_rowid() AS id').get().id;
      chaves.forEach((c) => existentes.set(c, novoId));
      importados++;
    }
    if (importados) db.prepare('UPDATE lotes_importacao SET total = ? WHERE id = ?').run(importados, loteId);
    else db.prepare('DELETE FROM lotes_importacao WHERE id = ?').run(loteId);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { importados, duplicados, vazios, completados, comAlerta };
}

rotas.post('/comercial/importar', requireNivel('equipe'), uploadPlanilha.single('planilha'), (req, res) => {
  if (!req.file) {
    req.session.flash = 'Envie uma planilha .csv, .xlsx ou .xls (até 10 MB).';
    return res.redirect('/comercial');
  }
  let linhas;
  try { linhas = lerPlanilha(req.file.path); } catch (e) {
    fs.unlinkSync(req.file.path);
    req.session.flash = 'Não consegui ler a planilha: ' + String(e.message).slice(0, 120);
    return res.redirect('/comercial');
  }
  if (linhas.length < 2) {
    fs.unlinkSync(req.file.path);
    req.session.flash = 'A planilha precisa de uma linha de cabeçalho e ao menos um lead.';
    return res.redirect('/comercial');
  }
  const cab = linhas[0];
  const pesquisa = ehPesquisa(cab);
  const plano = pesquisa ? planoPesquisa(cab) : { mapa: planoSugerido(cab), extras: [], iOrigemZap: -1 };

  // Prévia: quantos entram, quantos já existem, quantos sem contato
  const existentes = chavesExistentes();
  const leads = linhas.slice(1).map((l) => montarLead(l, cab, plano)).filter(temIdentificacao);
  const resumo = { total: leads.length, duplicados: 0, semContato: 0 };
  for (const l of leads) {
    if (chavesLead(l).some((c) => existentes.has(c))) resumo.duplicados++;
    if (!l.telefone && !l.whatsapp && !l.email) resumo.semContato++;
  }
  const iNota = cab.indexOf('Nota');
  const amostra = linhas.slice(1)
    .map((l) => ({ lead: montarLead(l, cab, plano), nota: iNota >= 0 ? l[iNota] : '' }))
    .filter((x) => temIdentificacao(x.lead))
    .sort((a, b) => (Number(b.nota) || 0) - (Number(a.nota) || 0))
    .slice(0, 5);

  res.render('leads-importar', {
    titulo: 'Importar leads', ativo: 'comercial',
    arquivo: req.file.filename, nomeOriginal: nomeLegivel(req.file.originalname),
    cabecalhos: cab, exemplo: linhas[1], pesquisa, resumo, amostra,
    mapaSugerido: plano.mapa, CAMPOS_LEAD
  });
});

rotas.post('/comercial/importar/confirmar', requireNivel('equipe'), (req, res) => {
  const arquivo = path.basename(req.body.arquivo || '');
  const caminho = path.join(dirImportacoes, arquivo);
  if (!arquivo || !fs.existsSync(caminho)) {
    req.session.flash = 'Arquivo da importação não encontrado — envie a planilha de novo.';
    return res.redirect('/comercial');
  }
  let linhas;
  try { linhas = lerPlanilha(caminho); } finally { fs.unlinkSync(caminho); }
  const cab = linhas[0];
  // O formato da pesquisa é conferido de novo aqui (não confia no formulário)
  const pesquisa = ehPesquisa(cab) && req.body.manual !== '1';
  const plano = pesquisa ? planoPesquisa(cab) : planoManual(cab, req.body);
  if (Object.keys(plano.mapa).length === 0) {
    req.session.flash = 'Nenhuma coluna foi ligada a um campo do lead: importação cancelada.';
    return res.redirect('/comercial');
  }
  // Origem curta (aparece na lista); o nome do arquivo fica nas observações
  const origem = pesquisa ? 'Pesquisa de leads' : null;
  const arquivoOrigem = String(req.body.nome_original || '').slice(0, 120);

  const { importados, duplicados, vazios, completados, comAlerta } = gravarLeads(linhas, plano, { pesquisa, origem, arquivoOrigem, usuarioId: req.session.usuario.id });
  const sobreDuplicados = duplicados
    ? `${duplicados} já existiam (não duplicaram${completados ? `; ${completados} ganharam dados que faltavam` : ''}${comAlerta ? `; ${comAlerta} com dados diferentes: veja o alerta na ficha` : ''})`
    : 'nenhum repetido';
  req.session.flash = `Importação concluída: ${importados} lead(s) na base, ${sobreDuplicados}, ${vazios} linha(s) vazia(s). Para trabalhar, peça uma carga em Minha fila.`;
  res.redirect(importados ? '/comercial/fila' : '/comercial');
});

// ---- Ficha ----
rotas.get('/comercial/:id(\\d+)', (req, res, next) => {
  const lead = db.prepare('SELECT l.*, u.nome AS responsavel FROM leads l LEFT JOIN usuarios u ON u.id = l.responsavel_id WHERE l.id = ?').get(req.params.id);
  if (!lead) return next();
  let validacao = null, produtos = [];
  if (lead.validacao) {
    try { validacao = JSON.parse(lead.validacao); } catch { validacao = null; }
  }
  if (lead.produtos_sugeridos) {
    try { produtos = JSON.parse(lead.produtos_sugeridos); } catch { produtos = []; }
  }
  const usuarios = db.prepare('SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome').all();
  require('../vendas').abriuFicha(req.session, lead.id); // tempo por lead (RN-34)
  // Apresentação do PDF Builder: a que já existe ou o que a nova traria marcado
  const bibliotecaPronta = pdfBuilder.bibliotecaPronta();
  const apresentacao = pdfBuilder.situacaoApresentacao(lead.apresentacao_id);
  const problemasPrevistos = !apresentacao && bibliotecaPronta
    ? problemasNaBiblioteca(problemasDoLead(lead, validacao), lerBiblioteca()).map((x) => x.p.rotulo) : [];
  res.render('lead-ficha', {
    titulo: lead.empresa || lead.nome || 'Lead', ativo: 'comercial',
    lead, validacao, produtos, usuarios, ROTULOS_CHECKS, CAMPOS_LEAD, apresentacao, problemasPrevistos, bibliotecaPronta,
    tentativas: fila.historico(lead.id), cad: fila.cadencia(lead), reunioes: fila.reunioesDoLead(lead.id), motivos: fila.motivosAtivos(), F: fila,
    etapa: fila.etapaDe(lead), prox: fila.proximaDoLead(lead), tipoFollowUp: fila.tipoFollowUp(lead), passos: fila.passosCadencia(lead),
    tabular: fila.RESULTADOS[req.query.tabular] ? req.query.tabular : null,
    importadoPor: lead.importado_por ? (db.prepare('SELECT nome FROM usuarios WHERE id = ?').get(lead.importado_por) || {}).nome : null
  });
});

rotas.post('/comercial/:id(\\d+)', requireNivel('equipe'), (req, res, next) => {
  const existe = db.prepare('SELECT id, whatsapp, whatsapp_origem FROM leads WHERE id = ?').get(req.params.id);
  if (!existe) return next();
  const c = camposLead(req.body);
  const responsavel = Number(req.body.responsavel_id) || null;
  // WhatsApp mudado à mão passa a valer como informado pela equipe
  const origemZap = !c.whatsapp ? null : c.whatsapp === existe.whatsapp ? existe.whatsapp_origem : ORIGEM_MANUAL;
  db.prepare(`
    UPDATE leads SET cnpj=?, nome=?, empresa=?, telefone=?, telefone2=?, whatsapp=?, whatsapp_origem=?, email=?, site=?, instagram=?, facebook=?, linkedin=?,
      youtube=?, tiktok=?, google_business=?, rede_outra=?, origem=?, segmento=?, cidade=?, estado=?,
      observacoes=?, responsavel_id=?, atualizado_em=datetime('now','localtime')
    WHERE id=?
  `).run(c.cnpj, c.nome, c.empresa, c.telefone, (req.body.telefone2 || '').trim() || null, c.whatsapp, origemZap, c.email, c.site, c.instagram, c.facebook, c.linkedin, c.youtube,
    c.tiktok, c.google_business, c.rede_outra, c.origem, c.segmento, c.cidade, c.estado, c.observacoes,
    responsavel, req.params.id);
  req.session.flash = 'Lead atualizado.';
  res.redirect(`/comercial/${req.params.id}`);
});

rotas.post('/comercial/:id(\\d+)/status', requireNivel('equipe'), (req, res) => {
  let status = ['novo', 'validado', 'em_contato', 'proposta', 'ganho', 'perdido'].includes(req.body.status) ? req.body.status : null;
  if (status === 'ganho' && !podeFechar(req.session.usuario)) {
    if ((req.get('accept') || '').includes('application/json')) return res.status(403).json({ erro: 'Só o vendedor fecha a venda.' });
    req.session.flash = 'Só o vendedor fecha a venda (o SDR agenda a reunião).';
    return res.redirect(`/comercial/${req.params.id}`);
  }
  const json = (req.get('accept') || '').includes('application/json');
  const lead = status && db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
  // Em contato só com contato registrado: sem nenhuma tentativa no ciclo, pede a tabulação (canal e resultado)
  if (lead && status === 'em_contato' && lead.status !== 'em_contato' && fila.cadencia(lead).feitas === 0) {
    if (lead.status !== 'perdido') {
      const erro = 'Registre a tentativa de contato (canal e resultado) para o lead ir para "Em contato".';
      if (json) return res.status(409).json({ erro, tabular: true });
      req.session.flash = erro;
      return res.redirect(`/comercial/${req.params.id}?tabular=contato_realizado#tentativas`);
    }
    status = 'validado'; // reabrir um perdido que nunca teve contato: volta para o primeiro contato
  }
  if (status) {
    // Saiu de Perdido: o motivo da perda deixa de valer
    // Voltar para Novo ou Validado tira o lead do follow-up (a data marcada deixa de valer)
    db.prepare(`UPDATE leads SET status = ?, motivo_perda = CASE WHEN ? = 'perdido' THEN motivo_perda ELSE NULL END,
      proxima_tentativa_em = CASE WHEN ? IN ('novo','validado') THEN NULL ELSE proxima_tentativa_em END,
      atualizado_em = datetime('now','localtime') WHERE id = ?`).run(status, status, status, req.params.id);
  }
  // Arrastar no funil manda por fetch e espera JSON
  if (json) {
    return status ? res.json({ ok: true, status }) : res.status(400).json({ erro: 'Etapa inválida.' });
  }
  if (status) req.session.flash = `Lead movido para "${STATUS_LEAD_ROTULO[status]}".`;
  res.redirect(req.body.voltar === 'funil' ? '/comercial' : `/comercial/${req.params.id}`);
});

// Validação automática do site
rotas.post('/comercial/:id(\\d+)/validar', requireNivel('equipe'), async (req, res, next) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
  if (!lead) return next();
  try {
    const resultado = await validarSite(lead.site);
    // Completa o cadastro com o que achou no site e nas observações da pesquisa (só campos vazios)
    const plano = planoPreenchimento(lead, resultado.contatos, contatosDasObservacoes(lead.observacoes));
    const atualizado = { ...lead, ...plano.campos };
    const produtos = sugerirProdutos(resultado, atualizado);
    if (!lead.cnpj && resultado.contatos && resultado.contatos.cnpj) { plano.campos.cnpj = resultado.contatos.cnpj; plano.preenchidos.push('CNPJ'); }
    const campos = Object.keys(plano.campos);
    const observacoes = plano.observacoesExtras.length
      ? [lead.observacoes, ...plano.observacoesExtras].filter(Boolean).join('\n') : lead.observacoes;
    db.prepare(`
      UPDATE leads SET validacao = ?, validado_em = datetime('now','localtime'), produtos_sugeridos = ?,
        ${campos.map((c) => `${c} = ?, `).join('')}observacoes = ?,
        status = CASE WHEN status = 'novo' THEN 'validado' ELSE status END,
        atualizado_em = datetime('now','localtime')
      WHERE id = ?
    `).run(JSON.stringify(resultado), JSON.stringify(produtos), ...campos.map((c) => plano.campos[c]), observacoes, lead.id);
    const completou = plano.preenchidos.length ? ` Preenchido: ${plano.preenchidos.join(', ')}.` : ' Nenhum dado novo para preencher.';
    req.session.flash = resultado.erro
      ? 'Validação concluída: ' + resultado.erro + completou
      : 'Validação concluída.' + completou + ' Veja as checagens e os produtos sugeridos.';
  } catch (e) {
    req.session.flash = 'A validação falhou: ' + String(e.message || e).slice(0, 150);
  }
  res.redirect(`/comercial/${req.params.id}#validacao`);
});

// Conversão em cliente
rotas.post('/comercial/:id(\\d+)/converter', requireNivel('equipe'), (req, res, next) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
  if (!lead) return next();
  if (lead.cliente_id) {
    req.session.flash = 'Este lead já foi convertido em cliente.';
    return res.redirect(`/comercial/${lead.id}`);
  }
  if (!podeFechar(req.session.usuario)) {
    req.session.flash = 'Só o vendedor fecha a venda e cadastra o cliente (o SDR agenda a reunião).';
    return res.redirect(`/comercial/${lead.id}`);
  }
  // Os dados do lead e o dossiê de venda passam para a ficha do cliente (RN-26, RN-27)
  const { clienteId } = fila.converterEmCliente(lead, req.session.usuario.id, { promessas: req.body.promessas });
  req.session.flash = 'Lead convertido em cliente, com o dossiê de venda nas observações. Complete o cadastro (contrato assinado, vencimento).';
  res.redirect(`/clientes/${clienteId}/editar`);
});

// ---- Apresentação (PDF Builder) do lead ----
function leadComValidacao(id) {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!lead) return {};
  let validacao = null;
  try { validacao = lead.validacao ? JSON.parse(lead.validacao) : null; } catch {}
  return { lead, validacao };
}

// Cria uma vez; depois devolve sempre a mesma (se ela foi arquivada, cria outra)
function apresentacaoDoLead(req, lead, validacao) {
  const atual = pdfBuilder.situacaoApresentacao(lead.apresentacao_id);
  if (atual) return { id: atual.id, nova: false };
  const { id, problemas } = pdfBuilder.criarApresentacaoDoLead(req, lead, validacao);
  db.prepare("UPDATE leads SET apresentacao_id = ?, atualizado_em = datetime('now','localtime') WHERE id = ?").run(id, lead.id);
  return { id, nova: true, problemas };
}

rotas.post('/comercial/:id(\\d+)/apresentacao', requireNivel('equipe'), (req, res, next) => {
  const { lead, validacao } = leadComValidacao(req.params.id);
  if (!lead) return next();
  if (!pdfBuilder.bibliotecaPronta()) {
    req.session.flash = 'O PDF Builder ainda não tem a biblioteca da OWLIN. Um administrador precisa importá-la (PDF Builder → Biblioteca).';
    return res.redirect(`/comercial/${lead.id}#apresentacao`);
  }
  const r = apresentacaoDoLead(req, lead, validacao);
  res.redirect(`/pdf-builder#editor/${r.id}`);
});

rotas.post('/comercial/:id(\\d+)/apresentacao/gerar', requireNivel('equipe'), async (req, res, next) => {
  try {
    const { lead, validacao } = leadComValidacao(req.params.id);
    if (!lead) return next();
    if (!pdfBuilder.bibliotecaPronta()) {
      req.session.flash = 'O PDF Builder ainda não tem a biblioteca da OWLIN. Um administrador precisa importá-la (PDF Builder → Biblioteca).';
      return res.redirect(`/comercial/${lead.id}#apresentacao`);
    }
    const final = req.body.final === '1';
    const { id } = apresentacaoDoLead(req, lead, validacao);
    const r = await pdfBuilder.gerarPdfDaApresentacao(req, id, final);
    if (!r.ok) {
      const n = r.problemas.length;
      req.session.flash = `O PDF final ainda não pode sair: falta${n > 1 ? 'm' : ''} ${n} ite${n > 1 ? 'ns' : 'm'} (ex.: ${r.problemas[0]}). Complete no PDF Builder.`;
    } else {
      req.session.flash = (final ? 'PDF final pronto.' : 'Rascunho pronto.') + (r.avisos.length ? ' ' + r.avisos.join(' ') : '')
        + (final && ['novo', 'validado', 'em_contato'].includes(lead.status) ? ' Quando mandar ao cliente, clique em "Enviei a proposta".' : '');
    }
    res.redirect(`/comercial/${lead.id}#apresentacao`);
  } catch (e) { next(e); }
});

// Alerta da reimportação revisado
rotas.post('/comercial/:id(\\d+)/alerta', requireNivel('equipe'), (req, res) => {
  db.prepare('UPDATE leads SET alerta_importacao = NULL WHERE id = ?').run(req.params.id);
  req.session.flash = 'Alerta da reimportação marcado como revisado.';
  res.redirect(`/comercial/${req.params.id}`);
});

// ---- Contato validado pelo WhatsApp ----
const MOTIVO_NUMERO_INEXISTENTE = 'Número inexistente';
// "existe": o número abriu no WhatsApp → fica confirmado e o lead vai para Em contato.
// "nao_existe": o número sai do campo (fica anotado nas observações) e o lead vai para Perdido,
// com o motivo "Número inexistente".
rotas.post('/comercial/:id(\\d+)/contato', requireNivel('equipe'), (req, res, next) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
  if (!lead) return next();
  const numero = lead.whatsapp || (tipoTelefone(lead.telefone) === 'celular' ? lead.telefone : null);
  const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  if (req.body.acao === 'existe') {
    db.prepare(`UPDATE leads SET whatsapp = COALESCE(?, whatsapp), whatsapp_origem = CASE WHEN ? IS NULL THEN whatsapp_origem ELSE ? END,
      status = CASE WHEN status IN ('novo', 'validado') THEN 'em_contato' ELSE status END, motivo_perda = NULL,
      atualizado_em = datetime('now','localtime') WHERE id = ?`)
      .run(numero, numero, ORIGEM_EQUIPE, lead.id);
    fila.anotarTentativa(lead.id, req.session.usuario.id, numero ? 'whatsapp' : 'ligacao', 'contato_realizado', 'Contato validado');
    req.session.flash = numero ? `Contato validado: o WhatsApp ${numero} existe. Lead em "Em contato".` : 'Contato validado. Lead em "Em contato".';
  } else if (req.body.acao === 'nao_existe' && numero) {
    const nota = `WhatsApp que não existe: ${numero} (conferido em ${hoje})`;
    const observacoes = [lead.observacoes, nota].filter(Boolean).join('\n');
    const tirarNumero = lead.whatsapp === numero;
    db.prepare(`UPDATE leads SET observacoes = ?, status = 'perdido', motivo_perda = ?,
      whatsapp = CASE WHEN ? THEN NULL ELSE whatsapp END, whatsapp_origem = CASE WHEN ? THEN NULL ELSE whatsapp_origem END,
      atualizado_em = datetime('now','localtime') WHERE id = ?`).run(observacoes, MOTIVO_NUMERO_INEXISTENTE, tirarNumero ? 1 : 0, tirarNumero ? 1 : 0, lead.id);
    fila.anotarTentativa(lead.id, req.session.usuario.id, 'whatsapp', 'impeditivo', `${MOTIVO_NUMERO_INEXISTENTE}: ${numero}`);
    req.session.flash = `Lead marcado como perdido: ${MOTIVO_NUMERO_INEXISTENTE} (${numero}). Se achar outro contato, reabra o lead.`;
  }
  res.redirect(`/comercial/${lead.id}`);
});

// ---- Exclusão (só administrador) ----
function excluirLeads(req, ids) {
  const nomes = [];
  const buscar = db.prepare('SELECT empresa, nome FROM leads WHERE id = ?');
  const apagar = db.prepare('DELETE FROM leads WHERE id = ?');
  db.exec('BEGIN');
  try {
    for (const id of ids) {
      const l = buscar.get(id);
      if (!l) continue;
      apagar.run(id);
      nomes.push(l.empresa || l.nome || `#${id}`);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (nomes.length) {
    auditar(req, 'excluiu leads', `${nomes.length}: ${nomes.slice(0, 20).join('; ')}${nomes.length > 20 ? '; …' : ''}`.slice(0, 600));
  }
  return nomes.length;
}

rotas.post('/comercial/:id(\\d+)/excluir', requireNivel('admin'), (req, res) => {
  const n = excluirLeads(req, [Number(req.params.id)]);
  req.session.flash = n ? 'Lead excluído.' : 'Lead não encontrado.';
  res.redirect('/comercial');
});

// Vários de uma vez, marcados na Lista
rotas.post('/comercial/excluir', requireNivel('admin'), (req, res) => {
  const ids = [...new Set([].concat(req.body.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000);
  const voltar = String(req.body.voltar || '');
  const destino = voltar.startsWith('/comercial') && !voltar.startsWith('//') ? voltar : '/comercial?ver=lista';
  if (!ids.length) {
    req.session.flash = 'Marque os leads que quer excluir.';
    return res.redirect(destino);
  }
  const n = excluirLeads(req, ids);
  req.session.flash = n === 1 ? '1 lead excluído.' : `${n} leads excluídos.`;
  res.redirect(destino);
});

module.exports = rotas;

