const path = require('path');
const express = require('express');
const session = require('express-session');

const fs = require('fs');
const { db, segredoSessao, dirDados } = require('./src/db');
const { SQLiteStore, contexto, requireLogin } = require('./src/auth');
const { cabecalhosSeguranca, protecaoCsrf, auditoriaEscritas } = require('./src/seguranca');

const app = express();
app.disable('x-powered-by'); // não anuncia o framework nas respostas
const PORTA = process.env.PORTA || process.env.PORT || 3000; // PORT: definida pela hospedagem (Railway)
const emProducao = process.env.NODE_ENV === 'production' || !!(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PROJECT_ID);
app.set('trust proxy', 1); // IP real quando atrás do túnel/proxy
app.use(cabecalhosSeguranca);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'src', 'vistas'));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  store: new SQLiteStore(db),
  secret: segredoSessao,
  resave: false,
  saveUninitialized: false,
  // Na hospedagem (Railway, sempre HTTPS atrás do proxy) o cookie é sempre Secure;
  // no computador fica 'auto' (Secure só quando o acesso é por HTTPS, ex.: túnel)
  cookie: { httpOnly: true, sameSite: 'lax', secure: emProducao ? true : 'auto', maxAge: 12 * 3600 * 1000 }
}));
app.use(contexto);
app.use(protecaoCsrf);
app.use(auditoriaEscritas);

// Helpers disponíveis em todas as telas
app.locals.fmtData = (d) => {
  if (!d) return '—';
  const s = String(d).slice(0, 10);
  const p = s.split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : s;
};
app.locals.fmtMoeda = (v) => (v === null || v === undefined || v === '')
  ? '—'
  : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
app.locals.PROVEDORES = {
  gsc: 'Google Search Console',
  ga4: 'Google Analytics 4',
  gtm: 'Google Tag Manager',
  outro: 'Outra integração'
};
app.locals.TIPOS_INTERACAO = {
  whatsapp: 'WhatsApp', ligacao: 'Ligação', reuniao: 'Reunião',
  email: 'E-mail', entrevista: 'Entrevista', outro: 'Outro'
};
app.locals.NIVEIS = { admin: 'Administrador', equipe: 'Equipe', leitura: 'Leitura' };
app.locals.STATUS_CLIENTE = { ativo: 'Ativo', pausado: 'Pausado', encerrado: 'Encerrado' };
app.locals.STATUS_CONTRATO = { ativo: 'Ativo', suspenso: 'Suspenso', encerrado: 'Encerrado' };
app.locals.RECORRENCIAS = {
  mensal: 'Mensal', trimestral: 'Trimestral', semestral: 'Semestral',
  anual: 'Anual', pontual: 'Pontual (sem recorrência)'
};
app.locals.STATUS_INTEGRACAO = { nao_configurada: 'Não configurada', configurada: 'Configurada', erro: 'Erro' };
app.locals.RESULTADOS_INTERACAO = { contato_realizado: 'Contato realizado', sem_resposta: 'Sem resposta' };
app.locals.STATUS_BRIEFING = { nao_enviado: 'Não enviado', enviado: 'Enviado', preenchido: 'Preenchido', validado: 'Validado' };
app.locals.TIPOS_BRIEFING = { seo: 'SEO', refatoracao: 'Refatoração de site', outro: 'Outro' };
app.locals.HS_OPCOES = {
  financeiro: { em_dia: 'Em dia', inadimplente: 'Inadimplente' },
  ticket: { alto: 'Alto', medio: 'Médio', baixo: 'Baixo' },
  resultado: { bom: 'Bom', medio: 'Médio', ruim: 'Ruim' },
  engajamento: { alto: 'Alto', baixo: 'Baixo' },
  reclamacao: { elogio: 'Elogio', neutro: 'Neutro', uma_reclamacao: '1 reclamação', duas_ou_mais: '2 ou mais' }
};
app.locals.HS_ROTULOS = { financeiro: 'Financeiro', ticket: 'Ticket', resultado: 'Resultado', engajamento: 'Engajamento', reclamacao: 'Reclamação' };
app.locals.HS_STATUS = { saudavel: 'Saudável', atencao: 'Atenção', risco: 'Risco', sem_avaliacao: 'Sem avaliação' };
app.locals.PRIORIDADES = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
app.locals.STATUS_TAREFA = { criada: 'Criada', andamento: 'Em andamento', finalizada: 'Finalizada' };
app.locals.TIPOS_REUNIAO = {
  acompanhamento: 'Acompanhamento', renovacao: 'Renovação', '45_dias': 'Reunião 45 dias',
  '90_dias': 'Reunião 90 dias', visita: 'Visita presencial', outro: 'Outro'
};
app.locals.STATUS_REUNIAO = { agendado: 'Agendado', realizado: 'Realizado', cancelado: 'Cancelado' };
// Nota da Pesquisa de Leads (vem nas observações do lead) e a cor da faixa: 80+ verde, 50-79 amarela, até 49 vermelha
app.locals.notaDoLead = (l) => { const m = /^Nota: (\d+)/m.exec((l && l.observacoes) || ''); return m ? Number(m[1]) : null; };
// Telefone e WhatsApp: tipo (celular/fixo/0800) e o link wa.me só para número que pode ter WhatsApp
Object.assign(app.locals, (({ tipoTelefone, linkWhatsapp, whatsappConfirmado }) => ({ tipoTelefone, linkWhatsapp, whatsappConfirmado }))(require('./src/contatos-site')));
app.locals.corNota = (n) => (n >= 80 ? 'verde' : n >= 50 ? 'amarela' : 'vermelha');
app.locals.classificarNps = (n) => (n == null ? null : n >= 9 ? 'Promotor' : n >= 7 ? 'Neutro' : 'Detrator');
app.locals.STATUS_PARCELA = { aberta: 'Em aberto', paga: 'Paga', renegociada: 'Renegociada', abonada: 'Abonada' };
app.locals.TIPOS_ANEXO = { contrato: 'Contrato', adendo: 'Adendo', boleto: 'Boleto', comprovante: 'Comprovante', outro: 'Outro' };
app.locals.TIPOS_ADENDO = { adendo: 'Adendo contratual', renegociacao: 'Renegociação', cross_sell: 'Cross-sell', upsell: 'Upsell' };
app.locals.TIPOS_ASSINATURA = { digital: 'Digital', manual: 'Manual (à mão)' };
app.locals.STATUS_LEAD = {
  novo: 'Novo', validado: 'Validado', em_contato: 'Em contato',
  proposta: 'Proposta', ganho: 'Ganho', perdido: 'Perdido'
};

Object.assign(app.locals, (({ CANAIS, RESULTADOS, ETAPAS }) => ({ CANAIS_CONTATO: CANAIS, RESULTADOS_CONTATO: RESULTADOS, ETAPAS_LEAD: ETAPAS }))(require('./src/fila')));
Object.assign(app.locals, (({ ehGestor, podeFechar }) => ({ ehGestor, podeFechar }))(require('./src/auth')));
app.locals.PERFIS_VENDAS = { sdr: 'SDR', vendedor: 'Vendedor', gestor: 'Gestor' };
// Regras automáticas da fila (lead parado volta para a base, reciclagem vencida volta como novo)
require('./src/fila').iniciarRelogio();

// Verificação de saúde usada pela hospedagem para saber se o CRM subiu (não expõe dados)
app.get('/saude', (req, res) => {
  db.prepare('SELECT 1').get();
  res.type('text').send('ok');
});

// Primeiro uso: enquanto não existir usuário, tudo leva ao /setup, que pede o
// código de primeiro acesso mostrado no registro do servidor
if (db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n === 0) {
  require('./src/seguranca').codigoPrimeiroAcesso();
}
app.use((req, res, next) => {
  const total = db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n;
  if (total === 0 && req.path !== '/setup' && !req.path.startsWith('/style')) {
    return res.redirect('/setup');
  }
  next();
});

app.use(require('./src/rotas/auth'));
app.use(requireLogin); // tudo abaixo exige login
// Contador de horas na barra lateral (RN-34)
app.use((req, res, next) => {
  const u = req.session.usuario;
  res.locals.expediente = u && u.nivel !== 'leitura' ? require('./src/vendas').expediente(u.id) : null;
  next();
});
app.use(require('./src/rotas/vendas'));
app.use(require('./src/rotas/painel'));
app.use(require('./src/rotas/agenda'));
app.use(require('./src/rotas/tarefas'));
app.use(require('./src/rotas/reunioes'));
app.use(require('./src/rotas/health'));
app.use(require('./src/rotas/clientes'));
app.use(require('./src/rotas/financeiro'));
app.use('/comercial/:id(\\d+)',require('./src/auth').requireDonoDoLead);
app.use(require('./src/rotas/fila'));
app.use(require('./src/rotas/comercial'));
app.use(require('./src/rotas/servicos'));
app.use(require('./src/rotas/etiquetas'));
app.use(require('./src/rotas/integracoes'));
app.use(require('./src/rotas/usuarios'));
app.use(require('./src/rotas/conta'));
app.use(require('./src/rotas/logs'));
app.use(require('./src/rotas/backup'));
app.use(require('./src/rotas/custos'));
app.use(require('./src/rotas/pdf-builder'));

app.use((req, res) => {
  res.status(404).render('erro', { titulo: 'Página não encontrada', mensagem: 'O endereço acessado não existe.' });
});

const dirLogs = path.join(dirDados, 'logs');
if (!fs.existsSync(dirLogs)) fs.mkdirSync(dirLogs, { recursive: true });
app.use((err, req, res, next) => {
  console.error(err);
  try {
    fs.appendFileSync(path.join(dirLogs, 'erros.log'),
      `[${new Date().toISOString()}] ${req.method} ${req.originalUrl} — ${err.stack || err}\n`);
  } catch {}
  res.status(500).render('erro', { titulo: 'Erro interno', mensagem: 'Algo deu errado. Detalhes em data/logs/erros.log e no terminal do servidor.' });
});

// Rodando direto (npm start) sobe o servidor; importado pelos testes, só exporta o app.
if (require.main === module) {
  app.listen(PORTA, () => {
    console.log(`Owlin Digital rodando em http://localhost:${PORTA}`);
  });
}

module.exports = app;
