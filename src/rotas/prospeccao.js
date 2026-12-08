// Prospecção: o programa "Pesquisa de Leads" (pesquisa-com-agentes) roda no computador e
// manda os leads direto ao CRM, sem planilha no meio.
//  - api: POST /api/prospeccao/leads, autenticado por uma chave de envio (fora da sessão)
//  - paginas: a tela /prospeccao, onde cada pessoa cria e revoga as suas chaves
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { db } = require('../db');
const { requireNivel } = require('../auth');
const { hashToken, bloqueioRestante, registrarFalha } = require('../seguranca');
const { importarPesquisa } = require('./comercial');

const ORDEM = { leitura: 1, equipe: 2, admin: 3 };

function registrar(usuarioId, acao, detalhe, ip) {
  try {
    db.prepare('INSERT INTO auditoria (usuario_id, acao, detalhe, ip) VALUES (?, ?, ?, ?)').run(usuarioId, acao, detalhe, ip || null);
  } catch (e) { console.error('auditoria falhou:', e.message); }
}

// ---------- API (chamada pelo programa, sem navegador) ----------
const api = express.Router();

api.post('/api/prospeccao/leads', express.json({ limit: '25mb' }), (req, res) => {
  const ip = req.ip;
  const espera = bloqueioRestante(null, ip);
  if (espera > 0) return res.status(429).json({ erro: `Muitas tentativas com chave errada. Tente em ${espera} min.` });

  const chave = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '')?.[1];
  const reg = chave && db.prepare(`
    SELECT c.id, c.usuario_id, u.nivel, u.ativo FROM chaves_api c JOIN usuarios u ON u.id = c.usuario_id
    WHERE c.hash = ? AND c.revogada = 0
  `).get(hashToken(chave));
  if (!reg || !reg.ativo || ORDEM[reg.nivel] < ORDEM.equipe) {
    registrarFalha(null, ip);
    registrar(null, 'bloqueado: chave de envio inválida', null, ip);
    return res.status(401).json({ erro: 'Chave de envio inválida ou revogada. Crie uma nova na tela Prospecção do CRM.' });
  }

  const { arquivo, planilha } = req.body || {};
  const conteudo = typeof planilha === 'string' ? Buffer.from(planilha, 'base64') : null;
  if (!conteudo || conteudo.length < 4 || conteudo.subarray(0, 2).toString() !== 'PK') {
    return res.status(400).json({ erro: 'Envie a planilha .xlsx da pesquisa.' });
  }
  const tmp = path.join(os.tmpdir(), `prospeccao-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.xlsx`);
  try {
    fs.writeFileSync(tmp, conteudo);
    const nome = path.basename(String(arquivo || 'pesquisa.xlsx'));
    const r = importarPesquisa(tmp, { nomeArquivo: nome, usuarioId: reg.usuario_id });
    if (!r) return res.status(400).json({ erro: 'Essa planilha não está no formato da Pesquisa de Leads.' });
    db.prepare("UPDATE chaves_api SET ultimo_uso = datetime('now','localtime') WHERE id = ?").run(reg.id);
    registrar(reg.usuario_id, 'prospecção: recebeu leads', JSON.stringify({ arquivo: nome, ...r }), ip);
    res.json({ ok: true, ...r });
  } catch (e) {
    console.error(e);
    res.status(500).json({ erro: 'Não consegui ler a planilha: ' + String(e.message).slice(0, 150) });
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
});

// ---------- Tela ----------
const paginas = express.Router();

paginas.get('/prospeccao', (req, res) => {
  const u = req.session.usuario;
  const chaves = db.prepare(`
    SELECT c.id, c.nome, c.final, c.criado_em, c.ultimo_uso, u.nome AS dono, c.usuario_id
    FROM chaves_api c JOIN usuarios u ON u.id = c.usuario_id
    WHERE c.revogada = 0 AND (c.usuario_id = ? OR ? = 'admin') ORDER BY c.id DESC
  `).all(u.id, u.nivel);
  const envios = db.prepare(`
    SELECT a.criado_em, a.detalhe, u.nome AS quem FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
    WHERE a.acao = 'prospecção: recebeu leads' ORDER BY a.id DESC LIMIT 15
  `).all().map((e) => { let d = {}; try { d = JSON.parse(e.detalhe); } catch {} return { ...e, ...d }; });
  const funil = {};
  for (const r of db.prepare("SELECT status, COUNT(*) AS n FROM leads WHERE origem = 'Pesquisa de leads' GROUP BY status").all()) funil[r.status] = r.n;
  const novaChave = req.session.novaChave || null;
  delete req.session.novaChave;
  const endereco = `${req.protocol}://${req.get('host')}`;
  res.render('prospeccao', { titulo: 'Prospecção', ativo: 'prospeccao', chaves, envios, funil, novaChave, endereco });
});

paginas.post('/prospeccao/chaves', requireNivel('equipe'), (req, res) => {
  const chave = 'owl_' + crypto.randomBytes(24).toString('base64url');
  const nome = String(req.body.nome || '').trim().slice(0, 60) || 'Computador';
  db.prepare('INSERT INTO chaves_api (usuario_id, nome, hash, final) VALUES (?, ?, ?, ?)')
    .run(req.session.usuario.id, nome, hashToken(chave), chave.slice(-4));
  req.session.novaChave = chave;
  res.redirect('/prospeccao#chave');
});

paginas.post('/prospeccao/chaves/:id(\\d+)/revogar', requireNivel('equipe'), (req, res) => {
  const u = req.session.usuario;
  const r = db.prepare('UPDATE chaves_api SET revogada = 1 WHERE id = ? AND (usuario_id = ? OR ? = \'admin\')').run(req.params.id, u.id, u.nivel);
  req.session.flash = r.changes ? 'Chave revogada: ela não envia mais nada ao CRM.' : 'Chave não encontrada.';
  res.redirect('/prospeccao');
});

module.exports = { api, paginas };
