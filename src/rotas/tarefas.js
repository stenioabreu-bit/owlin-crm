// Tarefas em kanban (Criada / Em andamento / Finalizada).
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');

const rotas = express.Router();

rotas.get('/tarefas', (req, res) => {
  const q = (req.query.q || '').trim();
  let sql = `
    SELECT t.*, cl.nome AS cliente, u.nome AS responsavel
    FROM tarefas t
    LEFT JOIN clientes cl ON cl.id = t.cliente_id
    LEFT JOIN usuarios u ON u.id = t.usuario_id
  `;
  const params = [];
  if (q) { sql += ' WHERE (t.titulo LIKE ? OR cl.nome LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
  sql += ` ORDER BY CASE t.prioridade WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, t.prazo IS NULL, t.prazo`;
  const todas = db.prepare(sql).all(...params);
  const colunas = { criada: [], andamento: [], finalizada: [] };
  for (const t of todas) colunas[t.status].push(t);
  colunas.finalizada = colunas.finalizada.slice(0, 30);
  const clientes = db.prepare("SELECT id, nome FROM clientes WHERE status != 'encerrado' ORDER BY nome COLLATE NOCASE").all();
  const usuarios = db.prepare('SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome COLLATE NOCASE').all();
  res.render('tarefas', { titulo: 'Tarefas', ativo: 'tarefas', colunas, q, clientes, usuarios });
});

rotas.post('/tarefas', requireNivel('equipe'), (req, res) => {
  const { titulo, descricao, cliente_id, usuario_id, prioridade, prazo } = req.body;
  if (!titulo || !titulo.trim()) {
    req.session.flash = 'Informe o título da tarefa.';
    return res.redirect('/tarefas');
  }
  db.prepare(`
    INSERT INTO tarefas (titulo, descricao, cliente_id, usuario_id, prioridade, prazo)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(titulo.trim(), (descricao || '').trim() || null, cliente_id || null,
    usuario_id || req.session.usuario.id,
    ['alta', 'media', 'baixa'].includes(prioridade) ? prioridade : 'media',
    (prazo || '').trim() || null);
  req.session.flash = 'Tarefa criada.';
  res.redirect('/tarefas');
});

rotas.post('/tarefas/:id/status', requireNivel('equipe'), (req, res) => {
  const status = ['criada', 'andamento', 'finalizada'].includes(req.body.status) ? req.body.status : null;
  if (status) {
    db.prepare(`
      UPDATE tarefas SET status = ?,
        finalizada_em = CASE WHEN ? = 'finalizada' THEN datetime('now','localtime') ELSE NULL END
      WHERE id = ?
    `).run(status, status, req.params.id);
  }
  res.redirect(req.body.voltar && req.body.voltar.startsWith('/') ? req.body.voltar : '/tarefas');
});

rotas.post('/tarefas/:id/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM tarefas WHERE id = ?').run(req.params.id);
  req.session.flash = 'Tarefa excluída.';
  res.redirect('/tarefas');
});

module.exports = rotas;
