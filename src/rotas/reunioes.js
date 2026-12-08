// Agendamentos de reuniões (agendadas, realizadas e canceladas).
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');

const rotas = express.Router();

rotas.get('/reunioes', (req, res) => {
  const q = (req.query.q || '').trim();
  const filtro = q ? ' AND (r.titulo LIKE ? OR cl.nome LIKE ?)' : '';
  const params = q ? [`%${q}%`, `%${q}%`] : [];
  const agendadas = db.prepare(`
    SELECT r.*, cl.nome AS cliente, u.nome AS responsavel
    FROM reunioes r JOIN clientes cl ON cl.id = r.cliente_id
    LEFT JOIN usuarios u ON u.id = r.usuario_id
    WHERE r.status = 'agendado'${filtro}
    ORDER BY r.data, r.horario
  `).all(...params);
  const historico = db.prepare(`
    SELECT r.*, cl.nome AS cliente, u.nome AS responsavel
    FROM reunioes r JOIN clientes cl ON cl.id = r.cliente_id
    LEFT JOIN usuarios u ON u.id = r.usuario_id
    WHERE r.status != 'agendado'${filtro}
    ORDER BY r.data DESC, r.horario DESC
    LIMIT 40
  `).all(...params);
  const clientes = db.prepare("SELECT id, nome FROM clientes WHERE status != 'encerrado' ORDER BY nome COLLATE NOCASE").all();
  const usuarios = db.prepare('SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome COLLATE NOCASE').all();
  res.render('reunioes', { titulo: 'Reuniões', ativo: 'reunioes', agendadas, historico, q, clientes, usuarios });
});

rotas.post('/reunioes', requireNivel('equipe'), (req, res) => {
  const { titulo, cliente_id, tipo, data, horario, duracao_min, usuario_id, pauta } = req.body;
  if (!titulo || !titulo.trim() || !cliente_id || !data) {
    req.session.flash = 'Informe título, cliente e data da reunião.';
    return res.redirect('/reunioes');
  }
  db.prepare(`
    INSERT INTO reunioes (titulo, cliente_id, usuario_id, tipo, data, horario, duracao_min, pauta)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(titulo.trim(), cliente_id, usuario_id || req.session.usuario.id,
    ['acompanhamento', 'renovacao', '45_dias', '90_dias', 'visita', 'outro'].includes(tipo) ? tipo : 'acompanhamento',
    data, (horario || '').trim() || null, Number(duracao_min) || 60, (pauta || '').trim() || null);
  req.session.flash = 'Reunião agendada.';
  res.redirect('/reunioes');
});

// Marca realizada (com resumo opcional), cancela ou reagenda
rotas.post('/reunioes/:id/status', requireNivel('equipe'), (req, res) => {
  const status = ['agendado', 'realizado', 'cancelado'].includes(req.body.status) ? req.body.status : null;
  if (status) {
    db.prepare('UPDATE reunioes SET status = ?, resumo = COALESCE(NULLIF(TRIM(?), \'\'), resumo) WHERE id = ?')
      .run(status, req.body.resumo || '', req.params.id);
    req.session.flash = 'Reunião atualizada.';
  }
  res.redirect(req.body.voltar && req.body.voltar.startsWith('/') ? req.body.voltar : '/reunioes');
});

rotas.post('/reunioes/:id/reagendar', requireNivel('equipe'), (req, res) => {
  const { data, horario } = req.body;
  if (data) {
    db.prepare("UPDATE reunioes SET data = ?, horario = ?, status = 'agendado' WHERE id = ?")
      .run(data, (horario || '').trim() || null, req.params.id);
    req.session.flash = 'Reunião reagendada.';
  }
  res.redirect('/reunioes');
});

rotas.post('/reunioes/:id/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM reunioes WHERE id = ?').run(req.params.id);
  req.session.flash = 'Reunião excluída.';
  res.redirect('/reunioes');
});

module.exports = rotas;
