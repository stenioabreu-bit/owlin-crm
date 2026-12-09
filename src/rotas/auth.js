const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { bloqueioRestante, registrarFalha, limparFalhas, verificarTotp, auditar,
  buscarPedidoRedefinicao, aplicarNovaSenha,
  codigoPrimeiroAcesso, conferirCodigoPrimeiroAcesso, encerrarPrimeiroAcesso } = require('../seguranca');
const { iniciarSessao } = require('../auth');

const rotas = express.Router();

// Primeiro uso: cria o primeiro administrador
rotas.get('/setup', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n;
  if (total > 0) return res.redirect('/login');
  codigoPrimeiroAcesso(); // garante que o código esteja na janela/registro do servidor
  res.render('setup', { titulo: 'Primeiro acesso', erro: null, valores: {} });
});

rotas.post('/setup', (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n;
  if (total > 0) return res.redirect('/login');
  const { nome, email, senha, senha2, codigo } = req.body;
  const valores = { nome, email };
  const tela = (status, erro) => res.status(status).render('setup', { titulo: 'Primeiro acesso', erro, valores });
  const minutos = bloqueioRestante(null, req.ip);
  if (minutos > 0) return tela(429, `Muitas tentativas. Aguarde ${minutos} minuto(s) e tente de novo.`);
  if (!conferirCodigoPrimeiroAcesso(codigo)) {
    registrarFalha(null, req.ip);
    auditar(req, 'primeiro acesso: código incorreto');
    return tela(401, 'Código de primeiro acesso incorreto. Ele aparece na janela do CRM ou no registro da hospedagem.');
  }
  if (!nome || !email || !senha) return tela(400, 'Preencha todos os campos.');
  if (senha.length < 8) return tela(400, 'A senha precisa ter pelo menos 8 caracteres.');
  if (senha !== senha2) return tela(400, 'As senhas não conferem.');
  const hash = bcrypt.hashSync(senha, 10);
  db.prepare('INSERT INTO usuarios (nome, email, senha_hash, nivel) VALUES (?, ?, ?, ?)')
    .run(nome.trim(), email.trim().toLowerCase(), hash, 'admin');
  encerrarPrimeiroAcesso();
  limparFalhas(null, req.ip);
  auditar(req, 'administrador inicial criado', email.trim().toLowerCase());
  req.session.flash = 'Administrador criado. Faça login para começar.';
  res.redirect('/login');
});

rotas.get('/login', (req, res) => {
  if (req.session.usuario) return res.redirect('/');
  res.render('login', { titulo: 'Entrar', erro: null });
});

rotas.post('/login', (req, res, next) => {
  const { email, senha } = req.body;
  const minutos = bloqueioRestante(email, req.ip);
  if (minutos > 0) {
    auditar(req, 'login bloqueado', (email || '').trim().toLowerCase());
    return res.status(429).render('login', { titulo: 'Entrar', erro: `Muitas tentativas. Aguarde ${minutos} minuto(s) e tente de novo.` });
  }
  const u = db.prepare('SELECT * FROM usuarios WHERE email = ? AND ativo = 1')
    .get((email || '').trim().toLowerCase());
  if (!u || !bcrypt.compareSync(senha || '', u.senha_hash)) {
    registrarFalha(email, req.ip);
    auditar(req, 'login falhou', (email || '').trim().toLowerCase());
    return res.status(401).render('login', { titulo: 'Entrar', erro: 'E-mail ou senha incorretos.' });
  }
  limparFalhas(email, req.ip);
  if (u.totp_ativo) {
    // Etapa 2: senha certa, falta o código do aplicativo autenticador
    return req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.pendente2fa = u.id;
      res.redirect('/verificar-2fa');
    });
  }
  iniciarSessao(req, u, (err) => {
    if (err) return next(err);
    auditar(req, 'login', u.email);
    res.redirect('/');
  });
});

// Segunda etapa do login (código do aplicativo autenticador)
rotas.get('/verificar-2fa', (req, res) => {
  if (!req.session.pendente2fa) return res.redirect('/login');
  res.render('verificar-2fa', { titulo: 'Verificação em duas etapas', erro: null });
});

rotas.post('/verificar-2fa', (req, res, next) => {
  const id = req.session.pendente2fa;
  if (!id) return res.redirect('/login');
  const u = db.prepare('SELECT * FROM usuarios WHERE id = ? AND ativo = 1').get(id);
  if (!u || !u.totp_ativo) { delete req.session.pendente2fa; return res.redirect('/login'); }
  const minutos = bloqueioRestante(u.email, req.ip);
  if (minutos > 0) {
    delete req.session.pendente2fa;
    auditar(req, '2fa bloqueado', u.email);
    return res.status(429).render('login', { titulo: 'Entrar', erro: `Muitas tentativas. Aguarde ${minutos} minuto(s) e tente de novo.` });
  }
  if (!verificarTotp(u.totp_segredo, req.body.codigo)) {
    registrarFalha(u.email, req.ip);
    auditar(req, '2fa falhou', u.email);
    return res.status(401).render('verificar-2fa', { titulo: 'Verificação em duas etapas', erro: 'Código incorreto. Abra o aplicativo autenticador e digite o código atual.' });
  }
  limparFalhas(u.email, req.ip);
  iniciarSessao(req, u, (err) => {
    if (err) return next(err);
    auditar(req, 'login (2 etapas)', u.email);
    res.redirect('/');
  });
});

// Esqueceu a senha: o app não envia e-mail; a redefinição é por link gerado por
// um administrador (tela Usuários) ou pelo script redefinir-senha.js, rodado no
// terminal do servidor (no PC: na pasta do sistema; na Railway: railway ssh).
rotas.get('/esqueci-senha', (req, res) => {
  res.render('esqueci-senha', { titulo: 'Esqueceu sua senha' });
});

rotas.get('/redefinir/:token', (req, res) => {
  const pedido = buscarPedidoValido(req.params.token);
  if (!pedido) {
    return res.status(410).render('esqueci-senha', { titulo: 'Link inválido' });
  }
  res.render('redefinir', { titulo: 'Redefinir senha', token: req.params.token, nome: pedido.nome, erro: null });
});

rotas.post('/redefinir/:token', (req, res) => {
  const pedido = buscarPedidoValido(req.params.token);
  if (!pedido) {
    return res.status(410).render('esqueci-senha', { titulo: 'Link inválido' });
  }
  const { senha, senha2 } = req.body;
  const erro = !senha || senha.length < 8 ? 'A senha precisa ter pelo menos 8 caracteres.'
    : senha !== senha2 ? 'As senhas não conferem.' : null;
  if (erro) {
    return res.render('redefinir', { titulo: 'Redefinir senha', token: req.params.token, nome: pedido.nome, erro });
  }
  aplicarNovaSenha(pedido.usuario_id, bcrypt.hashSync(senha, 10));
  auditar(req, 'senha redefinida por link', 'usuario_id=' + pedido.usuario_id);
  req.session.flash = 'Senha redefinida. Faça login com a nova senha.';
  res.redirect('/login');
});

const buscarPedidoValido = buscarPedidoRedefinicao;

rotas.get('/logout', (req, res) => {
  auditar(req, 'logout');
  req.session.destroy(() => res.redirect('/login'));
});

module.exports = rotas;
