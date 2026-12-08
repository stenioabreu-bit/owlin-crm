// Financeiro: parcelas (boletos), comprovantes, postergação com cálculo
// proporcional, abono mediante senha, adendos contratuais e anexos.
// Regras do negócio no manual de uso (seção Financeiro).
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { db, dirAnexos } = require('../db');
const { requireNivel } = require('../auth');
const { parseMoeda } = require('../util');

const rotas = express.Router();

// ---- Upload de anexos (boletos, comprovantes, contratos, adendos) ----
const EXTENSOES = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.doc', '.docx']);
const armazenamento = multer.diskStorage({
  destination: (req, file, cb) => cb(null, dirAnexos),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const base = path.basename(file.originalname, path.extname(file.originalname))
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 60) || 'arquivo';
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${base}${ext}`);
  }
});
const upload = multer({
  storage: armazenamento,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, EXTENSOES.has(ext));
  }
});

const TIPOS_ANEXO = ['contrato', 'adendo', 'boleto', 'comprovante', 'outro'];

function log(acao, { parcelaId = null, clienteId = null, usuarioId = null, detalhe = null } = {}) {
  db.prepare('INSERT INTO financeiro_log (parcela_id, cliente_id, usuario_id, acao, detalhe) VALUES (?, ?, ?, ?, ?)')
    .run(parcelaId, clienteId, usuarioId, acao, detalhe);
}

function confereSenha(req) {
  const senha = req.body.senha || '';
  if (!senha) return false;
  const u = db.prepare('SELECT senha_hash FROM usuarios WHERE id = ? AND ativo = 1').get(req.session.usuario.id);
  return !!u && bcrypt.compareSync(senha, u.senha_hash);
}

// ---- Anexos ----
rotas.post('/clientes/:id/anexos', requireNivel('equipe'), upload.single('arquivo'), (req, res) => {
  const clienteId = req.params.id;
  const tipo = TIPOS_ANEXO.includes(req.body.tipo) ? req.body.tipo : 'outro';
  const parcelaId = Number(req.body.parcela_id) || null;
  if (!req.file) {
    req.session.flash = 'Selecione um arquivo válido (PDF, imagem ou Word, até 15 MB).';
    return res.redirect(`/clientes/${clienteId}#financeiro`);
  }
  db.prepare(`
    INSERT INTO anexos (cliente_id, parcela_id, tipo, nome_original, arquivo, tamanho, enviado_por)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(clienteId, parcelaId, tipo, req.file.originalname, req.file.filename, req.file.size, req.session.usuario.id);
  req.session.flash = 'Anexo enviado.';
  res.redirect(`/clientes/${clienteId}#financeiro`);
});

rotas.get('/anexos/:id/baixar', (req, res, next) => {
  const a = db.prepare('SELECT * FROM anexos WHERE id = ?').get(req.params.id);
  if (!a) return next();
  const caminho = path.join(dirAnexos, a.arquivo);
  if (!fs.existsSync(caminho)) return next();
  res.download(caminho, a.nome_original);
});

rotas.post('/anexos/:id/excluir', requireNivel('admin'), (req, res) => {
  const a = db.prepare('SELECT * FROM anexos WHERE id = ?').get(req.params.id);
  if (a) {
    db.prepare('DELETE FROM anexos WHERE id = ?').run(a.id);
    const caminho = path.join(dirAnexos, a.arquivo);
    if (fs.existsSync(caminho)) fs.unlinkSync(caminho);
    req.session.flash = 'Anexo excluído.';
  }
  res.redirect(a ? `/clientes/${a.cliente_id}#financeiro` : '/financeiro');
});

// ---- Parcelas ----
// Gera 1..N parcelas mensais a partir do primeiro vencimento.
rotas.post('/clientes/:id/parcelas', requireNivel('equipe'), (req, res) => {
  const clienteId = req.params.id;
  const valor = parseMoeda(req.body.valor);
  const primeiro = (req.body.vencimento || '').trim();
  let quantidade = Number(req.body.quantidade) || 1;
  if (quantidade < 1) quantidade = 1;
  if (quantidade > 36) quantidade = 36;
  const contratoId = Number(req.body.contrato_id) || null;
  if (!valor || !primeiro) {
    req.session.flash = 'Para gerar parcelas, informe o valor e o primeiro vencimento.';
    return res.redirect(`/clientes/${clienteId}#financeiro`);
  }
  const ultimo = db.prepare('SELECT MAX(COALESCE(numero, 0)) AS n FROM parcelas WHERE cliente_id = ?').get(clienteId);
  let numero = (ultimo && ultimo.n) || 0;
  const ins = db.prepare(`
    INSERT INTO parcelas (cliente_id, contrato_id, numero, descricao, valor, vencimento)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const base = new Date(primeiro + 'T12:00:00');
  for (let i = 0; i < quantidade; i++) {
    const d = new Date(base);
    d.setMonth(d.getMonth() + i);
    ins.run(clienteId, contratoId, ++numero, (req.body.descricao || '').trim() || null, valor, d.toISOString().slice(0, 10));
  }
  log('criacao', { clienteId, usuarioId: req.session.usuario.id, detalhe: `${quantidade} parcela(s) de ${valor}` });
  req.session.flash = `${quantidade} parcela(s) gerada(s). Anexe o boleto de cada parcela quando emitir.`;
  res.redirect(`/clientes/${clienteId}#financeiro`);
});

// Pagamento
rotas.post('/parcelas/:id/pagar', requireNivel('equipe'), (req, res, next) => {
  const p = db.prepare('SELECT * FROM parcelas WHERE id = ?').get(req.params.id);
  if (!p) return next();
  const pagoEm = (req.body.pago_em || '').trim() || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const valorPago = parseMoeda(req.body.valor_pago) || (p.valor + p.acrescimo);
  db.prepare("UPDATE parcelas SET status = 'paga', pago_em = ?, valor_pago = ? WHERE id = ?")
    .run(pagoEm, valorPago, p.id);
  log('pagamento', { parcelaId: p.id, clienteId: p.cliente_id, usuarioId: req.session.usuario.id, detalhe: `pago ${valorPago} em ${pagoEm}` });
  const temComprovante = db.prepare("SELECT COUNT(*) AS n FROM anexos WHERE parcela_id = ? AND tipo = 'comprovante'").get(p.id).n;
  req.session.flash = 'Parcela marcada como paga.' + (temComprovante ? '' : ' Anexe o comprovante de pagamento desta parcela.');
  res.redirect(`/clientes/${p.cliente_id}#financeiro`);
});

// Postergação de vencimento com cálculo proporcional:
// acréscimo = (valor da parcela / 30) × dias postergados, somado ao acréscimo já existente.
rotas.post('/parcelas/:id/postergar', requireNivel('equipe'), (req, res, next) => {
  const p = db.prepare('SELECT * FROM parcelas WHERE id = ?').get(req.params.id);
  if (!p) return next();
  const nova = (req.body.novo_vencimento || '').trim();
  if (!nova || p.status !== 'aberta') {
    req.session.flash = 'Informe a nova data; só parcelas em aberto podem ser postergadas.';
    return res.redirect(`/clientes/${p.cliente_id}#financeiro`);
  }
  const dias = Math.round((new Date(nova + 'T12:00:00') - new Date(p.vencimento + 'T12:00:00')) / 86400000);
  if (dias <= 0) {
    req.session.flash = 'A nova data precisa ser depois do vencimento atual.';
    return res.redirect(`/clientes/${p.cliente_id}#financeiro`);
  }
  const acrescimo = Math.round((p.valor / 30) * dias * 100) / 100;
  db.prepare(`
    UPDATE parcelas SET vencimento = ?, vencimento_original = COALESCE(vencimento_original, ?),
      acrescimo = acrescimo + ? WHERE id = ?
  `).run(nova, p.vencimento, acrescimo, p.id);
  log('postergacao', { parcelaId: p.id, clienteId: p.cliente_id, usuarioId: req.session.usuario.id, detalhe: `${p.vencimento} -> ${nova} (${dias} dias, acréscimo ${acrescimo})` });
  req.session.flash = `Vencimento postergado em ${dias} dia(s). Cobrança proporcional de R$ ${acrescimo.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} adicionada (para não cobrar, use o abono do acréscimo).`;
  res.redirect(`/clientes/${p.cliente_id}#financeiro`);
});

// Abono: dispensa a cobrança (da parcela inteira ou só do acréscimo da postergação).
// Exige a senha de quem abona — fica registrado quem, quando e por quê.
rotas.post('/parcelas/:id/abonar', requireNivel('equipe'), (req, res, next) => {
  const p = db.prepare('SELECT * FROM parcelas WHERE id = ?').get(req.params.id);
  if (!p) return next();
  if (!confereSenha(req)) {
    req.session.flash = 'Abono não realizado: senha incorreta. O abono exige a senha de quem o autoriza.';
    return res.redirect(`/clientes/${p.cliente_id}#financeiro`);
  }
  const motivo = (req.body.motivo || '').trim() || null;
  const agora = "datetime('now','localtime')";
  if (req.body.alvo === 'acrescimo') {
    db.prepare(`UPDATE parcelas SET acrescimo = 0, abonado_por = ?, abonado_em = ${agora}, abono_motivo = ? WHERE id = ?`)
      .run(req.session.usuario.id, motivo, p.id);
    log('abono', { parcelaId: p.id, clienteId: p.cliente_id, usuarioId: req.session.usuario.id, detalhe: `acréscimo de ${p.acrescimo} abonado${motivo ? ': ' + motivo : ''}` });
    req.session.flash = 'Acréscimo da postergação abonado (registrado com seu usuário).';
  } else {
    db.prepare(`UPDATE parcelas SET status = 'abonada', abonado_por = ?, abonado_em = ${agora}, abono_motivo = ? WHERE id = ?`)
      .run(req.session.usuario.id, motivo, p.id);
    log('abono', { parcelaId: p.id, clienteId: p.cliente_id, usuarioId: req.session.usuario.id, detalhe: `parcela de ${p.valor} abonada${motivo ? ': ' + motivo : ''}` });
    req.session.flash = 'Parcela abonada (registrado com seu usuário).';
  }
  res.redirect(`/clientes/${p.cliente_id}#financeiro`);
});

// Abono em lote (excepcional): só administrador, também mediante senha.
rotas.post('/parcelas/abonar-lote', requireNivel('admin'), (req, res) => {
  let ids = req.body.parcelas || [];
  if (!Array.isArray(ids)) ids = [ids];
  ids = ids.map(Number).filter(Boolean);
  if (ids.length === 0) {
    req.session.flash = 'Selecione as parcelas a abonar.';
    return res.redirect('/financeiro');
  }
  if (!confereSenha(req)) {
    req.session.flash = 'Abono em lote não realizado: senha incorreta.';
    return res.redirect('/financeiro');
  }
  const motivo = (req.body.motivo || '').trim() || null;
  const upd = db.prepare(`
    UPDATE parcelas SET status = 'abonada', abonado_por = ?, abonado_em = datetime('now','localtime'),
      abono_motivo = ? WHERE id = ? AND status = 'aberta'
  `);
  let n = 0;
  for (const id of ids) { n += upd.run(req.session.usuario.id, motivo, id).changes; }
  log('abono_lote', { usuarioId: req.session.usuario.id, detalhe: `${n} parcela(s) abonada(s)${motivo ? ': ' + motivo : ''}` });
  req.session.flash = `${n} parcela(s) abonada(s) em lote (registrado com seu usuário).`;
  res.redirect('/financeiro');
});

// Renegociação: marca a parcela e, se informados, gera a parcela renegociada.
rotas.post('/parcelas/:id/renegociar', requireNivel('equipe'), (req, res, next) => {
  const p = db.prepare('SELECT * FROM parcelas WHERE id = ?').get(req.params.id);
  if (!p) return next();
  const obs = (req.body.observacoes || '').trim() || null;
  db.prepare("UPDATE parcelas SET status = 'renegociada', observacoes = COALESCE(?, observacoes) WHERE id = ?").run(obs, p.id);
  const novoValor = parseMoeda(req.body.novo_valor);
  const novoVenc = (req.body.novo_vencimento || '').trim();
  if (novoValor && novoVenc) {
    db.prepare(`
      INSERT INTO parcelas (cliente_id, contrato_id, numero, descricao, valor, vencimento, observacoes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(p.cliente_id, p.contrato_id, p.numero, `Renegociação da parcela ${p.numero || p.id}`, novoValor, novoVenc, obs);
  }
  log('renegociacao', { parcelaId: p.id, clienteId: p.cliente_id, usuarioId: req.session.usuario.id, detalhe: obs });
  req.session.flash = 'Parcela renegociada.' + (novoValor && novoVenc ? ' Nova parcela gerada.' : '');
  res.redirect(`/clientes/${p.cliente_id}#financeiro`);
});

rotas.post('/parcelas/:id/excluir', requireNivel('admin'), (req, res) => {
  const p = db.prepare('SELECT cliente_id FROM parcelas WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM parcelas WHERE id = ?').run(req.params.id);
  req.session.flash = 'Parcela excluída.';
  res.redirect(p ? `/clientes/${p.cliente_id}#financeiro` : '/financeiro');
});

// ---- Adendos contratuais (renegociação, cross-sell, upsell) ----
rotas.post('/clientes/:id/adendos', requireNivel('equipe'), (req, res) => {
  const tipo = ['adendo', 'renegociacao', 'cross_sell', 'upsell'].includes(req.body.tipo) ? req.body.tipo : 'adendo';
  const { data, descricao, vendedor, onde_esta } = req.body;
  if (!data || !descricao || !descricao.trim()) {
    req.session.flash = 'Para registrar um adendo, informe a data e a descrição.';
    return res.redirect(`/clientes/${req.params.id}#financeiro`);
  }
  db.prepare(`
    INSERT INTO adendos (cliente_id, usuario_id, tipo, data, descricao, valor, vendedor, onde_esta)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(req.params.id, req.session.usuario.id, tipo, data, descricao.trim(),
    parseMoeda(req.body.valor), (vendedor || '').trim() || null, (onde_esta || '').trim() || null);
  req.session.flash = 'Adendo registrado.';
  res.redirect(`/clientes/${req.params.id}#financeiro`);
});

rotas.post('/clientes/:id/adendos/:aid/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM adendos WHERE id = ? AND cliente_id = ?').run(req.params.aid, req.params.id);
  req.session.flash = 'Adendo excluído.';
  res.redirect(`/clientes/${req.params.id}#financeiro`);
});

// ---- Tela Financeiro (visão geral) ----
rotas.get('/financeiro', (req, res) => {
  const hoje = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const abertas = db.prepare(`
    SELECT p.*, c.nome AS cliente FROM parcelas p JOIN clientes c ON c.id = p.cliente_id
    WHERE p.status = 'aberta' ORDER BY p.vencimento LIMIT 200
  `).all();
  const atrasadas = abertas.filter((p) => p.vencimento < hoje);
  const totais = {
    aberto: abertas.reduce((s, p) => s + p.valor + p.acrescimo, 0),
    atrasado: atrasadas.reduce((s, p) => s + p.valor + p.acrescimo, 0),
    recebidoMes: db.prepare(`
      SELECT COALESCE(SUM(valor_pago), 0) AS t FROM parcelas
      WHERE status = 'paga' AND strftime('%Y-%m', pago_em) = strftime('%Y-%m', 'now', 'localtime')
    `).get().t
  };
  // Contratos manuais sem o documento anexado (solicitado, não impeditivo)
  const contratosPendentes = db.prepare(`
    SELECT c.id, c.nome FROM clientes c
    WHERE c.assinatura_tipo = 'manual' AND c.status != 'encerrado'
      AND NOT EXISTS (SELECT 1 FROM anexos a WHERE a.cliente_id = c.id AND a.tipo = 'contrato')
    ORDER BY c.nome COLLATE NOCASE
  `).all();
  const logs = db.prepare(`
    SELECT l.*, u.nome AS usuario, c.nome AS cliente FROM financeiro_log l
    LEFT JOIN usuarios u ON u.id = l.usuario_id LEFT JOIN clientes c ON c.id = l.cliente_id
    ORDER BY l.id DESC LIMIT 30
  `).all();
  res.render('financeiro', {
    titulo: 'Financeiro', ativo: 'financeiro',
    hoje, abertas, atrasadas, totais, contratosPendentes, logs
  });
});

module.exports = rotas;
