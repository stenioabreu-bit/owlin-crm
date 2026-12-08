// Zona de logs (sustentação e rastreabilidade) — só administrador.
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');

const rotas = express.Router();

rotas.get('/logs', requireNivel('admin'), (req, res) => {
  const q = (req.query.q || '').trim();
  const usuarioId = Number(req.query.usuario) || null;
  let sql = `
    SELECT a.*, u.nome AS usuario FROM auditoria a
    LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE 1=1`;
  const params = [];
  if (q) { sql += ' AND (a.acao LIKE ? OR a.detalhe LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
  if (usuarioId) { sql += ' AND a.usuario_id = ?'; params.push(usuarioId); }
  sql += ' ORDER BY a.id DESC LIMIT 300';
  const registros = db.prepare(sql).all(...params);
  const usuarios = db.prepare('SELECT id, nome FROM usuarios ORDER BY nome').all();
  const total = db.prepare('SELECT COUNT(*) AS n FROM auditoria').get().n;
  res.render('logs', { titulo: 'Logs', ativo: 'logs', registros, usuarios, q, usuarioId, total });
});

module.exports = rotas;
