// Uso de emergência (ex.: único administrador esqueceu a senha):
//   node redefinir-senha.js email@dominio
// Gera um link de redefinição válido por 1 hora e o imprime no terminal.
// Rodar no próprio computador do servidor, dentro da pasta do sistema.
const crypto = require('crypto');
const { db } = require('./src/db');

const email = (process.argv[2] || '').trim().toLowerCase();
if (!email) {
  console.log('Uso: node redefinir-senha.js email-do-usuario');
  process.exit(1);
}

const u = db.prepare('SELECT id, nome, ativo FROM usuarios WHERE email = ?').get(email);
if (!u) {
  console.log(`Nenhum usuário com o e-mail ${email}.`);
  process.exit(1);
}
if (!u.ativo) {
  console.log(`O usuário ${u.nome} está desativado. Reative-o primeiro na tela Usuários.`);
  process.exit(1);
}

const token = crypto.randomBytes(24).toString('hex');
db.prepare('INSERT INTO redefinicao_senha (token, usuario_id, expira_em) VALUES (?, ?, ?)')
  .run(token, u.id, Date.now() + 3600 * 1000);

const porta = process.env.PORTA || 3000;
console.log(`Link de redefinição para ${u.nome} (válido por 1 hora):`);
console.log(`http://localhost:${porta}/redefinir/${token}`);
