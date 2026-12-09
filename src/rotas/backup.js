// Backup (só administrador): baixa um .zip com o banco, os anexos, as apresentações, as planilhas
// importadas, os logs e a chave das credenciais. É a cópia fora da hospedagem: o plano Hobby da
// Railway não tem backup de volume.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const AdmZip = require('adm-zip');
const { db, dirDados } = require('../db');
const { requireNivel } = require('../auth');
const { auditar } = require('../seguranca');

const rotas = express.Router();

// Fora do .zip: o banco vivo (vai uma cópia consistente no lugar) e o segredo da sessão
// (sem ele, a restauração só pede login de novo).
const FORA = /^(owlin\.db(-wal|-shm|-journal)?|segredo-sessao\.txt)$/;

function tamanho(p) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((s, n) => s + tamanho(path.join(p, n)), 0);
}
const itensDoBackup = () => fs.readdirSync(dirDados).filter((n) => !FORA.test(n));
const mb = (b) => (b / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';

const LEIA_ME = `Backup do CRM Owlin Digital

Conteúdo: owlin.db (banco, cópia consistente), anexos/, apresentações, planilhas importadas,
logs/ e chave-credenciais.txt (abre as credenciais das integrações).

ARQUIVO CONFIDENCIAL: tem dados de clientes e leads e a chave das credenciais.
Guarde num lugar seguro (ex.: drive da empresa com acesso restrito) e apague cópias antigas.

Restaurar: com o CRM parado, ponha estes arquivos na pasta de dados (data/ no computador ou o
volume /data na Railway) e inicie o CRM. Todos precisarão entrar de novo.
`;

rotas.get('/backup', requireNivel('admin'), (req, res) => {
  const ultimos = db.prepare(`SELECT a.criado_em, a.detalhe, u.nome FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id
    WHERE a.acao = 'baixou backup' ORDER BY a.id DESC LIMIT 10`).all();
  const banco = tamanho(path.join(dirDados, 'owlin.db'));
  const resto = itensDoBackup().reduce((s, n) => s + tamanho(path.join(dirDados, n)), 0);
  res.render('backup', { titulo: 'Backup', ativo: 'backup', ultimos, estimativa: mb(banco + resto) });
});

rotas.post('/backup', requireNivel('admin'), (req, res, next) => {
  const tmp = path.join(os.tmpdir(), `owlin-backup-${crypto.randomBytes(6).toString('hex')}.db`);
  try {
    // Cópia consistente do banco mesmo com o CRM em uso (inclui o que está no WAL)
    db.prepare('VACUUM INTO ?').run(tmp);
    const zip = new AdmZip();
    zip.addLocalFile(tmp, '', 'owlin.db');
    for (const nome of itensDoBackup()) {
      const p = path.join(dirDados, nome);
      if (fs.statSync(p).isDirectory()) zip.addLocalFolder(p, nome);
      else zip.addLocalFile(p);
    }
    zip.addFile('LEIA-ME.txt', Buffer.from(LEIA_ME, 'utf8'));
    const buf = zip.toBuffer();
    const quando = db.prepare("SELECT strftime('%Y-%m-%d-%H%M', 'now', 'localtime') AS t").get().t;
    auditar(req, 'baixou backup', mb(buf.length));
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="owlin-crm-backup-${quando}.zip"`,
      'Cache-Control': 'no-store'
    });
    res.send(buf);
  } catch (e) {
    next(e);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
});

module.exports = rotas;
