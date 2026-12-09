const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { requireNivel, encerrarSessoesDe } = require('../auth');
const { criarPedidoRedefinicao, aplicarNovaSenha } = require('../seguranca');

const rotas = express.Router();
// Perfil no time de vendas (RN-32); inválido vira "vendedor" (o cenário atual, híbrido)
const perfilVendas = (v) => (['sdr', 'vendedor', 'gestor'].includes(v) ? v : 'vendedor');

rotas.use('/usuarios', requireNivel('admin'));

rotas.get('/usuarios', (req, res) => {
  const usuarios = db.prepare('SELECT id, nome, email, nivel, perfil_vendas, ativo, totp_ativo, criado_em FROM usuarios ORDER BY nome COLLATE NOCASE').all();
  const linkRedefinicao = req.session.linkRedefinicao || null;
  delete req.session.linkRedefinicao;
  res.render('usuarios', { titulo: 'Usuários', ativo: 'usuarios', usuarios, linkRedefinicao });
});

rotas.post('/usuarios', (req, res) => {
  const { nome, email, senha, nivel } = req.body;
  if (!nome || !email || !senha || !['admin', 'equipe', 'leitura'].includes(nivel)) {
    req.session.flash = 'Preencha nome, e-mail, senha e nível.';
    return res.redirect('/usuarios');
  }
  if (senha.length < 8) {
    req.session.flash = 'A senha precisa ter pelo menos 8 caracteres.';
    return res.redirect('/usuarios');
  }
  try {
    db.prepare('INSERT INTO usuarios (nome, email, senha_hash, nivel, perfil_vendas) VALUES (?, ?, ?, ?, ?)')
      .run(nome.trim(), email.trim().toLowerCase(), bcrypt.hashSync(senha, 10), nivel, perfilVendas(req.body.perfil_vendas));
    req.session.flash = 'Usuário criado.';
  } catch (e) {
    req.session.flash = 'Já existe um usuário com esse e-mail.';
  }
  res.redirect('/usuarios');
});

// Gera um link de redefinição de senha (válido por 1 hora) para o usuário.
rotas.post('/usuarios/:id/redefinicao', (req, res) => {
  const u = db.prepare('SELECT id, nome, ativo FROM usuarios WHERE id = ?').get(req.params.id);
  if (!u || !u.ativo) {
    req.session.flash = 'Usuário não encontrado ou desativado.';
    return res.redirect('/usuarios');
  }
  const token = criarPedidoRedefinicao(u.id);
  req.session.linkRedefinicao = {
    nome: u.nome,
    url: `${req.protocol}://${req.get('host')}/redefinir/${token}`
  };
  res.redirect('/usuarios');
});

// Redefine o 2FA de quem perdeu o celular: desativa para a pessoa reativar no aparelho novo.
rotas.post('/usuarios/:id/redefinir-2fa', (req, res) => {
  const r = db.prepare('UPDATE usuarios SET totp_ativo = 0, totp_segredo = NULL WHERE id = ?').run(req.params.id);
  if (!r.changes) {
    req.session.flash = 'Usuário não encontrado.';
    return res.redirect('/usuarios');
  }
  // Celular perdido pode estar em outras mãos: encerra as sessões abertas da pessoa
  if (Number(req.params.id) !== req.session.usuario.id) encerrarSessoesDe(req.params.id);
  req.session.flash = 'Verificação em duas etapas desativada para o usuário — ele pode reativar em "Segurança".';
  res.redirect('/usuarios');
});

rotas.post('/usuarios/:id', (req, res) => {
  const id = Number(req.params.id);
  const { nivel, ativo, nova_senha } = req.body;
  if (id === req.session.usuario.id && (ativo !== '1' || nivel !== 'admin')) {
    req.session.flash = 'Você não pode rebaixar nem desativar o seu próprio usuário.';
    return res.redirect('/usuarios');
  }
  if (!['admin', 'equipe', 'leitura'].includes(nivel)) {
    req.session.flash = 'Nível inválido.';
    return res.redirect('/usuarios');
  }
  const antes = db.prepare('SELECT ativo FROM usuarios WHERE id = ?').get(id);
  if (!antes) {
    req.session.flash = 'Usuário não encontrado.';
    return res.redirect('/usuarios');
  }
  const novoAtivo = ativo === '1' ? 1 : 0;
  db.prepare('UPDATE usuarios SET nivel = ?, ativo = ?, perfil_vendas = ? WHERE id = ?').run(nivel, novoAtivo, perfilVendas(req.body.perfil_vendas), id);
  // Desativado: as sessões abertas caem na próxima requisição (a mudança de
  // nível já vale na hora, porque o nível é relido do banco a cada requisição).
  if (antes.ativo && !novoAtivo) encerrarSessoesDe(id);
  if (nova_senha && nova_senha.trim()) {
    if (nova_senha.length < 8) {
      req.session.flash = 'Nível salvo, mas a nova senha foi ignorada: precisa ter pelo menos 8 caracteres.';
      return res.redirect('/usuarios');
    }
    // A troca de senha também encerra as sessões abertas do usuário
    aplicarNovaSenha(id, bcrypt.hashSync(nova_senha, 10));
    if (id === req.session.usuario.id) {
      // Quem trocou a própria senha continua logado nesta sessão; as outras caem
      req.session.usuario.versao = db.prepare('SELECT sessao_versao FROM usuarios WHERE id = ?').get(id).sessao_versao;
    }
  }
  req.session.flash = 'Usuário atualizado.';
  res.redirect('/usuarios');
});

module.exports = rotas;
