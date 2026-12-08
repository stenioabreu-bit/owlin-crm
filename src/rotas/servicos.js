const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');
const { parseMoeda } = require('../util');

const rotas = express.Router();

rotas.get('/servicos', (req, res) => {
  const servicos = db.prepare(`
    SELECT s.*,
      (SELECT COUNT(*) FROM contratos co WHERE co.servico_id = s.id AND co.status = 'ativo') AS contratos_ativos
    FROM servicos s ORDER BY s.ativo DESC, s.nome COLLATE NOCASE
  `).all();
  res.render('servicos', { titulo: 'Catálogo de serviços', ativo: 'servicos', servicos });
});

rotas.post('/servicos', requireNivel('equipe'), (req, res) => {
  const nome = (req.body.nome || '').trim();
  if (!nome) { req.session.flash = 'Informe o nome do serviço.'; return res.redirect('/servicos'); }
  try {
    db.prepare('INSERT INTO servicos (nome, descricao, preco_padrao) VALUES (?, ?, ?)')
      .run(nome, (req.body.descricao || '').trim() || null, parseMoeda(req.body.preco_padrao));
    req.session.flash = 'Serviço cadastrado.';
  } catch (e) {
    req.session.flash = 'Já existe um serviço com esse nome.';
  }
  res.redirect('/servicos');
});

rotas.post('/servicos/:id', requireNivel('equipe'), (req, res) => {
  const nome = (req.body.nome || '').trim();
  if (!nome) { req.session.flash = 'O nome do serviço não pode ficar vazio.'; return res.redirect('/servicos'); }
  try {
    db.prepare('UPDATE servicos SET nome = ?, descricao = ?, preco_padrao = ?, ativo = ? WHERE id = ?')
      .run(nome, (req.body.descricao || '').trim() || null, parseMoeda(req.body.preco_padrao),
        req.body.ativo === '1' ? 1 : 0, req.params.id);
    req.session.flash = 'Serviço atualizado.';
  } catch (e) {
    req.session.flash = 'Já existe um serviço com esse nome.';
  }
  res.redirect('/servicos');
});

rotas.post('/servicos/:id/excluir', requireNivel('admin'), (req, res) => {
  const emUso = db.prepare('SELECT COUNT(*) AS n FROM contratos WHERE servico_id = ?').get(req.params.id).n;
  if (emUso > 0) {
    req.session.flash = 'Este serviço tem contratos vinculados e não pode ser excluído. Desative-o em vez disso.';
  } else {
    db.prepare('DELETE FROM servicos WHERE id = ?').run(req.params.id);
    req.session.flash = 'Serviço excluído.';
  }
  res.redirect('/servicos');
});

module.exports = rotas;
