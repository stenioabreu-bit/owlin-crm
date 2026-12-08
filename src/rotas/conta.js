// Segurança da própria conta: ativar/desativar a verificação em duas etapas.
const express = require('express');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const { db } = require('../db');
const { gerarSegredoTotp, verificarTotp, urlTotp, auditar } = require('../seguranca');

const rotas = express.Router();

rotas.get('/minha-seguranca', async (req, res) => {
  const u = db.prepare('SELECT id, nome, email, totp_ativo FROM usuarios WHERE id = ?').get(req.session.usuario.id);
  let qr = null, segredo = null;
  if (!u.totp_ativo) {
    // Segredo provisório fica na sessão até o código ser confirmado
    if (!req.session.totpProvisorio) req.session.totpProvisorio = gerarSegredoTotp();
    segredo = req.session.totpProvisorio;
    qr = await QRCode.toDataURL(urlTotp(segredo, u.email), { margin: 1, width: 220 });
  }
  res.render('minha-seguranca', { titulo: 'Segurança da conta', ativo: null, conta: u, qr, segredo });
});

rotas.post('/minha-seguranca/ativar', (req, res) => {
  const segredo = req.session.totpProvisorio;
  if (!segredo) return res.redirect('/minha-seguranca');
  if (!verificarTotp(segredo, req.body.codigo)) {
    req.session.flash = 'Código incorreto. Escaneie o QR code no aplicativo e digite o código atual.';
    return res.redirect('/minha-seguranca');
  }
  db.prepare('UPDATE usuarios SET totp_segredo = ?, totp_ativo = 1 WHERE id = ?')
    .run(segredo, req.session.usuario.id);
  delete req.session.totpProvisorio;
  auditar(req, '2fa ativado');
  req.session.flash = 'Verificação em duas etapas ativada. No próximo login o código será pedido.';
  res.redirect('/minha-seguranca');
});

rotas.post('/minha-seguranca/desativar', (req, res) => {
  const u = db.prepare('SELECT senha_hash FROM usuarios WHERE id = ?').get(req.session.usuario.id);
  if (!bcrypt.compareSync(req.body.senha || '', u.senha_hash)) {
    req.session.flash = 'Senha incorreta — a verificação em duas etapas continua ativa.';
    return res.redirect('/minha-seguranca');
  }
  db.prepare('UPDATE usuarios SET totp_ativo = 0, totp_segredo = NULL WHERE id = ?').run(req.session.usuario.id);
  auditar(req, '2fa desativado');
  req.session.flash = 'Verificação em duas etapas desativada.';
  res.redirect('/minha-seguranca');
});

module.exports = rotas;
