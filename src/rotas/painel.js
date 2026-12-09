const express = require('express');
const { db } = require('../db');
const { ehGestor } = require('../auth');
const fila = require('../fila');

const rotas = express.Router();

rotas.get('/', (req, res) => {
  const n = (sql) => db.prepare(sql).get().n;
  const gestor = ehGestor(req.session.usuario);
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
  // O que pede ação hoje: cada item vira um cartão com o caminho para resolver
  const pendencias = {
    retornos: n(`SELECT COUNT(*) AS n FROM interacoes i JOIN clientes cl ON cl.id = i.cliente_id
      WHERE i.retorno_em IS NOT NULL AND i.retorno_concluido = 0
        AND i.retorno_em <= date('now', 'localtime') AND cl.status != 'encerrado'`)
      // + follow-up dos leads vencendo hoje ou atrasado (o gestor conta os da equipe; os demais, os seus)
      + db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE ${fila.EM_FOLLOW_UP} AND date(proxima_tentativa_em) <= date('now','localtime')
        ${gestor ? '' : 'AND responsavel_id = ?'}`).get(...(gestor ? [] : [req.session.usuario.id])).n,
    tarefas: db.prepare(`SELECT COUNT(*) AS n FROM tarefas WHERE status != 'finalizada' AND usuario_id = ?`)
      .get(req.session.usuario.id).n,
    reunioesHoje: n("SELECT COUNT(*) AS n FROM reunioes WHERE status = 'agendado' AND data = date('now', 'localtime')")
    + n("SELECT COUNT(*) AS n FROM reunioes_lead WHERE status = 'agendada' AND data = date('now', 'localtime')"),
    parcelasAtrasadas: n("SELECT COUNT(*) AS n FROM parcelas WHERE status = 'aberta' AND vencimento < date('now', 'localtime')"),
    leadsNovos: n("SELECT COUNT(*) AS n FROM leads WHERE status = 'novo'"),
    // Administrador: lembrete quando não há backup baixado nos últimos 7 dias
    backup: req.session.usuario.nivel === 'admin'
      && !db.prepare("SELECT 1 FROM auditoria WHERE acao = 'baixou backup' AND criado_em >= datetime('now','localtime','-7 days')").get() ? 1 : 0
  };
  const ola = require('../saudacao').saudacao(String(req.session.usuario.nome || '').split(' ')[0]);
  res.render('painel', { titulo: 'Painel', ativo: 'painel', resumo, vencendo, ultimas, pendencias, ola });
});

module.exports = rotas;
