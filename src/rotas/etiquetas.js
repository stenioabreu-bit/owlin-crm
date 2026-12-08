const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');

const rotas = express.Router();

rotas.get('/etiquetas', (req, res) => {
  const etiquetas = db.prepare(`
    SELECT e.*, (SELECT COUNT(*) FROM cliente_etiquetas ce WHERE ce.etiqueta_id = e.id) AS clientes
    FROM etiquetas e ORDER BY e.nome COLLATE NOCASE
  `).all();
  res.render('etiquetas', { titulo: 'Etiquetas', ativo: 'etiquetas', etiquetas });
});

rotas.post('/etiquetas', requireNivel('equipe'), (req, res) => {
  const nome = (req.body.nome || '').trim();
  if (!nome) { req.session.flash = 'Informe o nome da etiqueta.'; return res.redirect('/etiquetas'); }
  try {
    db.prepare('INSERT INTO etiquetas (nome, cor) VALUES (?, ?)')
      .run(nome, req.body.cor || '#64748b');
    req.session.flash = 'Etiqueta criada.';
  } catch (e) {
    req.session.flash = 'Já existe uma etiqueta com esse nome.';
  }
  res.redirect('/etiquetas');
});

rotas.post('/etiquetas/:id/excluir', requireNivel('equipe'), (req, res) => {
  db.prepare('DELETE FROM etiquetas WHERE id = ?').run(req.params.id);
  req.session.flash = 'Etiqueta excluída e removida dos clientes que a usavam.';
  res.redirect('/etiquetas');
});

module.exports = rotas;
