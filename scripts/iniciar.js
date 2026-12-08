// Liga o CRM no computador do escritório. Chamado pelo atalho "Iniciar CRM.cmd".
// - Se o CRM já estiver ligado, só avisa e abre o navegador.
// - Instala/atualiza as dependências quando o package-lock.json mudou (ex.: depois de um git pull).
// - Mostra os endereços de acesso e se o acesso externo (Cloudflare) está ativo.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const raiz = path.join(__dirname, '..');
const porta = Number(process.env.PORTA) || 3000;
const local = `http://localhost:${porta}`;

function abrirNavegador() {
  // Só quando aberto por duplo clique (janela de verdade), não em testes
  if (process.platform === 'win32' && process.stdout.isTTY) {
    spawn('cmd', ['/c', 'start', '', local], { detached: true, stdio: 'ignore' }).unref();
  }
}

function portaEmUso() {
  return new Promise((ok) => {
    const s = net.connect(porta, '127.0.0.1');
    s.once('connect', () => { s.destroy(); ok(true); });
    s.once('error', () => ok(false));
  });
}

function dependenciasDesatualizadas() {
  const instalado = path.join(raiz, 'node_modules', '.package-lock.json');
  if (!fs.existsSync(instalado)) return true;
  return fs.statSync(path.join(raiz, 'package-lock.json')).mtimeMs > fs.statSync(instalado).mtimeMs;
}

function acessoExterno() {
  if (process.platform !== 'win32') return 'não verificado (fora do Windows)';
  const r = spawnSync('sc', ['query', 'cloudflared'], { encoding: 'utf8' });
  if (r.status !== 0) return 'não configurado — só funciona dentro da rede do escritório (manual, Parte 3)';
  if (/RUNNING/.test(r.stdout)) return 'LIGADO — a equipe acessa pelo link fixo (ex.: https://crm.owlin.com.br)';
  return 'DESLIGADO — reinicie o computador; se continuar, veja o manual, Parte 3';
}

function enderecosRede() {
  const lista = [];
  for (const [nome, ifs] of Object.entries(os.networkInterfaces())) {
    if (/vEthernet|VirtualBox|VMware|WSL/i.test(nome)) continue;
    for (const i of ifs || []) {
      if (i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')) lista.push(`http://${i.address}:${porta}`);
    }
  }
  return lista;
}

async function main() {
  if (await portaEmUso()) {
    console.log(`\n  O CRM já está ligado neste computador (${local}).\n  Esta janela pode ser fechada.\n`);
    abrirNavegador();
    process.exitCode = 3; // o atalho fecha a janela sozinho
    return;
  }

  if (dependenciasDesatualizadas()) {
    console.log('\n  Preparando o sistema (só na primeira vez ou depois de uma atualização)...\n');
    const r = spawnSync('npm ci --no-audit --no-fund', { cwd: raiz, stdio: 'inherit', shell: true });
    if (r.status !== 0) {
      console.error('\n  Não foi possível instalar as dependências. Confira a internet e abra o atalho de novo.');
      process.exitCode = 1;
      return;
    }
  }

  const dirDados = path.resolve(process.env.DADOS_DIR || path.join(raiz, 'data'));
  if (/onedrive|dropbox|google drive/i.test(dirDados)) {
    console.log('\n  ATENÇÃO: a pasta de dados está numa pasta sincronizada com a nuvem:');
    console.log(`  ${dirDados}`);
    console.log('  Isso pode corromper o banco e copia dados de clientes para a nuvem.');
    console.log('  Mova o sistema para fora dessa pasta ou defina DADOS_DIR (manual, "Operação").');
  }

  const app = require('../server');
  const servidor = app.listen(porta, () => {
    const linha = '  ' + '='.repeat(64);
    console.log(`\n${linha}`);
    console.log('   CRM Owlin Digital está LIGADO');
    console.log(`${linha}\n`);
    console.log(`   Neste computador:       ${local}`);
    for (const e of enderecosRede()) console.log(`   Na rede do escritório:  ${e}`);
    console.log(`   Acesso externo:         ${acessoExterno()}`);
    console.log(`   Dados em:               ${dirDados}`);
    console.log('\n   NÃO FECHE esta janela enquanto a equipe estiver usando o CRM.');
    console.log('   Para desligar o CRM, feche esta janela.');
    console.log(`${linha}\n`);
    abrirNavegador();
  });
  servidor.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE'
      ? `\n  A porta ${porta} está ocupada por outro programa. Feche-o ou reinicie o computador.`
      : `\n  Erro ao ligar o CRM: ${e.message}`);
    process.exit(1);
  });
}

main().catch((e) => {
  console.error('\n  Erro ao ligar o CRM:', e.message);
  process.exitCode = 1;
});
