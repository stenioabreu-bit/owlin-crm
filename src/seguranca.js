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
  // Scripts e estilos são locais (inline é usado nas telas, por isso 'unsafe-inline');
  // a única origem externa é a fonte Outfit, da identidade visual, servida pelo Google Fonts.
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none'");
  if (req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  }
  next();
}

// ---- Proteção CSRF ----
// Recusa ações de escrita vindas de outro site, usando os cabeçalhos que todo
// navegador atual envia (Sec-Fetch-Site e Origin). Vale para todos os
// formulários, inclusive os de upload, sem precisar de campo oculto.
// Complementa o cookie SameSite=Lax.
const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

function origemConfiavel(req) {
  const site = req.get('sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';
  const origem = req.get('origin');
  if (origem) {
    try { return new URL(origem).host === req.get('host'); } catch { return false; }
  }
  // Sem nenhum dos dois cabeçalhos: não é um navegador atual (ex.: script);
  // a requisição ainda depende do cookie de sessão e das permissões.
  return true;
}

function protecaoCsrf(req, res, next) {
  if (METODOS_SEGUROS.has(req.method) || origemConfiavel(req)) return next();
  auditar(req, 'bloqueado: requisição de outro site', `${req.method} ${req.path}`);
  res.status(403).render('erro', {
    titulo: 'Ação bloqueada',
    mensagem: 'A requisição veio de fora do CRM e foi recusada por segurança. Abra o CRM pelo endereço normal e tente de novo.'
  });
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

// ---- Primeiro acesso ----
// Enquanto não existe nenhum usuário, criar o administrador exige um código que
// só aparece na janela do CRM / no registro da hospedagem. Assim, quem achar o
// endereço do CRM antes da configuração não consegue se tornar administrador.
let codigoSetup = null;

function codigoPrimeiroAcesso() {
  if (!codigoSetup) {
    codigoSetup = Array.from(crypto.randomBytes(12)).map((b) => ALFABETO32[b % 32]).join('');
    const visivel = codigoSetup.match(/.{4}/g).join('-');
    console.log('\n  ================ PRIMEIRO ACESSO ================');
    console.log(`  Código para criar o administrador: ${visivel}`);
    console.log('  (vale até o administrador ser criado ou o CRM reiniciar)');
    console.log('  =================================================\n');
  }
  return codigoSetup;
}

function conferirCodigoPrimeiroAcesso(digitado) {
  const esperado = Buffer.from(codigoPrimeiroAcesso());
  const d = Buffer.from(String(digitado || '').toUpperCase().replace(/[^A-Z2-7]/g, ''));
  return d.length === esperado.length && crypto.timingSafeEqual(d, esperado);
}

function encerrarPrimeiroAcesso() { codigoSetup = null; }

// ---- Redefinição de senha ----
// O link leva um token aleatório; no banco fica só o hash SHA-256 dele, então
// quem lê o banco (ou um backup) não consegue usar links pendentes.
const VALIDADE_REDEFINICAO_MS = 3600 * 1000;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// Cria um pedido novo e invalida os anteriores ainda não usados do mesmo usuário.
function criarPedidoRedefinicao(usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('UPDATE redefinicao_senha SET usado = 1 WHERE usuario_id = ? AND usado = 0').run(usuarioId);
  db.prepare('INSERT INTO redefinicao_senha (token, usuario_id, expira_em) VALUES (?, ?, ?)')
    .run(hashToken(token), usuarioId, Date.now() + VALIDADE_REDEFINICAO_MS);
  return token;
}

function buscarPedidoRedefinicao(token) {
  if (!/^[0-9a-f]{32,128}$/.test(String(token || ''))) return null;
  return db.prepare(`
    SELECT r.usuario_id, u.nome
    FROM redefinicao_senha r JOIN usuarios u ON u.id = r.usuario_id
    WHERE r.token = ? AND r.usado = 0 AND r.expira_em > ? AND u.ativo = 1
  `).get(hashToken(token), Date.now());
}

// Grava a nova senha, consome todos os links pendentes e derruba as sessões
// abertas do usuário, tudo numa transação.
function aplicarNovaSenha(usuarioId, senhaHash) {
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE usuarios SET senha_hash = ?, sessao_versao = sessao_versao + 1 WHERE id = ?')
      .run(senhaHash, usuarioId);
    db.prepare('UPDATE redefinicao_senha SET usado = 1 WHERE usuario_id = ?').run(usuarioId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

module.exports = {
  codigoPrimeiroAcesso, conferirCodigoPrimeiroAcesso, encerrarPrimeiroAcesso,
  criarPedidoRedefinicao, buscarPedidoRedefinicao, aplicarNovaSenha, hashToken,
  gerarSegredoTotp, codigoTotp, verificarTotp, urlTotp,
  bloqueioRestante, registrarFalha, limparFalhas,
  cabecalhosSeguranca, protecaoCsrf, auditar, auditoriaEscritas
};
