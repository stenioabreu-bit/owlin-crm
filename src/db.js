// Camada de acesso ao banco de dados.
// A v1 usa SQLite (node:sqlite, embutido no Node.js). Na migração para
// PostgreSQL, este é o único arquivo que precisa trocar o driver — as rotas
// usam apenas db.prepare(...).run/get/all e db.exec.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

// Pasta dos dados: DADOS_DIR, ou o volume da Railway (hospedagem), ou data/ no projeto.
const naRailway = !!(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PROJECT_ID);
if (naRailway && !process.env.DADOS_DIR && !process.env.RAILWAY_VOLUME_MOUNT_PATH) {
  // Sem volume, o disco da Railway é apagado a cada publicação: os dados se perderiam.
  throw new Error('Na Railway o CRM precisa de um volume (montado em /data) para guardar os dados.');
}
const dirDados = process.env.DADOS_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..', 'data');
if (!fs.existsSync(dirDados)) fs.mkdirSync(dirDados, { recursive: true });

const db = new DatabaseSync(path.join(dirDados, 'owlin.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  nivel TEXT NOT NULL CHECK (nivel IN ('admin','equipe','leitura')),
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS clientes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  razao_social TEXT,
  cnpj TEXT,
  site TEXT,
  contato_nome TEXT,
  telefone TEXT,
  email TEXT,
  segmento TEXT,
  cidade TEXT,
  estado TEXT,
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','pausado','encerrado')),
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  atualizado_em TEXT
);

CREATE TABLE IF NOT EXISTS servicos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  descricao TEXT,
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS contratos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  servico_id INTEGER NOT NULL REFERENCES servicos(id),
  inicio TEXT NOT NULL,
  fim TEXT,
  valor_mensal REAL,
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado','suspenso')),
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS interacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  data TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('whatsapp','ligacao','reuniao','email','entrevista','outro')),
  titulo TEXT,
  conteudo TEXT NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS etiquetas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  cor TEXT NOT NULL DEFAULT '#64748b'
);

CREATE TABLE IF NOT EXISTS cliente_etiquetas (
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  etiqueta_id INTEGER NOT NULL REFERENCES etiquetas(id) ON DELETE CASCADE,
  PRIMARY KEY (cliente_id, etiqueta_id)
);

CREATE TABLE IF NOT EXISTS integracoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  provedor TEXT NOT NULL CHECK (provedor IN ('gsc','ga4','gtm','outro')),
  nome TEXT,
  status TEXT NOT NULL DEFAULT 'nao_configurada' CHECK (status IN ('nao_configurada','configurada','erro')),
  credenciais TEXT,
  config TEXT,
  observacoes TEXT,
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS briefings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'seo',
  status TEXT NOT NULL DEFAULT 'nao_enviado' CHECK (status IN ('nao_enviado','enviado','preenchido','validado')),
  enviado_em TEXT,
  preenchido_em TEXT,
  validado_em TEXT,
  conteudo TEXT,
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  atualizado_em TEXT
);

CREATE TABLE IF NOT EXISTS health_scores (
  cliente_id INTEGER PRIMARY KEY REFERENCES clientes(id) ON DELETE CASCADE,
  financeiro TEXT CHECK (financeiro IN ('em_dia','inadimplente')),
  ticket TEXT CHECK (ticket IN ('alto','medio','baixo')),
  resultado TEXT CHECK (resultado IN ('bom','medio','ruim')),
  engajamento TEXT CHECK (engajamento IN ('alto','baixo')),
  reclamacao TEXT CHECK (reclamacao IN ('elogio','neutro','uma_reclamacao','duas_ou_mais')),
  atualizado_em TEXT
);

CREATE TABLE IF NOT EXISTS pesquisas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  data TEXT NOT NULL,
  nps INTEGER CHECK (nps BETWEEN 0 AND 10),
  csat_produto INTEGER CHECK (csat_produto BETWEEN 1 AND 5),
  csat_implementacao INTEGER CHECK (csat_implementacao BETWEEN 1 AND 5),
  csat_financeiro INTEGER CHECK (csat_financeiro BETWEEN 1 AND 5),
  csat_cs INTEGER CHECK (csat_cs BETWEEN 1 AND 5),
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS tarefas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  usuario_id INTEGER REFERENCES usuarios(id),
  titulo TEXT NOT NULL,
  descricao TEXT,
  prioridade TEXT NOT NULL DEFAULT 'media' CHECK (prioridade IN ('alta','media','baixa')),
  status TEXT NOT NULL DEFAULT 'criada' CHECK (status IN ('criada','andamento','finalizada')),
  prazo TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finalizada_em TEXT
);

CREATE TABLE IF NOT EXISTS reunioes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  titulo TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'acompanhamento' CHECK (tipo IN ('acompanhamento','renovacao','45_dias','90_dias','visita','outro')),
  status TEXT NOT NULL DEFAULT 'agendado' CHECK (status IN ('agendado','realizado','cancelado')),
  data TEXT NOT NULL,
  horario TEXT,
  duracao_min INTEGER DEFAULT 60,
  pauta TEXT,
  resumo TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS renovacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  data_renovacao TEXT NOT NULL,
  periodo_meses INTEGER NOT NULL DEFAULT 12,
  valor_anterior REAL,
  valor_novo REAL,
  proxima_renovacao TEXT,
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS palavras_chave (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  palavra TEXT NOT NULL,
  tier INTEGER CHECK (tier BETWEEN 1 AND 4),
  status TEXT NOT NULL DEFAULT 'para_aprovacao' CHECK (status IN ('para_aprovacao','aprovada')),
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS parcelas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  contrato_id INTEGER REFERENCES contratos(id) ON DELETE SET NULL,
  numero INTEGER,
  descricao TEXT,
  valor REAL NOT NULL,
  acrescimo REAL NOT NULL DEFAULT 0,
  vencimento TEXT NOT NULL,
  vencimento_original TEXT,
  status TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','paga','renegociada','abonada')),
  pago_em TEXT,
  valor_pago REAL,
  abonado_por INTEGER REFERENCES usuarios(id),
  abonado_em TEXT,
  abono_motivo TEXT,
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS anexos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  parcela_id INTEGER REFERENCES parcelas(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('contrato','adendo','boleto','comprovante','outro')),
  nome_original TEXT NOT NULL,
  arquivo TEXT NOT NULL,
  tamanho INTEGER,
  enviado_por INTEGER REFERENCES usuarios(id),
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS adendos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  tipo TEXT NOT NULL DEFAULT 'adendo' CHECK (tipo IN ('adendo','renegociacao','cross_sell','upsell')),
  data TEXT NOT NULL,
  descricao TEXT NOT NULL,
  valor REAL,
  vendedor TEXT,
  onde_esta TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS financeiro_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parcela_id INTEGER REFERENCES parcelas(id) ON DELETE CASCADE,
  cliente_id INTEGER,
  usuario_id INTEGER REFERENCES usuarios(id),
  acao TEXT NOT NULL,
  detalhe TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT,
  empresa TEXT,
  telefone TEXT,
  email TEXT,
  site TEXT,
  instagram TEXT,
  facebook TEXT,
  linkedin TEXT,
  youtube TEXT,
  tiktok TEXT,
  google_business TEXT,
  rede_outra TEXT,
  origem TEXT,
  segmento TEXT,
  cidade TEXT,
  estado TEXT,
  status TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo','validado','em_contato','proposta','ganho','perdido')),
  responsavel_id INTEGER REFERENCES usuarios(id),
  validacao TEXT,
  validado_em TEXT,
  produtos_sugeridos TEXT,
  cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
  observacoes TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  atualizado_em TEXT
);

CREATE TABLE IF NOT EXISTS sessoes (
  sid TEXT PRIMARY KEY,
  dados TEXT NOT NULL,
  expira_em INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  falhas INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0,
  atualizado_em INTEGER
);

CREATE TABLE IF NOT EXISTS auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER REFERENCES usuarios(id),
  acao TEXT NOT NULL,
  detalhe TEXT,
  ip TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS redefinicao_senha (
  token TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expira_em INTEGER NOT NULL,
  usado INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_contratos_cliente ON contratos(cliente_id);
CREATE INDEX IF NOT EXISTS idx_interacoes_cliente ON interacoes(cliente_id);
CREATE INDEX IF NOT EXISTS idx_integracoes_cliente ON integracoes(cliente_id);
`);

// Migrações: colunas adicionadas depois da primeira versão do esquema.
function garantirColuna(tabela, coluna, definicao) {
  const existentes = db.prepare(`PRAGMA table_info(${tabela})`).all().map((c) => c.name);
  if (!existentes.includes(coluna)) {
    db.exec(`ALTER TABLE ${tabela} ADD COLUMN ${coluna} ${definicao}`);
  }
}
garantirColuna('clientes', 'inicio_contrato', 'TEXT');
garantirColuna('clientes', 'publicacao_site', 'TEXT');
garantirColuna('contratos', 'recorrencia', "TEXT NOT NULL DEFAULT 'mensal'");
garantirColuna('servicos', 'preco_padrao', 'REAL');
garantirColuna('interacoes', 'resultado', "TEXT NOT NULL DEFAULT 'contato_realizado'");
garantirColuna('interacoes', 'retorno_em', 'TEXT');
garantirColuna('interacoes', 'retorno_concluido', 'INTEGER NOT NULL DEFAULT 0');
garantirColuna('clientes', 'proxima_renovacao', 'TEXT');
garantirColuna('clientes', 'valor_parcela', 'REAL');
// Contrato assinado e financeiro (rastreabilidade)
garantirColuna('clientes', 'vendedor', 'TEXT');
garantirColuna('clientes', 'assinatura_tipo', 'TEXT');        // 'digital' | 'manual'
garantirColuna('clientes', 'assinatura_chave', 'TEXT');       // chave/código da assinatura digital
garantirColuna('clientes', 'contrato_local', 'TEXT');         // onde está o contrato (plataforma, pasta, link)
garantirColuna('clientes', 'dia_vencimento', 'INTEGER');      // dia do mês escolhido pelo cliente
db.exec('CREATE INDEX IF NOT EXISTS idx_parcelas_cliente ON parcelas(cliente_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_parcelas_venc ON parcelas(vencimento)');
db.exec('CREATE INDEX IF NOT EXISTS idx_anexos_cliente ON anexos(cliente_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_adendos_cliente ON adendos(cliente_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status)');
// WhatsApp com campo próprio e a origem ("divulgado no site", "celular, não confirmado", "informado manualmente"...).
// O botão "Chamar no WhatsApp" usa este campo, não o telefone (que muitas vezes é fixo).
garantirColuna('leads', 'whatsapp', 'TEXT');
garantirColuna('leads', 'whatsapp_origem', 'TEXT');
// Segundo número de contato do lead (a ficha mostra os telefones em destaque)
garantirColuna('leads', 'telefone2', 'TEXT');
// Apresentação do PDF Builder ligada ao lead (id da pasta em apresentacoes/empresas)
garantirColuna('leads', 'apresentacao_id', 'TEXT');
// Por que o lead foi perdido (ex.: "Número inexistente"); some quando o lead volta ao funil
garantirColuna('leads', 'motivo_perda', 'TEXT');
// Leads importados antes disso têm o WhatsApp da pesquisa só nas observações: passa para o campo
{
  const { contatosDasObservacoes, linkWhatsapp, whatsappConfirmado } = require('./contatos-site');
  const pendentes = db.prepare("SELECT id, observacoes FROM leads WHERE whatsapp IS NULL AND observacoes LIKE '%WhatsApp: %'").all();
  const gravar = db.prepare('UPDATE leads SET whatsapp = ?, whatsapp_origem = ? WHERE id = ?');
  for (const l of pendentes) {
    const o = contatosDasObservacoes(l.observacoes);
    if (o.whatsapp && linkWhatsapp(o.whatsapp, { aceitaFixo: whatsappConfirmado(o.whatsappOrigem) })) gravar.run(o.whatsapp, o.whatsappOrigem, l.id);
  }
}
// Leads importados antes de 09/12/2026 tinham a origem "Pesquisa de leads (arquivo.xlsx)": passa a
// "Pesquisa de leads" e o nome da planilha vai para as observações (nada se perde; roda uma vez só)
db.exec(`
  UPDATE leads SET
    observacoes = 'Planilha: ' || substr(origem, 20, length(origem) - 20) || char(10) || COALESCE(observacoes, ''),
    origem = 'Pesquisa de leads'
  WHERE origem LIKE 'Pesquisa de leads (%)'
`);
// ---- Fila do time de vendas (regras RN-01 a RN-21 do quadro "Owlin: processos em sprints") ----
// Lote = uma importação; carga = os leads que um vendedor pegou da base de uma vez;
// tentativa = cada contato tabulado (canal + resultado).
db.exec(`
CREATE TABLE IF NOT EXISTS lotes_importacao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  arquivo TEXT,
  usuario_id INTEGER REFERENCES usuarios(id),
  total INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS cargas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  filtro TEXT,
  quantidade INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS carga_leads (
  carga_id INTEGER NOT NULL REFERENCES cargas(id) ON DELETE CASCADE,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  PRIMARY KEY (carga_id, lead_id)
);
CREATE TABLE IF NOT EXISTS tentativas_contato (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  canal TEXT NOT NULL,
  resultado TEXT NOT NULL,
  observacao TEXT,
  retorno_em TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS motivos_desqualificacao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS reunioes_lead (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES usuarios(id),
  data TEXT NOT NULL,
  horario TEXT,
  duracao_min INTEGER NOT NULL DEFAULT 60,
  link TEXT,
  status TEXT NOT NULL DEFAULT 'agendada' CHECK (status IN ('agendada','show','no_show','cancelada')),
  observacao TEXT,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  atualizado_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_reunioes_lead_data ON reunioes_lead(data);
-- Metas (RN-29, RN-30): usuario_id 0 = meta padrão da equipe (por pessoa); outro = meta própria do vendedor
CREATE TABLE IF NOT EXISTS metas_vendas (
  usuario_id INTEGER PRIMARY KEY,
  agendamentos_dia INTEGER NOT NULL DEFAULT 3,
  agendamentos_semana INTEGER NOT NULL DEFAULT 15
);
-- Contador de horas (RN-34): sessão de trabalho com pausas
CREATE TABLE IF NOT EXISTS sessoes_trabalho (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  inicio TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  fim TEXT,
  pausa_inicio TEXT,
  pausado_seg INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessoes_trabalho_usuario ON sessoes_trabalho(usuario_id, inicio);
CREATE INDEX IF NOT EXISTS idx_tentativas_lead ON tentativas_contato(lead_id);
CREATE INDEX IF NOT EXISTS idx_carga_leads_lead ON carga_leads(lead_id);
`);
if (db.prepare('SELECT COUNT(*) AS n FROM motivos_desqualificacao').get().n === 0) {
  const ins = db.prepare('INSERT INTO motivos_desqualificacao (nome) VALUES (?)');
  for (const m of ['Ticket baixo', 'Fora do perfil']) ins.run(m);
}
{
  const jaTinhaFila = db.prepare('PRAGMA table_info(leads)').all().some((c) => c.name === 'importado_por');
  garantirColuna('leads', 'importado_por', 'INTEGER REFERENCES usuarios(id)');
  garantirColuna('leads', 'lote_id', 'INTEGER REFERENCES lotes_importacao(id) ON DELETE SET NULL');
  garantirColuna('leads', 'carga_id', 'INTEGER REFERENCES cargas(id) ON DELETE SET NULL');
  garantirColuna('leads', 'carregado_em', 'TEXT');          // quando entrou na fila do vendedor por carga
  garantirColuna('leads', 'ultima_tentativa_em', 'TEXT');
  garantirColuna('leads', 'cadencia_inicio', 'TEXT');       // 1ª tentativa do ciclo atual (D1)
  garantirColuna('leads', 'proxima_tentativa_em', 'TEXT');  // sugestão da cadência ou retorno combinado
  garantirColuna('leads', 'reciclar_em', 'TEXT');           // volta para a base nessa data
  if (!jaTinhaFila) {
    // Uma vez só, ao ligar a fila: lead novo e não trabalhado vai para a base comum (fica anotado quem
    // importou); os demais continuam com o responsável. Os que já conversaram contam como tabulados.
    db.exec(`
      UPDATE leads SET importado_por = responsavel_id;
      UPDATE leads SET responsavel_id = NULL WHERE status = 'novo';
      UPDATE leads SET ultima_tentativa_em = COALESCE(atualizado_em, criado_em) WHERE status IN ('em_contato','proposta','ganho');
    `);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_leads_responsavel ON leads(responsavel_id)');
  // CNPJ do lead (RN-02: duplicado também pelo CNPJ) e o alerta da reimportação com dados diferentes (RN-04)
  if (!db.prepare('PRAGMA table_info(leads)').all().some((c) => c.name === 'cnpj')) {
    garantirColuna('leads', 'cnpj', 'TEXT');
    // Os importados antes guardam o CNPJ só nas observações ("CNPJ: ...")
    for (const l of db.prepare("SELECT id, observacoes FROM leads WHERE observacoes LIKE '%CNPJ%'").all()) {
      const m = /^CNPJ(?: \(site\))?: *(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/m.exec(l.observacoes || '');
      if (m) db.prepare('UPDATE leads SET cnpj = ? WHERE id = ?').run(m[1], l.id);
    }
  }
  garantirColuna('leads', 'alerta_importacao', 'TEXT');
  // Perfil no time de vendas (RN-32): sdr | vendedor | gestor. "vendedor" é o cenário atual (híbrido).
  garantirColuna('usuarios', 'perfil_vendas', "TEXT NOT NULL DEFAULT 'vendedor'");
  // Tempo do lead: de abrir a ficha até tabular (RN-34)
  garantirColuna('tentativas_contato', 'duracao_seg', 'INTEGER');
  garantirColuna('tentativas_contato', 'falou_com', 'TEXT');      // com quem falou (ficha: "Falamos por último com")
  garantirColuna('tentativas_contato', 'previsto_em', 'TEXT');    // data marcada que a tentativa atende (retorno no prazo)
  garantirColuna('tentativas_contato', 'ordem_ciclo', 'INTEGER'); // 1ª a 8ª tentativa do ciclo
  db.prepare('INSERT OR IGNORE INTO metas_vendas (usuario_id) VALUES (0)').run();
}
// Custos mensais da empresa (só administrador vê). Anual entra no mês como valor/12.
db.exec(`
CREATE TABLE IF NOT EXISTS custos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  descricao TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT 'outros',
  valor REAL NOT NULL,
  periodicidade TEXT NOT NULL DEFAULT 'mensal' CHECK (periodicidade IN ('mensal','anual')),
  dia_vencimento INTEGER,
  observacoes TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  atualizado_em TEXT
);
`);
// Verificação em duas etapas (TOTP)
garantirColuna('usuarios', 'totp_segredo', 'TEXT');
garantirColuna('usuarios', 'totp_ativo', 'INTEGER NOT NULL DEFAULT 0');
// Versão da sessão: incrementada ao desativar o usuário ou trocar a senha,
// derruba todas as sessões abertas dele na próxima requisição.
garantirColuna('usuarios', 'sessao_versao', 'INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE INDEX IF NOT EXISTS idx_auditoria_usuario ON auditoria(usuario_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_auditoria_criado ON auditoria(criado_em)');
db.exec('CREATE INDEX IF NOT EXISTS idx_briefings_cliente ON briefings(cliente_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_tarefas_status ON tarefas(status)');
db.exec('CREATE INDEX IF NOT EXISTS idx_reunioes_data ON reunioes(data)');
db.exec('CREATE INDEX IF NOT EXISTS idx_palavras_cliente ON palavras_chave(cliente_id)');

// Segredo de assinatura dos cookies de sessão: gerado uma vez e mantido fora
// do código, para as sessões sobreviverem a reinstalações do app.
const arqSegredo = path.join(dirDados, 'segredo-sessao.txt');
if (!fs.existsSync(arqSegredo)) {
  fs.writeFileSync(arqSegredo, crypto.randomBytes(32).toString('hex'));
}
const segredoSessao = fs.readFileSync(arqSegredo, 'utf8').trim();

// Credenciais de integração cifradas no banco (chave fora do banco: ver src/cofre.js)
const cofre = require('./cofre');
cofre.iniciarCofre(dirDados);
cofre.migrarCredenciais(db);

// Pasta dos anexos (boletos, comprovantes, contratos manuais)
const dirAnexos = path.join(dirDados, 'anexos');
if (!fs.existsSync(dirAnexos)) fs.mkdirSync(dirAnexos, { recursive: true });

module.exports = { db, segredoSessao, dirDados, dirAnexos };
