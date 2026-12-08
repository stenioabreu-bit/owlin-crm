const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');
const { parseMoeda, tentativasSemRetorno, calcularHealthScore } = require('../util');

const rotas = express.Router();

function camposCliente(body) {
  const v = (x) => (body[x] || '').trim() || null;
  return {
    nome: (body.nome || '').trim(),
    razao_social: v('razao_social'),
    cnpj: v('cnpj'),
    site: v('site'),
    contato_nome: v('contato_nome'),
    telefone: v('telefone'),
    email: v('email'),
    segmento: v('segmento'),
    cidade: v('cidade'),
    estado: v('estado'),
    status: ['ativo', 'pausado', 'encerrado'].includes(body.status) ? body.status : 'ativo',
    inicio_contrato: v('inicio_contrato'),
    publicacao_site: v('publicacao_site'),
    proxima_renovacao: v('proxima_renovacao'),
    valor_parcela: parseMoeda(body.valor_parcela),
    vendedor: v('vendedor'),
    assinatura_tipo: ['digital', 'manual'].includes(body.assinatura_tipo) ? body.assinatura_tipo : null,
    assinatura_chave: v('assinatura_chave'),
    contrato_local: v('contrato_local'),
    dia_vencimento: (() => { const d = Number(body.dia_vencimento); return Number.isInteger(d) && d >= 1 && d <= 31 ? d : null; })(),
    observacoes: v('observacoes')
  };
}

// Lista com busca e filtro de status
rotas.get('/clientes', (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim();
  let sql = `
    SELECT cl.*,
      (SELECT COUNT(*) FROM contratos co WHERE co.cliente_id = cl.id AND co.status = 'ativo') AS contratos_ativos
    FROM clientes cl WHERE 1=1`;
  const params = [];
  if (q) {
    sql += ' AND (cl.nome LIKE ? OR cl.razao_social LIKE ? OR cl.site LIKE ? OR cl.contato_nome LIKE ?)';
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (status) { sql += ' AND cl.status = ?'; params.push(status); }
  sql += ' ORDER BY cl.nome COLLATE NOCASE';
  const clientes = db.prepare(sql).all(...params);
  const etiquetasPorCliente = {};
  for (const e of db.prepare(`
    SELECT ce.cliente_id, e.nome, e.cor FROM cliente_etiquetas ce JOIN etiquetas e ON e.id = ce.etiqueta_id
  `).all()) {
    (etiquetasPorCliente[e.cliente_id] = etiquetasPorCliente[e.cliente_id] || []).push(e);
  }
  res.render('clientes', { titulo: 'Clientes', ativo: 'clientes', clientes, q, status, etiquetasPorCliente });
});

rotas.get('/clientes/novo', requireNivel('equipe'), (req, res) => {
  res.render('cliente-form', { titulo: 'Novo cliente', ativo: 'clientes', cliente: null, erro: null });
});

rotas.post('/clientes', requireNivel('equipe'), (req, res) => {
  const c = camposCliente(req.body);
  if (!c.nome) {
    return res.render('cliente-form', { titulo: 'Novo cliente', ativo: 'clientes', cliente: req.body, erro: 'O nome do cliente é obrigatório.' });
  }
  const r = db.prepare(`
    INSERT INTO clientes (nome, razao_social, cnpj, site, contato_nome, telefone, email, segmento, cidade, estado, status, inicio_contrato, publicacao_site, proxima_renovacao, valor_parcela, vendedor, assinatura_tipo, assinatura_chave, contrato_local, dia_vencimento, observacoes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(c.nome, c.razao_social, c.cnpj, c.site, c.contato_nome, c.telefone, c.email, c.segmento, c.cidade, c.estado, c.status, c.inicio_contrato, c.publicacao_site, c.proxima_renovacao, c.valor_parcela, c.vendedor, c.assinatura_tipo, c.assinatura_chave, c.contrato_local, c.dia_vencimento, c.observacoes);
  req.session.flash = 'Cliente cadastrado.' + (c.assinatura_tipo === 'manual'
    ? ' Contrato assinado à mão: anexe o documento digitalizado na seção Financeiro da ficha.' : '');
  res.redirect(`/clientes/${r.lastInsertRowid}`);
});

// Ficha do cliente: dados, etiquetas, contratos, interações e integrações
rotas.get('/clientes/:id', (req, res, next) => {
  const cliente = db.prepare('SELECT * FROM clientes WHERE id = ?').get(req.params.id);
  if (!cliente) return next();
  const contratos = db.prepare(`
    SELECT co.*, s.nome AS servico FROM contratos co JOIN servicos s ON s.id = co.servico_id
    WHERE co.cliente_id = ? ORDER BY co.status = 'ativo' DESC, co.inicio DESC
  `).all(cliente.id);
  const interacoes = db.prepare(`
    SELECT i.*, u.nome AS usuario FROM interacoes i LEFT JOIN usuarios u ON u.id = i.usuario_id
    WHERE i.cliente_id = ? ORDER BY i.data DESC, i.id DESC
  `).all(cliente.id);
  const integracoes = db.prepare('SELECT id, cliente_id, provedor, nome, status, atualizado_em FROM integracoes WHERE cliente_id = ? ORDER BY provedor').all(cliente.id);
  const etiquetas = db.prepare('SELECT * FROM etiquetas ORDER BY nome COLLATE NOCASE').all();
  const marcadas = new Set(
    db.prepare('SELECT etiqueta_id FROM cliente_etiquetas WHERE cliente_id = ?').all(cliente.id).map(r => r.etiqueta_id)
  );
  const servicos = db.prepare('SELECT id, nome, preco_padrao FROM servicos WHERE ativo = 1 ORDER BY nome COLLATE NOCASE').all();
  const briefings = db.prepare('SELECT * FROM briefings WHERE cliente_id = ? ORDER BY id DESC').all(cliente.id);
  const tentativas = tentativasSemRetorno(db, cliente.id);
  const hs = db.prepare('SELECT * FROM health_scores WHERE cliente_id = ?').get(cliente.id) || null;
  const health = { ...calcularHealthScore(hs), dados: hs };
  const pesquisas = db.prepare('SELECT * FROM pesquisas WHERE cliente_id = ? ORDER BY data DESC, id DESC').all(cliente.id);
  const palavras = db.prepare('SELECT p.*, u.nome AS criador FROM palavras_chave p LEFT JOIN usuarios u ON u.id = p.usuario_id WHERE p.cliente_id = ? ORDER BY p.tier IS NULL, p.tier, p.palavra COLLATE NOCASE').all(cliente.id);
  const renovacoes = db.prepare('SELECT * FROM renovacoes WHERE cliente_id = ? ORDER BY data_renovacao DESC').all(cliente.id);
  const parcelas = db.prepare(`
    SELECT p.*, u.nome AS abonador FROM parcelas p LEFT JOIN usuarios u ON u.id = p.abonado_por
    WHERE p.cliente_id = ? ORDER BY p.status = 'aberta' DESC, p.vencimento DESC, p.id DESC
  `).all(cliente.id);
  const anexos = db.prepare(`
    SELECT a.*, u.nome AS enviador FROM anexos a LEFT JOIN usuarios u ON u.id = a.enviado_por
    WHERE a.cliente_id = ? ORDER BY a.id DESC
  `).all(cliente.id);
  const adendos = db.prepare(`
    SELECT a.*, u.nome AS registrador FROM adendos a LEFT JOIN usuarios u ON u.id = a.usuario_id
    WHERE a.cliente_id = ? ORDER BY a.data DESC, a.id DESC
  `).all(cliente.id);
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const reunioes = db.prepare(`
    SELECT r.*, u.nome AS responsavel FROM reunioes r LEFT JOIN usuarios u ON u.id = r.usuario_id
    WHERE r.cliente_id = ? ORDER BY r.status = 'agendado' DESC, r.data DESC LIMIT 15
  `).all(cliente.id);
  res.render('cliente-ficha', {
    titulo: cliente.nome, ativo: 'clientes',
    cliente, contratos, interacoes, integracoes, etiquetas, marcadas, servicos, briefings, tentativas,
    health, pesquisas, palavras, renovacoes, reunioes, parcelas, anexos, adendos, hoje
  });
});

// Health Score do cliente
rotas.post('/clientes/:id/health', requireNivel('equipe'), (req, res) => {
  const valido = (campo, lista) => (lista.includes(req.body[campo]) ? req.body[campo] : null);
  db.prepare(`
    INSERT INTO health_scores (cliente_id, financeiro, ticket, resultado, engajamento, reclamacao, atualizado_em)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now','localtime'))
    ON CONFLICT(cliente_id) DO UPDATE SET financeiro=excluded.financeiro, ticket=excluded.ticket,
      resultado=excluded.resultado, engajamento=excluded.engajamento, reclamacao=excluded.reclamacao,
      atualizado_em=excluded.atualizado_em
  `).run(req.params.id,
    valido('financeiro', ['em_dia', 'inadimplente']),
    valido('ticket', ['alto', 'medio', 'baixo']),
    valido('resultado', ['bom', 'medio', 'ruim']),
    valido('engajamento', ['alto', 'baixo']),
    valido('reclamacao', ['elogio', 'neutro', 'uma_reclamacao', 'duas_ou_mais']));
  req.session.flash = 'Health Score atualizado.';
  res.redirect(`/clientes/${req.params.id}#health`);
});

// Pesquisas de satisfação (NPS + CSAT)
rotas.post('/clientes/:id/pesquisas', requireNivel('equipe'), (req, res) => {
  const { data, nps, csat_produto, csat_implementacao, csat_financeiro, csat_cs, observacoes } = req.body;
  const n = (x, min, max) => { const v = Number(x); return Number.isInteger(v) && v >= min && v <= max ? v : null; };
  if (!data || n(nps, 0, 10) === null) {
    req.session.flash = 'Informe a data e a nota NPS (0 a 10).';
    return res.redirect(`/clientes/${req.params.id}#pesquisas`);
  }
  db.prepare(`
    INSERT INTO pesquisas (cliente_id, usuario_id, data, nps, csat_produto, csat_implementacao, csat_financeiro, csat_cs, observacoes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.params.id, req.session.usuario.id, data, n(nps, 0, 10),
    n(csat_produto, 1, 5), n(csat_implementacao, 1, 5), n(csat_financeiro, 1, 5), n(csat_cs, 1, 5),
    (observacoes || '').trim() || null);
  req.session.flash = 'Pesquisa registrada.';
  res.redirect(`/clientes/${req.params.id}#pesquisas`);
});

// Palavras-chave contratadas (uma por linha, com tier opcional)
rotas.post('/clientes/:id/palavras', requireNivel('equipe'), (req, res) => {
  const linhas = String(req.body.palavras || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const tier = [1, 2, 3, 4].includes(Number(req.body.tier)) ? Number(req.body.tier) : null;
  if (linhas.length === 0) {
    req.session.flash = 'Informe ao menos uma palavra-chave (uma por linha).';
    return res.redirect(`/clientes/${req.params.id}#palavras`);
  }
  const ins = db.prepare('INSERT INTO palavras_chave (cliente_id, usuario_id, palavra, tier) VALUES (?, ?, ?, ?)');
  for (const p of linhas) ins.run(req.params.id, req.session.usuario.id, p, tier);
  req.session.flash = `${linhas.length} palavra(s)-chave adicionada(s) para aprovação.`;
  res.redirect(`/clientes/${req.params.id}#palavras`);
});

rotas.post('/clientes/:id/palavras/:pid', requireNivel('equipe'), (req, res) => {
  if (req.body.acao === 'excluir') {
    db.prepare('DELETE FROM palavras_chave WHERE id = ? AND cliente_id = ?').run(req.params.pid, req.params.id);
  } else if (req.body.acao === 'aprovar') {
    db.prepare("UPDATE palavras_chave SET status = 'aprovada' WHERE id = ? AND cliente_id = ?").run(req.params.pid, req.params.id);
  } else if (req.body.tier !== undefined) {
    const tier = [1, 2, 3, 4].includes(Number(req.body.tier)) ? Number(req.body.tier) : null;
    db.prepare('UPDATE palavras_chave SET tier = ? WHERE id = ? AND cliente_id = ?').run(tier, req.params.pid, req.params.id);
  }
  res.redirect(`/clientes/${req.params.id}#palavras`);
});

// Renovações de contrato
rotas.post('/clientes/:id/renovacoes', requireNivel('equipe'), (req, res) => {
  const { data_renovacao, periodo_meses, valor_novo, observacoes } = req.body;
  if (!data_renovacao) {
    req.session.flash = 'Informe a data da renovação.';
    return res.redirect(`/clientes/${req.params.id}#renovacoes`);
  }
  const meses = Number(periodo_meses) || 12;
  const proxima = new Date(data_renovacao + 'T12:00:00');
  proxima.setMonth(proxima.getMonth() + meses);
  const proximaIso = proxima.toISOString().slice(0, 10);
  const anterior = db.prepare('SELECT valor_parcela FROM clientes WHERE id = ?').get(req.params.id);
  db.prepare(`
    INSERT INTO renovacoes (cliente_id, data_renovacao, periodo_meses, valor_anterior, valor_novo, proxima_renovacao, observacoes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(req.params.id, data_renovacao, meses, anterior ? anterior.valor_parcela : null,
    parseMoeda(valor_novo), proximaIso, (observacoes || '').trim() || null);
  db.prepare('UPDATE clientes SET proxima_renovacao = ?, valor_parcela = COALESCE(?, valor_parcela) WHERE id = ?')
    .run(proximaIso, parseMoeda(valor_novo), req.params.id);
  req.session.flash = `Renovação registrada. Próxima renovação: ${proximaIso.split('-').reverse().join('/')}.`;
  res.redirect(`/clientes/${req.params.id}#renovacoes`);
});

rotas.get('/clientes/:id/editar', requireNivel('equipe'), (req, res, next) => {
  const cliente = db.prepare('SELECT * FROM clientes WHERE id = ?').get(req.params.id);
  if (!cliente) return next();
  res.render('cliente-form', { titulo: `Editar — ${cliente.nome}`, ativo: 'clientes', cliente, erro: null });
});

rotas.post('/clientes/:id', requireNivel('equipe'), (req, res, next) => {
  const existe = db.prepare('SELECT id FROM clientes WHERE id = ?').get(req.params.id);
  if (!existe) return next();
  const c = camposCliente(req.body);
  if (!c.nome) {
    return res.render('cliente-form', { titulo: 'Editar cliente', ativo: 'clientes', cliente: { ...req.body, id: req.params.id }, erro: 'O nome do cliente é obrigatório.' });
  }
  db.prepare(`
    UPDATE clientes SET nome=?, razao_social=?, cnpj=?, site=?, contato_nome=?, telefone=?, email=?,
      segmento=?, cidade=?, estado=?, status=?, inicio_contrato=?, publicacao_site=?,
      proxima_renovacao=?, valor_parcela=?, vendedor=?, assinatura_tipo=?, assinatura_chave=?,
      contrato_local=?, dia_vencimento=?, observacoes=?,
      atualizado_em=datetime('now','localtime')
    WHERE id=?
  `).run(c.nome, c.razao_social, c.cnpj, c.site, c.contato_nome, c.telefone, c.email, c.segmento, c.cidade, c.estado, c.status, c.inicio_contrato, c.publicacao_site, c.proxima_renovacao, c.valor_parcela, c.vendedor, c.assinatura_tipo, c.assinatura_chave, c.contrato_local, c.dia_vencimento, c.observacoes, req.params.id);
  req.session.flash = 'Cliente atualizado.';
  res.redirect(`/clientes/${req.params.id}`);
});

rotas.post('/clientes/:id/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM clientes WHERE id = ?').run(req.params.id);
  req.session.flash = 'Cliente excluído, com seus contratos, interações e integrações.';
  res.redirect('/clientes');
});

// Etiquetas do cliente (caixas de seleção da ficha)
rotas.post('/clientes/:id/etiquetas', requireNivel('equipe'), (req, res) => {
  const id = req.params.id;
  let ids = req.body.etiquetas || [];
  if (!Array.isArray(ids)) ids = [ids];
  db.prepare('DELETE FROM cliente_etiquetas WHERE cliente_id = ?').run(id);
  const ins = db.prepare('INSERT OR IGNORE INTO cliente_etiquetas (cliente_id, etiqueta_id) VALUES (?, ?)');
  for (const e of ids) ins.run(id, e);
  req.session.flash = 'Etiquetas atualizadas.';
  res.redirect(`/clientes/${id}#etiquetas`);
});

// Contratos
rotas.post('/clientes/:id/contratos', requireNivel('equipe'), (req, res) => {
  const { servico_id, inicio, fim, valor_mensal, recorrencia, observacoes } = req.body;
  if (!servico_id || !inicio) {
    req.session.flash = 'Para criar um contrato, informe o serviço e a data de início.';
    return res.redirect(`/clientes/${req.params.id}#contratos`);
  }
  db.prepare(`
    INSERT INTO contratos (cliente_id, servico_id, inicio, fim, valor_mensal, recorrencia, observacoes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(req.params.id, servico_id, inicio, fim || null,
    parseMoeda(valor_mensal),
    ['mensal', 'trimestral', 'semestral', 'anual', 'pontual'].includes(recorrencia) ? recorrencia : 'mensal',
    (observacoes || '').trim() || null);
  req.session.flash = 'Contrato cadastrado.';
  res.redirect(`/clientes/${req.params.id}#contratos`);
});

rotas.post('/clientes/:id/contratos/:cid/status', requireNivel('equipe'), (req, res) => {
  const status = ['ativo', 'suspenso', 'encerrado'].includes(req.body.status) ? req.body.status : null;
  if (status) {
    db.prepare('UPDATE contratos SET status = ? WHERE id = ? AND cliente_id = ?').run(status, req.params.cid, req.params.id);
    req.session.flash = 'Status do contrato atualizado.';
  }
  res.redirect(`/clientes/${req.params.id}#contratos`);
});

rotas.post('/clientes/:id/contratos/:cid/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM contratos WHERE id = ? AND cliente_id = ?').run(req.params.cid, req.params.id);
  req.session.flash = 'Contrato excluído.';
  res.redirect(`/clientes/${req.params.id}#contratos`);
});

// Interações e entrevistas
rotas.post('/clientes/:id/interacoes', requireNivel('equipe'), (req, res) => {
  const { data, tipo, titulo, conteudo, resultado, retorno_em } = req.body;
  if (!data || !tipo || !conteudo || !conteudo.trim()) {
    req.session.flash = 'Para registrar uma interação, informe data, tipo e o conteúdo.';
    return res.redirect(`/clientes/${req.params.id}#interacoes`);
  }
  db.prepare(`
    INSERT INTO interacoes (cliente_id, usuario_id, data, tipo, titulo, conteudo, resultado, retorno_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.params.id, req.session.usuario.id, data, tipo, (titulo || '').trim() || null, conteudo.trim(),
    resultado === 'sem_resposta' ? 'sem_resposta' : 'contato_realizado',
    (retorno_em || '').trim() || null);
  const tentativas = tentativasSemRetorno(db, req.params.id);
  req.session.flash = 'Interação registrada.' + (tentativas >= 5
    ? ` Atenção: ${tentativas}ª tentativa seguida sem resposta deste cliente.` : '');
  res.redirect(`/clientes/${req.params.id}#interacoes`);
});

// Marca um retorno prometido como concluído (da ficha ou da agenda)
rotas.post('/retornos/:iid/concluir', requireNivel('equipe'), (req, res) => {
  db.prepare('UPDATE interacoes SET retorno_concluido = 1 WHERE id = ?').run(req.params.iid);
  req.session.flash = 'Retorno marcado como concluído.';
  const voltar = (req.body.voltar || '').startsWith('/') ? req.body.voltar : '/agenda';
  res.redirect(voltar);
});

// Briefings
rotas.post('/clientes/:id/briefings', requireNivel('equipe'), (req, res) => {
  const tipo = ['seo', 'refatoracao', 'outro'].includes(req.body.tipo) ? req.body.tipo : 'seo';
  db.prepare('INSERT INTO briefings (cliente_id, tipo, observacoes) VALUES (?, ?, ?)')
    .run(req.params.id, tipo, (req.body.observacoes || '').trim() || null);
  req.session.flash = 'Briefing criado com status "Não enviado".';
  res.redirect(`/clientes/${req.params.id}#briefings`);
});

rotas.post('/clientes/:id/briefings/:bid/status', requireNivel('equipe'), (req, res) => {
  const status = ['nao_enviado', 'enviado', 'preenchido', 'validado'].includes(req.body.status) ? req.body.status : null;
  if (status) {
    const marca = { enviado: 'enviado_em', preenchido: 'preenchido_em', validado: 'validado_em' }[status];
    db.prepare(`
      UPDATE briefings SET status = ?, atualizado_em = datetime('now','localtime')
      ${marca ? `, ${marca} = COALESCE(${marca}, datetime('now','localtime'))` : ''}
      WHERE id = ? AND cliente_id = ?
    `).run(status, req.params.bid, req.params.id);
    req.session.flash = 'Status do briefing atualizado.';
  }
  res.redirect(`/clientes/${req.params.id}#briefings`);
});

rotas.post('/clientes/:id/briefings/:bid/conteudo', requireNivel('equipe'), (req, res) => {
  db.prepare(`
    UPDATE briefings SET conteudo = ?, observacoes = ?, atualizado_em = datetime('now','localtime')
    WHERE id = ? AND cliente_id = ?
  `).run((req.body.conteudo || '').trim() || null, (req.body.observacoes || '').trim() || null,
    req.params.bid, req.params.id);
  req.session.flash = 'Briefing atualizado.';
  res.redirect(`/clientes/${req.params.id}#briefings`);
});

rotas.post('/clientes/:id/briefings/:bid/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM briefings WHERE id = ? AND cliente_id = ?').run(req.params.bid, req.params.id);
  req.session.flash = 'Briefing excluído.';
  res.redirect(`/clientes/${req.params.id}#briefings`);
});

rotas.post('/clientes/:id/interacoes/:iid/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM interacoes WHERE id = ? AND cliente_id = ?').run(req.params.iid, req.params.id);
  req.session.flash = 'Interação excluída.';
  res.redirect(`/clientes/${req.params.id}#interacoes`);
});

module.exports = rotas;
