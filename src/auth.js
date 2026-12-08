const session = require('express-session');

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

function requireLogin(req, res, next) {
  if (!req.session || !req.session.usuario) return res.redirect('/login');
  next();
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

module.exports = { SQLiteStore, contexto, requireLogin, requireNivel };
