const express = require('express');
const { db } = require('../db');

const rotas = express.Router();

rotas.get('/', (req, res) => {
  const n = (sql) => db.prepare(sql).get().n;
  const resumo = {
    clientesAtivos: n("SELECT COUNT(*) AS n FROM clientes WHERE status = 'ativo'"),
    clientesTotal: n('SELECT COUNT(*) AS n FROM clientes'),
    contratosAtivos: n("SELECT COUNT(*) AS n FROM contratos WHERE status = 'ativo'"),
    interacoes30d: n("SELECT COUNT(*) AS n FROM interacoes WHERE data >= date('now', '-30 days')")
  };
  const vencendo = db.prepare(`
    SELECT co.id, co.fim, cl.id AS cliente_id, cl.nome AS cliente, s.nome AS servico
    FROM contratos co
    JOIN clientes cl ON cl.id = co.cliente_id
    JOIN servicos s ON s.id = co.servico_id
    WHERE co.status = 'ativo' AND co.fim IS NOT NULL AND co.fim != ''
      AND co.fim <= date('now', '+60 days')
    ORDER BY co.fim ASC
    LIMIT 15
  `).all();
  const ultimas = db.prepare(`
    SELECT i.id, i.data, i.tipo, i.titulo, cl.id AS cliente_id, cl.nome AS cliente, u.nome AS usuario
    FROM interacoes i
    JOIN clientes cl ON cl.id = i.cliente_id
    LEFT JOIN usuarios u ON u.id = i.usuario_id
    ORDER BY i.data DESC, i.id DESC
    LIMIT 8
  `).all();
  res.render('painel', { titulo: 'Painel', ativo: 'painel', resumo, vencendo, ultimas });
});

module.exports = rotas;
