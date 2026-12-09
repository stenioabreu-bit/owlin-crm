// Minha fila (vendedor) e visão do gestor: cargas da base, tentativas, desqualificação.
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');
const { auditar } = require('../seguranca');
const fila = require('../fila');

const rotas = express.Router();

rotas.get('/comercial/fila', (req, res) => {
  fila.aplicarRegras();
  const uid = req.session.usuario.id;
  const ehAdmin = req.session.usuario.nivel === 'admin';
  res.render('fila', {
    titulo: 'Minha fila', ativo: 'fila',
    minha: fila.filaDe(uid),
    ativos: fila.ativosDe(uid),
    ultima: fila.ultimaCarga(uid),
    bloqueio: fila.bloqueioCarga(uid),
    disponiveis: fila.naBase(),
    opcoes: fila.opcoesFiltro(),
    equipe: ehAdmin ? fila.resumoEquipe() : null,
    lotes: ehAdmin ? fila.resumoLotes() : null,
    motivos: ehAdmin ? db.prepare('SELECT * FROM motivos_desqualificacao ORDER BY ativo DESC, nome').all() : null,
    reciclagem: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status = 'perdido' AND reciclar_em IS NOT NULL").get().n,
    F: fila
  });
});

rotas.post('/comercial/fila/carga', requireNivel('equipe'), (req, res) => {
  const filtro = {};
  for (const k of ['segmento', 'cidade', 'estado']) filtro[k] = String(req.body[k] || '').trim().slice(0, 80) || null;
  const r = fila.pedirCarga(req.session.usuario.id, filtro);
  if (r.ok) auditar(req, 'pediu carga de leads', `${r.quantidade} leads (${r.filtro})`);
  req.session.flash = r.ok ? `Carga recebida: ${r.quantidade} leads (${r.filtro}). Bom trabalho!` : r.erro;
  res.redirect('/comercial/fila');
});

const leadOu404 = (req, res, next) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(req.params.id);
  if (!lead) return next('route');
  req.lead = lead;
  next();
};

rotas.post('/comercial/:id(\\d+)/tentativa', requireNivel('equipe'), leadOu404, (req, res) => {
  const r = fila.registrarTentativa(req.lead, req.session.usuario.id, {
    canal: req.body.canal, resultado: req.body.resultado, observacao: req.body.observacao, retorno: req.body.retorno
  });
  req.session.flash = r.ok ? r.msg : r.erro;
  res.redirect(req.body.voltar === 'fila' && r.ok ? '/comercial/fila' : `/comercial/${req.lead.id}#tentativas`);
});

rotas.post('/comercial/:id(\\d+)/desqualificar', requireNivel('equipe'), leadOu404, (req, res) => {
  const r = fila.desqualificar(req.lead, req.session.usuario.id, {
    motivos: req.body.motivos, outro: req.body.outro, semDinheiro: req.body.sem_dinheiro === '1'
  });
  req.session.flash = r.ok ? r.msg : r.erro;
  res.redirect(`/comercial/${req.lead.id}`);
});

rotas.post('/comercial/:id(\\d+)/pegar', requireNivel('equipe'), leadOu404, (req, res) => {
  const r = fila.pegarLead(req.session.usuario.id, req.lead.id);
  req.session.flash = r.ok ? 'O lead está na sua fila.' : r.erro;
  res.redirect(`/comercial/${req.lead.id}`);
});

// Gestor devolve um lead para a base (ex.: vendedor ausente, RN-21)
rotas.post('/comercial/:id(\\d+)/devolver', requireNivel('admin'), leadOu404, (req, res) => {
  db.prepare(`UPDATE leads SET responsavel_id = NULL, carga_id = NULL, carregado_em = NULL, atualizado_em = datetime('now','localtime') WHERE id = ?`).run(req.lead.id);
  req.session.flash = 'Lead devolvido para a base.';
  res.redirect(`/comercial/${req.lead.id}`);
});

// RN-14: lista de motivos editável pelo gestor
rotas.post('/comercial/fila/motivos', requireNivel('admin'), (req, res) => {
  const nome = String(req.body.nome || '').trim().slice(0, 60);
  if (nome) {
    db.prepare('INSERT INTO motivos_desqualificacao (nome) VALUES (?) ON CONFLICT(nome) DO UPDATE SET ativo = 1').run(nome);
    req.session.flash = `Motivo "${nome}" disponível.`;
  }
  res.redirect('/comercial/fila#motivos');
});

rotas.post('/comercial/fila/motivos/:id(\\d+)', requireNivel('admin'), (req, res) => {
  db.prepare('UPDATE motivos_desqualificacao SET ativo = ? WHERE id = ?').run(req.body.ativo === '1' ? 1 : 0, req.params.id);
  res.redirect('/comercial/fila#motivos');
});

module.exports = rotas;
