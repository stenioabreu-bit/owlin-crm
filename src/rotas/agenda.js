// Agenda do dia: retornos prometidos, tentativas acumuladas sem resposta,
// briefings pendentes e contratos vencendo.
const express = require('express');
const { db } = require('../db');
const { tentativasSemRetorno } = require('../util');
const { ehGestor } = require('../auth');
const fila = require('../fila');

const rotas = express.Router();

rotas.get('/agenda', (req, res) => {
  // Retornos prometidos vencidos ou para hoje, ainda não concluídos
  const retornos = db.prepare(`
    SELECT i.id, i.data, i.tipo, i.titulo, i.retorno_em, cl.id AS cliente_id, cl.nome AS cliente
    FROM interacoes i JOIN clientes cl ON cl.id = i.cliente_id
    WHERE i.retorno_em IS NOT NULL AND i.retorno_concluido = 0
      AND i.retorno_em <= date('now', 'localtime')
      AND cl.status != 'encerrado'
    ORDER BY i.retorno_em ASC
  `).all();

  // Retornos futuros (próximos 7 dias), para visibilidade
  const retornosFuturos = db.prepare(`
    SELECT i.id, i.retorno_em, cl.id AS cliente_id, cl.nome AS cliente
    FROM interacoes i JOIN clientes cl ON cl.id = i.cliente_id
    WHERE i.retorno_em IS NOT NULL AND i.retorno_concluido = 0
      AND i.retorno_em > date('now', 'localtime')
      AND i.retorno_em <= date('now', 'localtime', '+7 days')
      AND cl.status != 'encerrado'
    ORDER BY i.retorno_em ASC
  `).all();

  // Tentativas seguidas sem resposta por cliente ativo (mostra a partir de 3)
  const clientesAtivos = db.prepare("SELECT id, nome FROM clientes WHERE status != 'encerrado' ORDER BY nome COLLATE NOCASE").all();
  const tentativas = [];
  for (const c of clientesAtivos) {
    const n = tentativasSemRetorno(db, c.id);
    if (n >= 3) tentativas.push({ ...c, tentativas: n });
  }
  tentativas.sort((a, b) => b.tentativas - a.tentativas);

  // Briefings pendentes (qualquer status que não seja validado)
  const briefings = db.prepare(`
    SELECT b.id, b.tipo, b.status, b.enviado_em, cl.id AS cliente_id, cl.nome AS cliente
    FROM briefings b JOIN clientes cl ON cl.id = b.cliente_id
    WHERE b.status != 'validado' AND cl.status != 'encerrado'
    ORDER BY b.status, cl.nome COLLATE NOCASE
  `).all();

  // Reuniões agendadas para hoje
  const reunioesHoje = db.prepare(`
    SELECT r.*, cl.nome AS cliente, u.nome AS responsavel
    FROM reunioes r JOIN clientes cl ON cl.id = r.cliente_id
    LEFT JOIN usuarios u ON u.id = r.usuario_id
    WHERE r.status = 'agendado' AND r.data = date('now', 'localtime')
    ORDER BY r.horario
  `).all();
  // Reuniões de venda com leads (show é venda)
  for (const r of db.prepare(`
    SELECT r.*, COALESCE(l.empresa, l.nome) AS cliente, u.nome AS responsavel, l.id AS lead_id
    FROM reunioes_lead r JOIN leads l ON l.id = r.lead_id LEFT JOIN usuarios u ON u.id = r.usuario_id
    WHERE r.status = 'agendada' AND r.data = date('now', 'localtime')
  `).all()) reunioesHoje.push({ ...r, tipo: 'venda', titulo: 'Reunião de venda', href: `/comercial/${r.lead_id}#reunioes` });
  reunioesHoje.sort((a, b) => String(a.horario || '').localeCompare(String(b.horario || '')));

  // Clientes ativos sem contato há 30+ dias (ou sem nenhum contato)
  const semContato = db.prepare(`
    SELECT cl.id, cl.nome, MAX(i.data) AS ultimo_contato
    FROM clientes cl LEFT JOIN interacoes i ON i.cliente_id = cl.id
    WHERE cl.status = 'ativo'
    GROUP BY cl.id
    HAVING ultimo_contato IS NULL OR ultimo_contato <= date('now', 'localtime', '-30 days')
    ORDER BY ultimo_contato IS NOT NULL, ultimo_contato
    LIMIT 30
  `).all();

  // Contratos vencendo em 30 dias
  const vencendo = db.prepare(`
    SELECT co.id, co.fim, cl.id AS cliente_id, cl.nome AS cliente, s.nome AS servico
    FROM contratos co
    JOIN clientes cl ON cl.id = co.cliente_id
    JOIN servicos s ON s.id = co.servico_id
    WHERE co.status = 'ativo' AND co.fim IS NOT NULL AND co.fim != ''
      AND co.fim <= date('now', 'localtime', '+30 days')
    ORDER BY co.fim ASC
  `).all();

  // Follow-up dos leads (retorno combinado ou cadência): o gestor vê os da equipe; os demais, os seus
  const fu = fila.followUps(ehGestor(req.session.usuario) ? null : req.session.usuario.id);
  const em7 = db.prepare("SELECT date('now','localtime','+7 days') AS d").get().d;
  const leadsRetorno = [...fu.grupos.atrasados, ...fu.grupos.hoje];
  const leadsFuturos = fu.grupos.proximos.filter((l) => l.prox.data <= em7);

  res.render('agenda', {
    titulo: 'Agenda do dia', ativo: 'agenda', leadsRetorno, leadsFuturos, gestor: ehGestor(req.session.usuario),
    retornos, retornosFuturos, tentativas, briefings, vencendo, reunioesHoje, semContato
  });
});

module.exports = rotas;
