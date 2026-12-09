// Minha fila (vendedor) e visão do gestor: cargas da base, tentativas, desqualificação.
const express = require('express');
const { db } = require('../db');
const { requireNivel, requireGestor, ehGestor, podeFechar } = require('../auth');
const { auditar } = require('../seguranca');
const fila = require('../fila');

const rotas = express.Router();

rotas.get('/comercial/fila', (req, res) => {
  fila.aplicarRegras();
  const uid = req.session.usuario.id;
  const ehAdmin = ehGestor(req.session.usuario);
  const followUp = fila.followUps(uid);
  res.render('fila', {
    titulo: 'Minha fila', ativo: 'fila', aba: req.query.aba === 'follow-up' ? 'follow-up' : 'fila', followUp,
    minha: fila.filaDe(uid),
    ativos: fila.ativosDe(uid),
    ultima: fila.ultimaCarga(uid),
    bloqueio: fila.bloqueioCarga(uid),
    disponiveis: fila.naBase(),
    opcoes: fila.opcoesFiltro(),
    equipe: ehAdmin ? fila.resumoEquipe() : null,
    lotes: ehAdmin ? fila.resumoLotes() : null,
    semDono: ehAdmin ? fila.retornosSemDono() : null,
    pessoas: ehAdmin ? db.prepare("SELECT id, nome FROM usuarios WHERE ativo = 1 AND nivel != 'leitura' ORDER BY nome").all() : null,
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
    canal: req.body.canal, resultado: req.body.resultado, observacao: req.body.observacao, retorno: req.body.retorno, falouCom: req.body.falou_com,
    duracao: require('../vendas').tempoNaFicha(req.session, req.lead.id)
  });
  req.session.flash = r.ok ? r.msg : r.erro;
  // Volta para onde a tentativa foi registrada (fila, aba Follow-up ou funil); com erro, para a ficha
  const voltar = String(req.body.voltar || '');
  const destino = voltar === 'fila' ? '/comercial/fila' : /^\/comercial(\/fila)?(\?[\w=&%.+-]*)?$/.test(voltar) ? voltar : null;
  res.redirect(r.ok && destino ? destino : `/comercial/${req.lead.id}${r.ok ? '' : '?tabular=' + encodeURIComponent(req.body.resultado || '')}#tentativas`);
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
rotas.post('/comercial/:id(\\d+)/devolver', requireGestor, leadOu404, (req, res) => {
  db.prepare(`UPDATE leads SET responsavel_id = NULL, carga_id = NULL, carregado_em = NULL, atualizado_em = datetime('now','localtime') WHERE id = ?`).run(req.lead.id);
  req.session.flash = 'Lead devolvido para a base.';
  res.redirect(`/comercial/${req.lead.id}`);
});

// RN-21: o gestor passa o lead para outra pessoa (ou para a base)
rotas.post('/comercial/:id(\\d+)/redistribuir', requireGestor, leadOu404, (req, res) => {
  const para = Number(req.body.usuario_id) || null;
  const r = fila.redistribuir(req.lead.id, para);
  if (r.ok) auditar(req, 'redistribuiu lead', `${req.lead.empresa || req.lead.nome || '#' + req.lead.id} → ${para ? 'usuário ' + para : 'base'}`);
  req.session.flash = r.ok ? (para ? 'Lead passado para a fila escolhida.' : 'Lead devolvido para a base.') : r.erro;
  res.redirect(req.body.voltar === 'fila' ? '/comercial/fila#sem-dono' : `/comercial/${req.lead.id}`);
});

// RN-06: retrabalhar um lote
rotas.post('/comercial/fila/lotes/:id(\\d+)/retrabalhar', requireGestor, (req, res) => {
  const r = fila.retrabalharLote(Number(req.params.id));
  auditar(req, 'retrabalhou lote', `lote #${req.params.id}: ${r.parados} parados e ${r.perdidos} perdidos de volta à base`);
  req.session.flash = `Lote #${req.params.id}: ${r.parados} lead(s) parados e ${r.perdidos} perdido(s) voltaram para a base.`;
  res.redirect('/comercial/fila#lotes');
});

// Reunião com o lead (RN-22 a RN-25)
rotas.post('/comercial/:id(\\d+)/reuniao',requireNivel('equipe'), leadOu404, (req, res) => {
  const r = fila.agendarReuniao(req.lead, req.session.usuario.id, {
    data: req.body.data, hora: req.body.hora, duracao: req.body.duracao, link: req.body.link, observacao: String(req.body.observacao || '').trim().slice(0, 500)
  });
  req.session.flash = r.ok ? r.msg : r.erro;
  res.redirect(`/comercial/${req.lead.id}#reunioes`);
});

rotas.post('/comercial/:id(\\d+)/reuniao/:rid(\\d+)',requireNivel('equipe'), leadOu404, (req, res, next) => {
  const reuniao = db.prepare('SELECT * FROM reunioes_lead WHERE id = ? AND lead_id = ?').get(req.params.rid, req.lead.id);
  if (!reuniao) return next();
  if (['show', 'no_show'].includes(req.body.acao) && !podeFechar(req.session.usuario)) {
    req.session.flash = 'Quem conduz a reunião e fecha a venda é o vendedor: o SDR agenda, mas não marca show nem no-show.';
    return res.redirect(`/comercial/${req.lead.id}#reunioes`);
  }
  const r = fila.marcarReuniao(reuniao, req.lead, req.session.usuario.id, req.body.acao, { promessas: req.body.promessas });
  if (r.ok && req.body.acao === 'show') auditar(req, 'converteu lead em cliente (show)', req.lead.empresa || req.lead.nome || `#${req.lead.id}`);
  req.session.flash = r.ok ? r.msg : r.erro;
  res.redirect(r.clienteId ? `/clientes/${r.clienteId}/editar` : `/comercial/${req.lead.id}#reunioes`);
});

// RN-14: lista de motivos editável pelo gestor
rotas.post('/comercial/fila/motivos', requireGestor, (req, res) => {
  const nome = String(req.body.nome || '').trim().slice(0, 60);
  if (nome) {
    db.prepare('INSERT INTO motivos_desqualificacao (nome) VALUES (?) ON CONFLICT(nome) DO UPDATE SET ativo = 1').run(nome);
    req.session.flash = `Motivo "${nome}" disponível.`;
  }
  res.redirect('/comercial/fila#motivos');
});

rotas.post('/comercial/fila/motivos/:id(\\d+)', requireGestor, (req, res) => {
  db.prepare('UPDATE motivos_desqualificacao SET ativo = ? WHERE id = ?').run(req.body.ativo === '1' ? 1 : 0, req.params.id);
  res.redirect('/comercial/fila#motivos');
});

module.exports = rotas;
