// Visão geral do Health Score da carteira.
const express = require('express');
const { db } = require('../db');
const { calcularHealthScore } = require('../util');

const rotas = express.Router();

rotas.get('/health-score', (req, res) => {
  const q = (req.query.q || '').trim();
  let sql = `
    SELECT cl.id, cl.nome, cl.site, hs.financeiro, hs.ticket, hs.resultado, hs.engajamento, hs.reclamacao
    FROM clientes cl LEFT JOIN health_scores hs ON hs.cliente_id = cl.id
    WHERE cl.status != 'encerrado'
  `;
  const params = [];
  if (q) { sql += ' AND cl.nome LIKE ?'; params.push(`%${q}%`); }
  sql += ' ORDER BY cl.nome COLLATE NOCASE';
  const linhas = db.prepare(sql).all(...params).map((c) => ({ ...c, ...calcularHealthScore(c.financeiro ? c : null) }));
  linhas.sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
  const resumo = {
    saudavel: linhas.filter((l) => l.status === 'saudavel').length,
    atencao: linhas.filter((l) => l.status === 'atencao').length,
    risco: linhas.filter((l) => l.status === 'risco').length,
    sem: linhas.filter((l) => l.status === 'sem_avaliacao').length
  };
  const avaliados = linhas.filter((l) => l.score != null);
  resumo.media = avaliados.length
    ? Math.round(avaliados.reduce((s, l) => s + l.score, 0) / avaliados.length)
    : null;
  res.render('health-score', { titulo: 'Health Score', ativo: 'health', linhas, resumo, q });
});

module.exports = rotas;
