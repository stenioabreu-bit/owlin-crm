// Segurança: verificação em duas etapas (TOTP, RFC 6238 — Google Authenticator
// e similares), limite de tentativas de login, cabeçalhos de segurança e
// trilha de auditoria.
const crypto = require('crypto');
const { db } = require('./db');

// ---- TOTP (códigos de 6 dígitos que trocam a cada 30 s) ----
const ALFABETO32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(s) {
  s = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, valor = 0;
  const bytes = [];
  for (const ch of s) {
    valor = (valor << 5) | ALFABETO32.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bytes.push((valor >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(bytes);
}

function gerarSegredoTotp() {
  return Array.from(crypto.randomBytes(20)).map((b) => ALFABETO32[b % 32]).join('');
}

function codigoTotp(segredo, quando = Date.now()) {
  const contador = Math.floor(quando / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const h = crypto.createHmac('sha1', base32Decode(segredo)).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const codigo = (h.readUInt32BE(off) & 0x7fffffff) % 1000000;
  return String(codigo).padStart(6, '0');
}

// Aceita o código atual e os vizinhos (relógio do celular até 30 s fora)
function verificarTotp(segredo, codigo) {
  const c = String(codigo || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  for (const delta of [-1, 0, 1]) {
    const esperado = codigoTotp(segredo, Date.now() + delta * 30000);
    if (crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(c))) return true;
  }
  return false;
}

function urlTotp(segredo, email) {
  return `otpauth://totp/${encodeURIComponent('CRM Owlin Digital')}:${encodeURIComponent(email)}?secret=${segredo}&issuer=${encodeURIComponent('CRM Owlin Digital')}&digits=6&period=30`;
}

// ---- Limite de tentativas ----
// 5 falhas seguidas (por e-mail e por IP, separadamente) bloqueiam por 15 minutos.
const MAX_FALHAS = 5;
const BLOQUEIO_MS = 15 * 60 * 1000;

function chaves(email, ip) {
  const lista = [];
  if (email) lista.push('email:' + String(email).trim().toLowerCase());
  if (ip) lista.push('ip:' + ip);
  return lista;
}

// Retorna os minutos restantes de bloqueio, ou 0 se liberado.
function bloqueioRestante(email, ip) {
  let maior = 0;
  for (const ch of chaves(email, ip)) {
    const r = db.prepare('SELECT bloqueado_ate FROM tentativas_login WHERE chave = ?').get(ch);
    if (r && r.bloqueado_ate > Date.now()) maior = Math.max(maior, r.bloqueado_ate - Date.now());
  }
  return Math.ceil(maior / 60000);
}

function registrarFalha(email, ip) {
  for (const ch of chaves(email, ip)) {
    const r = db.prepare('SELECT falhas FROM tentativas_login WHERE chave = ?').get(ch);
    const falhas = (r ? r.falhas : 0) + 1;
    const bloqueadoAte = falhas >= MAX_FALHAS ? Date.now() + BLOQUEIO_MS : 0;
    db.prepare(`
      INSERT INTO tentativas_login (chave, falhas, bloqueado_ate, atualizado_em) VALUES (?, ?, ?, ?)
      ON CONFLICT(chave) DO UPDATE SET falhas = excluded.falhas, bloqueado_ate = excluded.bloqueado_ate,
        atualizado_em = excluded.atualizado_em
    `).run(ch, bloqueadoAte ? 0 : falhas, bloqueadoAte, Date.now());
  }
}

function limparFalhas(email, ip) {
  for (const ch of chaves(email, ip)) db.prepare('DELETE FROM tentativas_login WHERE chave = ?').run(ch);
}

// ---- Cabeçalhos de segurança ----
function cabecalhosSeguranca(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Scripts e estilos são locais; inline é usado nas telas, por isso 'unsafe-inline'.
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  if (req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  }
  next();
}

// ---- Auditoria ----
const CAMPOS_SENSIVEIS = /senha|credencia|token|segredo/i;

function auditar(req, acao, detalhe = null) {
  try {
    db.prepare('INSERT INTO auditoria (usuario_id, acao, detalhe, ip) VALUES (?, ?, ?, ?)').run(
      req.session && req.session.usuario ? req.session.usuario.id : null,
      acao, detalhe, req.ip || null);
  } catch (e) { console.error('auditoria falhou:', e.message); }
}

// Registra toda ação de escrita (POST) feita por usuário logado, sem valores sensíveis.
function auditoriaEscritas(req, res, next) {
  if (req.method === 'POST' && req.session && req.session.usuario) {
    const corpo = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (CAMPOS_SENSIVEIS.test(k)) { corpo[k] = '[oculto]'; continue; }
      const s = String(v);
      corpo[k] = s.length > 80 ? s.slice(0, 80) + '…' : s;
    }
    auditar(req, 'POST ' + req.path, JSON.stringify(corpo).slice(0, 600));
  }
  next();
}

module.exports = {
  gerarSegredoTotp, codigoTotp, verificarTotp, urlTotp,
  bloqueioRestante, registrarFalha, limparFalhas,
  cabecalhosSeguranca, auditar, auditoriaEscritas
};
