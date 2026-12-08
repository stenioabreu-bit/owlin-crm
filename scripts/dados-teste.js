// Cria a pasta dados-teste/ com uma base 100% fictícia para desenvolver e testar.
//   npm run dados-teste
// Nunca aponte este script para a pasta data/ de produção.
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'dados-teste');
if (fs.existsSync(path.join(dir, 'owlin.db'))) {
  console.log('A pasta dados-teste/ já existe. Para recomeçar do zero, apague-a e rode de novo.');
  process.exit(1);
}
process.env.DADOS_DIR = dir;

const bcrypt = require('bcryptjs');
const { db } = require('../src/db');

const SENHA_TESTE = 'senha-teste-123';
const hoje = new Date();
const dia = (delta) => {
  const d = new Date(hoje);
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
};

db.exec('BEGIN');
try {
  const hash = bcrypt.hashSync(SENHA_TESTE, 10);
  const usuario = db.prepare('INSERT INTO usuarios (nome, email, senha_hash, nivel) VALUES (?, ?, ?, ?)');
  const admin = usuario.run('Admin Teste', 'admin@teste.local', hash, 'admin').lastInsertRowid;
  const equipe = usuario.run('Equipe Teste', 'equipe@teste.local', hash, 'equipe').lastInsertRowid;
  usuario.run('Leitura Teste', 'leitura@teste.local', hash, 'leitura');

  const servico = db.prepare('INSERT INTO servicos (nome, descricao, preco_padrao) VALUES (?, ?, ?)');
  const seo = servico.run('Pacote SEO', 'SEO mensal', 1500).lastInsertRowid;
  const site = servico.run('Criação de site', 'Site institucional', 4000).lastInsertRowid;

  const cliente = db.prepare(`INSERT INTO clientes
    (nome, razao_social, cnpj, site, contato_nome, telefone, email, segmento, cidade, estado, status,
     vendedor, assinatura_tipo, dia_vencimento, inicio_contrato)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const c1 = cliente.run('Padaria Exemplo', 'Padaria Exemplo Ltda', '00.000.000/0001-00', 'https://exemplo.invalid',
    'Ana Fictícia', '(11) 90000-0001', 'ana@exemplo.invalid', 'Alimentação', 'São Paulo', 'SP', 'ativo',
    'Equipe Teste', 'digital', 10, dia(-200)).lastInsertRowid;
  const c2 = cliente.run('Oficina Modelo', 'Oficina Modelo ME', '00.000.000/0002-00', 'https://modelo.invalid',
    'Bruno Fictício', '(11) 90000-0002', 'bruno@modelo.invalid', 'Automotivo', 'Campinas', 'SP', 'ativo',
    'Equipe Teste', 'manual', 15, dia(-90)).lastInsertRowid;
  const c3 = cliente.run('Clínica Demonstração', null, null, null,
    'Carla Fictícia', '(11) 90000-0003', 'carla@demo.invalid', 'Saúde', 'Santos', 'SP', 'pausado',
    null, null, 5, dia(-400)).lastInsertRowid;

  const contrato = db.prepare(`INSERT INTO contratos (cliente_id, servico_id, inicio, fim, valor_mensal, recorrencia, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const k1 = contrato.run(c1, seo, dia(-200), dia(20), 1500, 'mensal', 'ativo').lastInsertRowid;
  contrato.run(c2, site, dia(-90), null, 4000, 'pontual', 'ativo');
  contrato.run(c3, seo, dia(-400), dia(-35), 1200, 'mensal', 'encerrado');

  const interacao = db.prepare(`INSERT INTO interacoes (cliente_id, usuario_id, data, tipo, titulo, conteudo, resultado, retorno_em)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  interacao.run(c1, equipe, dia(-5), 'whatsapp', 'Relatório mensal', 'Enviado o relatório do mês.', 'contato_realizado', dia(0));
  for (const d of [-12, -9, -6]) {
    interacao.run(c2, equipe, dia(d), 'ligacao', 'Tentativa de contato', 'Não atendeu.', 'sem_resposta', null);
  }
  interacao.run(c3, admin, dia(-45), 'email', 'Pausa do contrato', 'Cliente pediu pausa.', 'contato_realizado', null);

  const hs = db.prepare(`INSERT INTO health_scores (cliente_id, financeiro, ticket, resultado, engajamento, reclamacao, atualizado_em)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  hs.run(c1, 'em_dia', 'alto', 'bom', 'alto', 'elogio', dia(0));
  hs.run(c2, 'inadimplente', 'medio', 'medio', 'baixo', 'uma_reclamacao', dia(0));

  const parcela = db.prepare(`INSERT INTO parcelas (cliente_id, contrato_id, numero, descricao, valor, vencimento, status, pago_em, valor_pago)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  parcela.run(c1, k1, 1, 'Mensalidade SEO', 1500, dia(-30), 'paga', dia(-30), 1500);
  parcela.run(c1, k1, 2, 'Mensalidade SEO', 1500, dia(-1), 'aberta', null, null);
  parcela.run(c1, k1, 3, 'Mensalidade SEO', 1500, dia(29), 'aberta', null, null);

  const lead = db.prepare('INSERT INTO leads (nome, empresa, email, site, origem, segmento, status, responsavel_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  lead.run('Diego Fictício', 'Loja Teste', 'diego@loja.invalid', 'https://loja.invalid', 'Indicação', 'Varejo', 'novo', equipe);
  lead.run('Elisa Fictícia', 'Estúdio Teste', 'elisa@estudio.invalid', null, 'Instagram', 'Serviços', 'em_contato', equipe);

  db.prepare('INSERT INTO tarefas (cliente_id, usuario_id, titulo, prioridade, prazo) VALUES (?, ?, ?, ?, ?)')
    .run(c2, equipe, 'Retomar contato com a Oficina', 'alta', dia(1));
  db.prepare('INSERT INTO reunioes (cliente_id, usuario_id, titulo, tipo, data, horario, pauta) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(c1, equipe, 'Acompanhamento mensal', 'acompanhamento', dia(0), '10:00', 'Resultados do mês');

  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  throw e;
}

console.log('Base de teste criada em dados-teste/.');
console.log(`Usuários (senha ${SENHA_TESTE}): admin@teste.local, equipe@teste.local, leitura@teste.local`);
console.log('Suba com: npm run teste');
