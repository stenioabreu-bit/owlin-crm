// Área de integrações: estrutura de conexões e credenciais por cliente.
// A v1 guarda e organiza as conexões (GSC, GA4, GTM e outras); a chamada real
// de cada API será implementada depois, em src/integracoes/<provedor>.js.
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');
// Credenciais vão cifradas para o banco; o código das APIs (quando existir)
// lê com decifrar(conexao.credenciais) de src/cofre.js.
const { cifrar } = require('../cofre');

const rotas = express.Router();

// Visão geral: todos os clientes ativos x provedores
rotas.get('/integracoes', (req, res) => {
  const clientes = db.prepare("SELECT id, nome FROM clientes WHERE status != 'encerrado' ORDER BY nome COLLATE NOCASE").all();
  // A lista não carrega as credenciais: só quem edita precisa saber que existem
  const conexoes = db.prepare('SELECT id, cliente_id, provedor, nome, status, atualizado_em FROM integracoes').all();
  const mapa = {}; // mapa[cliente_id][provedor] = conexao
  for (const c of conexoes) {
    (mapa[c.cliente_id] = mapa[c.cliente_id] || {})[c.provedor] = c;
  }
  res.render('integracoes', { titulo: 'Integrações', ativo: 'integracoes', clientes, mapa });
});

rotas.get('/integracoes/nova', requireNivel('admin'), (req, res) => {
  const clientes = db.prepare('SELECT id, nome FROM clientes ORDER BY nome COLLATE NOCASE').all();
  res.render('integracao-form', {
    titulo: 'Nova conexão', ativo: 'integracoes', clientes,
    conexao: { cliente_id: req.query.cliente || '', provedor: req.query.provedor || 'gsc' },
    nova: true, erro: null
  });
});

rotas.post('/integracoes', requireNivel('admin'), (req, res) => {
  const { cliente_id, provedor, nome, status, credenciais, config, observacoes } = req.body;
  const clientes = db.prepare('SELECT id, nome FROM clientes ORDER BY nome COLLATE NOCASE').all();
  const erro = validar(req.body);
  if (!cliente_id || !provedor || erro) {
    return res.render('integracao-form', {
      titulo: 'Nova conexão', ativo: 'integracoes', clientes,
      conexao: req.body, nova: true,
      erro: erro || 'Escolha o cliente e o provedor.'
    });
  }
  db.prepare(`
    INSERT INTO integracoes (cliente_id, provedor, nome, status, credenciais, config, observacoes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(cliente_id, provedor, (nome || '').trim() || null,
    status || 'nao_configurada',
    cifrar((credenciais || '').trim() || null),
    (config || '').trim() || null,
    (observacoes || '').trim() || null);
  req.session.flash = 'Conexão criada.';
  res.redirect('/integracoes');
});

rotas.get('/integracoes/:id/editar', requireNivel('admin'), (req, res, next) => {
  const conexao = db.prepare('SELECT * FROM integracoes WHERE id = ?').get(req.params.id);
  if (!conexao) return next();
  const clientes = db.prepare('SELECT id, nome FROM clientes ORDER BY nome COLLATE NOCASE').all();
  // As credenciais salvas nunca voltam para a tela: só um indicador de presença.
  const temCredenciais = !!conexao.credenciais;
  conexao.credenciais = '';
  res.render('integracao-form', {
    titulo: 'Editar conexão', ativo: 'integracoes', clientes, conexao,
    nova: false, temCredenciais, erro: null
  });
});

rotas.post('/integracoes/:id', requireNivel('admin'), (req, res, next) => {
  const atual = db.prepare('SELECT * FROM integracoes WHERE id = ?').get(req.params.id);
  if (!atual) return next();
  const erro = validar(req.body);
  if (erro) {
    const clientes = db.prepare('SELECT id, nome FROM clientes ORDER BY nome COLLATE NOCASE').all();
    return res.render('integracao-form', {
      titulo: 'Editar conexão', ativo: 'integracoes', clientes,
      conexao: { ...req.body, id: req.params.id, cliente_id: atual.cliente_id, provedor: atual.provedor },
      nova: false, temCredenciais: !!atual.credenciais, erro
    });
  }
  // Credenciais: campo vazio mantém as já salvas; texto novo substitui.
  const novas = (req.body.credenciais || '').trim();
  const credenciais = novas ? cifrar(novas) : atual.credenciais;
  db.prepare(`
    UPDATE integracoes SET nome = ?, status = ?, credenciais = ?, config = ?, observacoes = ?,
      atualizado_em = datetime('now','localtime')
    WHERE id = ?
  `).run((req.body.nome || '').trim() || null,
    req.body.status || atual.status,
    credenciais,
    (req.body.config || '').trim() || null,
    (req.body.observacoes || '').trim() || null,
    req.params.id);
  req.session.flash = 'Conexão atualizada.';
  res.redirect('/integracoes');
});

rotas.post('/integracoes/:id/excluir', requireNivel('admin'), (req, res) => {
  db.prepare('DELETE FROM integracoes WHERE id = ?').run(req.params.id);
  req.session.flash = 'Conexão excluída.';
  res.redirect('/integracoes');
});

// Credenciais e config, quando preenchidas, precisam ser JSON válido.
function validar(body) {
  for (const campo of ['credenciais', 'config']) {
    const valor = (body[campo] || '').trim();
    if (valor) {
      try { JSON.parse(valor); } catch (e) {
        return `O campo ${campo} precisa ser um JSON válido.`;
      }
    }
  }
  return null;
}

module.exports = rotas;
