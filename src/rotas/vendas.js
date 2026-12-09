// Painel de vendas (metas e indicadores) e o contador de horas do expediente.
const express = require('express');
const { requireNivel, requireGestor, ehGestor } = require('../auth');
const vendas = require('../vendas');

const rotas = express.Router();

rotas.get('/comercial/painel', (req, res) => {
  const periodo = vendas.PERIODOS[req.query.periodo] ? req.query.periodo : 'semana';
  const u = req.session.usuario;
  const gestor = ehGestor(u);
  // SDR e vendedor veem os próprios números e os agregados da equipe (RN-32a); o gestor vê todos
  const pessoas = vendas.vendedores().filter((p) => gestor || p.id === u.id).map((p) => {
    const meta = vendas.metaDe(p.id);
    return { ...p, ind: vendas.indicadores(p.id, periodo), meta, alvo: vendas.metaPeriodo(meta, periodo) };
  });
  const todos = vendas.vendedores();
  const alvoEquipe = todos.reduce((s, p) => s + vendas.metaPeriodo(vendas.metaDe(p.id), periodo), 0);
  res.render('painel-vendas', {
    titulo: 'Painel de vendas', ativo: 'painel-vendas', periodo, gestor, pessoas,
    equipe: { ind: vendas.indicadores(null, periodo), alvo: alvoEquipe, n: todos.length },
    metaEquipe: vendas.metaDe(0), PERIODOS: vendas.PERIODOS, duracao: vendas.duracao, todos
  });
});

rotas.post('/comercial/painel/metas', requireGestor, (req, res) => {
  const uid = Number(req.body.usuario_id) || 0;
  if (req.body.remover === '1') vendas.tirarMeta(uid);
  else vendas.salvarMeta(uid, req.body.dia, req.body.semana);
  req.session.flash = uid ? (req.body.remover === '1' ? 'A pessoa volta a usar a meta da equipe.' : 'Meta própria salva.') : 'Meta da equipe salva.';
  res.redirect('/comercial/painel#metas');
});

rotas.post('/trabalho', requireNivel('equipe'), (req, res) => {
  const msg = vendas.acaoExpediente(req.session.usuario.id, req.body.acao);
  if (msg) req.session.flash = msg;
  const voltar = String(req.body.voltar || '/');
  res.redirect(voltar.startsWith('/') && !voltar.startsWith('//') ? voltar : '/');
});

module.exports = rotas;
