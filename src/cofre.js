// Cofre: criptografia das credenciais de integração guardadas no banco
// (AES-256-GCM, criptografia nativa do Node).
//
// A chave vem da variável de ambiente CHAVE_CREDENCIAIS (32 bytes em base64)
// ou, se ela não existir, do arquivo data/chave-credenciais.txt, criado no
// primeiro start. Sem a chave, as credenciais salvas não podem ser lidas:
// ela precisa entrar no backup (ou ser guardada à parte, se vier da variável).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PREFIXO = 'enc:v1:';
const CONTEXTO = Buffer.from('owlin:integracoes.credenciais');
let chave = null;
let origemChave = null;

function lerChave(texto, origem) {
  const k = Buffer.from(String(texto).trim(), 'base64');
  if (k.length !== 32) throw new Error(`A chave de credenciais (${origem}) precisa ter 32 bytes em base64.`);
  return k;
}

function iniciarCofre(dirDados) {
  if (process.env.CHAVE_CREDENCIAIS) {
    chave = lerChave(process.env.CHAVE_CREDENCIAIS, 'variável CHAVE_CREDENCIAIS');
    origemChave = 'variável CHAVE_CREDENCIAIS';
    return;
  }
  const arq = path.join(dirDados, 'chave-credenciais.txt');
  if (!fs.existsSync(arq)) {
    fs.writeFileSync(arq, crypto.randomBytes(32).toString('base64'), { flag: 'wx', mode: 0o600 });
  }
  chave = lerChave(fs.readFileSync(arq, 'utf8'), arq);
  origemChave = arq;
}

function estaCifrado(valor) {
  return typeof valor === 'string' && valor.startsWith(PREFIXO);
}

function cifrar(texto) {
  if (texto === null || texto === undefined || texto === '') return null;
  if (!chave) throw new Error('Cofre não iniciado.');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  c.setAAD(CONTEXTO);
  const corpo = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return PREFIXO + Buffer.concat([iv, c.getAuthTag(), corpo]).toString('base64');
}

// Devolve o texto original. Falha (lança erro) se a chave não for a mesma
// usada para cifrar ou se o conteúdo foi adulterado.
function decifrar(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (!estaCifrado(valor)) throw new Error('Credencial não está cifrada.');
  if (!chave) throw new Error('Cofre não iniciado.');
  const bruto = Buffer.from(valor.slice(PREFIXO.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, bruto.subarray(0, 12));
  d.setAAD(CONTEXTO);
  d.setAuthTag(bruto.subarray(12, 28));
  return Buffer.concat([d.update(bruto.subarray(28)), d.final()]).toString('utf8');
}

// Migração: cifra as credenciais antigas (gravadas em texto) numa transação,
// conferindo cada uma antes de gravar. Avisa se as já cifradas não abrem com
// a chave atual (chave trocada ou perdida).
function migrarCredenciais(db) {
  const pendentes = db.prepare(
    "SELECT id, credenciais FROM integracoes WHERE credenciais IS NOT NULL AND credenciais NOT LIKE 'enc:v1:%'"
  ).all();
  if (pendentes.length) {
    db.exec('BEGIN');
    try {
      const upd = db.prepare('UPDATE integracoes SET credenciais = ? WHERE id = ?');
      for (const p of pendentes) {
        const cifrado = cifrar(p.credenciais);
        if (decifrar(cifrado) !== p.credenciais) throw new Error('Conferência da criptografia falhou.');
        upd.run(cifrado, p.id);
      }
      db.exec('COMMIT');
      console.log(`Credenciais de integração cifradas: ${pendentes.length}.`);
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const amostra = db.prepare("SELECT credenciais FROM integracoes WHERE credenciais LIKE 'enc:v1:%' LIMIT 1").get();
  if (amostra) {
    try { decifrar(amostra.credenciais); } catch {
      console.error(`ATENÇÃO: as credenciais de integração salvas não abrem com a chave atual (${origemChave}). ` +
        'Restaure a chave correta do backup ou cadastre as credenciais de novo.');
    }
  }
}

module.exports = { iniciarCofre, cifrar, decifrar, estaCifrado, migrarCredenciais };
