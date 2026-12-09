const session = require('express-session');
const { db } = require('./db');

// Sessões gravadas no SQLite: o login sobrevive a reinícios do servidor.
class SQLiteStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    const limpar = () => {
      try { this.db.prepare('DELETE FROM sessoes WHERE expira_em < ?').run(Date.now()); } catch (e) { /* ignora */ }
    };
    limpar();
    setInterval(limpar, 15 * 60 * 1000).unref();
  }
  get(sid, cb) {
    try {
      const r = this.db.prepare('SELECT dados, expira_em FROM sessoes WHERE sid = ?').get(sid);
      if (!r || r.expira_em < Date.now()) return cb(null, null);
      cb(null, JSON.parse(r.dados));
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try {
      const exp = sess.cookie && sess.cookie.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + 12 * 3600 * 1000;
      this.db.prepare(`
        INSERT INTO sessoes (sid, dados, expira_em) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET dados = excluded.dados, expira_em = excluded.expira_em
      `).run(sid, JSON.stringify(sess), exp);
      if (cb) cb(null);
    } catch (e) { if (cb) cb(e); }
  }
  destroy(sid, cb) {
    try {
      this.db.prepare('DELETE FROM sessoes WHERE sid = ?').run(sid);
      if (cb) cb(null);
    } catch (e) { if (cb) cb(e); }
  }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}

// Disponibiliza usuário logado e mensagens flash para todas as telas.
function contexto(req, res, next) {
  res.locals.usuario = (req.session && req.session.usuario) || null;
  res.locals.flash = (req.session && req.session.flash) || null;
  if (req.session) delete req.session.flash;
  next();
}

// Exige login e confere o usuário no banco a cada requisição: quem foi
// desativado ou trocou a senha perde a sessão na hora, e mudança de nível
// vale imediatamente (a sessão não é fonte confiável do nível).
function requireLogin(req, res, next) {
  const s = req.session && req.session.usuario;
  if (!s) return res.redirect('/login');
  const u = db.prepare('SELECT id, nome, email, nivel, ativo, sessao_versao, perfil_vendas FROM usuarios WHERE id = ?').get(s.id);
  if (!u || !u.ativo || u.sessao_versao !== (s.versao || 0)) {
    return req.session.regenerate(() => {
      req.session.flash = 'Sua sessão foi encerrada. Entre novamente.';
      res.redirect('/login');
    });
  }
  req.session.usuario = dadosSessao(u);
  res.locals.usuario = req.session.usuario;
  next();
}

function dadosSessao(u) {
  return { id: u.id, nome: u.nome, email: u.email, nivel: u.nivel, perfil: u.perfil_vendas || 'vendedor', versao: u.sessao_versao || 0 };
}

// Inicia a sessão autenticada com um ID novo (evita fixação de sessão).
function iniciarSessao(req, u, cb) {
  req.session.regenerate((err) => {
    if (err) return cb(err);
    req.session.usuario = dadosSessao(u);
    cb(null);
  });
}

// Derruba todas as sessões abertas do usuário.
function encerrarSessoesDe(usuarioId) {
  db.prepare('UPDATE usuarios SET sessao_versao = sessao_versao + 1 WHERE id = ?').run(usuarioId);
}

const ORDEM = { leitura: 1, equipe: 2, admin: 3 };

function requireNivel(nivel) {
  return (req, res, next) => {
    const u = req.session && req.session.usuario;
    if (!u || ORDEM[u.nivel] < ORDEM[nivel]) {
      return res.status(403).render('erro', {
        titulo: 'Sem permissão',
        mensagem: 'Seu nível de acesso não permite esta ação. Fale com um administrador.'
      });
    }
    next();
  };
}

// Time de vendas (RN-32, RN-33): gestor vê todas as filas, lotes e metas; SDR prospecta, qualifica e agenda,
// mas não conduz a reunião nem fecha a venda.
const ehGestor = (u) => !!u && (u.nivel === 'admin' || u.perfil === 'gestor');
const podeFechar = (u) => !!u && u.nivel !== 'leitura' && u.perfil !== 'sdr';

function requireGestor(req, res, next) {
  if (ehGestor(req.session && req.session.usuario)) return next();
  res.status(403).render('erro', { titulo: 'Sem permissão', mensagem: 'Só o gestor do time de vendas (ou um administrador) faz isso.' });
}

// Lead na fila de outra pessoa: só o gestor mexe (RN-32a)
function requireDonoDoLead(req, res, next) {
  if (req.method !== 'POST') return next();
  const u = req.session.usuario;
  const lead = db.prepare('SELECT responsavel_id FROM leads WHERE id = ?').get(req.params.id);
  if (!lead || !lead.responsavel_id || lead.responsavel_id === u.id || ehGestor(u)) return next();
  res.status(403).render('erro', { titulo: 'Lead de outra pessoa', mensagem: 'Este lead está na fila de outra pessoa. Peça ao gestor para redistribuir.' });
}

module.exports = { SQLiteStore, contexto, requireLogin, requireNivel, iniciarSessao, encerrarSessoesDe, ehGestor, podeFechar, requireGestor, requireDonoDoLead };
