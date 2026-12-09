// Custos mensais da empresa: só administrador vê e cadastra. Compara com a receita recorrente
// (soma dos contratos ativos) para mostrar o resultado do mês.
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');
const { auditar } = require('../seguranca');
const { parseMoeda } = require('../util');

const rotas = express.Router();
rotas.use('/custos', requireNivel('admin'));

const CATEGORIAS = {
  ferramentas: 'Ferramentas e software', pessoal: 'Pessoal e pró-labore', impostos: 'Impostos e taxas',
  infraestrutura: 'Hospedagem e infraestrutura', marketing: 'Marketing e anúncios', escritorio: 'Escritório e contas',
  servicos: 'Serviços terceirizados', financeiro: 'Bancos e financeiro', outros: 'Outros'
};
const PERIODOS = { mensal: 'Mensal', anual: 'Anual' };
const noMes = (c) => (c.periodicidade === 'anual' ? c.valor / 12 : c.valor);

function campos(body) {
  const dia = Number(body.dia_vencimento);
  return {
    descricao: String(body.descricao || '').trim().slice(0, 120),
    categoria: CATEGORIAS[body.categoria] ? body.categoria : 'outros',
    valor: parseMoeda(body.valor),
    periodicidade: PERIODOS[body.periodicidade] ? body.periodicidade : 'mensal',
    dia: Number.isInteger(dia) && dia >= 1 && dia <= 31 ? dia : null,
    obs: String(body.observacoes || '').trim().slice(0, 500) || null
  };
}
const invalido = (c) => (!c.descricao ? 'Informe a descrição do custo.' : c.valor == null || c.valor < 0 ? 'Informe um valor válido (ex.: 1.500,00).' : null);

rotas.get('/custos', (req, res) => {
  const custos = db.prepare('SELECT * FROM custos ORDER BY ativo DESC, categoria, valor DESC').all().map((c) => ({ ...c, mensal: noMes(c) }));
  const ativos = custos.filter((c) => c.ativo);
  const total = ativos.reduce((s, c) => s + c.mensal, 0);
  const porCategoria = Object.entries(CATEGORIAS)
    .map(([k, nome]) => ({ nome, valor: ativos.filter((c) => c.categoria === k).reduce((s, c) => s + c.mensal, 0) }))
    .filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);
  const receita = db.prepare("SELECT COALESCE(SUM(valor_mensal), 0) AS v FROM contratos WHERE status = 'ativo'").get().v;
  const editar = req.query.editar ? custos.find((c) => c.id === Number(req.query.editar)) || null : null;
  res.render('custos', { titulo: 'Custos mensais', ativo: 'custos', custos, total, porCategoria, receita, editar, CATEGORIAS, PERIODOS });
});

rotas.post('/custos', (req, res) => {
  const c = campos(req.body);
  const erro = invalido(c);
  if (erro) { req.session.flash = erro; return res.redirect('/custos#novo'); }
  db.prepare('INSERT INTO custos (descricao, categoria, valor, periodicidade, dia_vencimento, observacoes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(c.descricao, c.categoria, c.valor, c.periodicidade, c.dia, c.obs);
  auditar(req, 'cadastrou custo', `${c.descricao}: ${c.valor} (${c.periodicidade})`);
  req.session.flash = `Custo "${c.descricao}" cadastrado.`;
  res.redirect('/custos');
});

rotas.post('/custos/:id(\\d+)',(req, res, next) => {
  const atual = db.prepare('SELECT * FROM custos WHERE id = ?').get(req.params.id);
  if (!atual) return next();
  if (req.body.acao === 'excluir') {
    db.prepare('DELETE FROM custos WHERE id = ?').run(atual.id);
    auditar(req, 'excluiu custo', atual.descricao);
    req.session.flash = `Custo "${atual.descricao}" excluído.`;
    return res.redirect('/custos');
  }
  if (req.body.acao === 'ativo') {
    const novo = atual.ativo ? 0 : 1;
    db.prepare("UPDATE custos SET ativo = ?, atualizado_em = datetime('now','localtime') WHERE id = ?").run(novo, atual.id);
    auditar(req, novo ? 'reativou custo' : 'pausou custo', atual.descricao);
    req.session.flash = novo ? `"${atual.descricao}" volta a contar no mês.` : `"${atual.descricao}" pausado: não conta mais no total.`;
    return res.redirect('/custos');
  }
  const c = campos(req.body);
  const erro = invalido(c);
  if (erro) { req.session.flash = erro; return res.redirect(`/custos?editar=${atual.id}#novo`); }
  db.prepare(`UPDATE custos SET descricao = ?, categoria = ?, valor = ?, periodicidade = ?, dia_vencimento = ?, observacoes = ?,
    atualizado_em = datetime('now','localtime') WHERE id = ?`).run(c.descricao, c.categoria, c.valor, c.periodicidade, c.dia, c.obs, atual.id);
  auditar(req, 'alterou custo', `${c.descricao}: ${c.valor} (${c.periodicidade})`);
  req.session.flash = `Custo "${c.descricao}" atualizado.`;
  res.redirect('/custos');
});

module.exports = rotas;
