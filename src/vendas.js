// Painel de vendas, metas e contador de horas (RN-29 a RN-31 e RN-34 do quadro do Miro).
const { db } = require('./db');

const MAX_SESSAO_H = 12;       // sessão esquecida aberta fecha sozinha depois disso
const MAX_TEMPO_LEAD_S = 3600; // tempo por lead acima disso não é atendimento (ficha esquecida aberta)

// ---- Contador de horas (RN-34) ----
const sessaoAberta = (uid) => db.prepare('SELECT * FROM sessoes_trabalho WHERE usuario_id = ? AND fim IS NULL ORDER BY id DESC LIMIT 1').get(uid);
const segEntre = (a, b) => db.prepare("SELECT CAST(strftime('%s', ?) - strftime('%s', ?) AS INTEGER) AS s").get(b, a).s;
const agora = () => db.prepare("SELECT datetime('now','localtime') AS t").get().t;

function fecharEsquecidas() {
  db.prepare(`UPDATE sessoes_trabalho SET fim = datetime(inicio, '+${MAX_SESSAO_H} hours'), pausa_inicio = NULL
    WHERE fim IS NULL AND inicio <= datetime('now','localtime','-${MAX_SESSAO_H} hours')`).run();
}

// Situação do expediente para a barra lateral: segundos trabalhados até agora e se está em pausa
function expediente(uid) {
  fecharEsquecidas();
  const s = sessaoAberta(uid);
  if (!s) return null;
  const t = agora();
  const pausa = s.pausa_inicio ? segEntre(s.pausa_inicio, t) : 0;
  return { id: s.id, inicio: s.inicio, pausado: !!s.pausa_inicio, segundos: Math.max(0, segEntre(s.inicio, t) - s.pausado_seg - pausa) };
}

function acaoExpediente(uid, acao) {
  const s = sessaoAberta(uid);
  const t = agora();
  if (acao === 'iniciar') {
    if (s) return 'O expediente já está aberto.';
    db.prepare('INSERT INTO sessoes_trabalho (usuario_id, inicio) VALUES (?, ?)').run(uid, t);
    return 'Expediente iniciado. Bom trabalho!';
  }
  if (!s) return 'Nenhum expediente aberto.';
  if (acao === 'pausar' && !s.pausa_inicio) {
    db.prepare('UPDATE sessoes_trabalho SET pausa_inicio = ? WHERE id = ?').run(t, s.id);
    return 'Pausa iniciada.';
  }
  if (acao === 'retomar' && s.pausa_inicio) {
    db.prepare('UPDATE sessoes_trabalho SET pausado_seg = pausado_seg + ?, pausa_inicio = NULL WHERE id = ?').run(segEntre(s.pausa_inicio, t), s.id);
    return 'De volta ao trabalho.';
  }
  if (acao === 'encerrar') {
    const pausa = s.pausa_inicio ? segEntre(s.pausa_inicio, t) : 0;
    db.prepare('UPDATE sessoes_trabalho SET fim = ?, pausado_seg = pausado_seg + ?, pausa_inicio = NULL WHERE id = ?').run(t, pausa, s.id);
    const seg = segEntre(s.inicio, t) - s.pausado_seg - pausa;
    return `Expediente encerrado: ${duracao(seg)} trabalhadas.`;
  }
  return null;
}

// Tempo por lead: de abrir a ficha até tabular. A abertura fica na sessão do navegador.
function abriuFicha(sessao, leadId) {
  sessao.fichas = sessao.fichas || {};
  sessao.fichas[leadId] = Date.now();
  const ids = Object.keys(sessao.fichas);
  if (ids.length > 30) delete sessao.fichas[ids[0]];
}
function tempoNaFicha(sessao, leadId) {
  const t = sessao.fichas && sessao.fichas[leadId];
  if (!t) return null;
  delete sessao.fichas[leadId];
  const s = Math.max(1, Math.round((Date.now() - t) / 1000));
  return s <= MAX_TEMPO_LEAD_S ? s : null;
}

function duracao(seg) {
  if (seg == null) return '—';
  const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60);
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
}

// ---- Metas (RN-29, RN-30) ----
function metaDe(uid) {
  const propria = db.prepare('SELECT * FROM metas_vendas WHERE usuario_id = ?').get(uid);
  const equipe = db.prepare('SELECT * FROM metas_vendas WHERE usuario_id = 0').get() || { agendamentos_dia: 3, agendamentos_semana: 15 };
  return { dia: (propria || equipe).agendamentos_dia, semana: (propria || equipe).agendamentos_semana, propria: !!propria };
}
function salvarMeta(uid, dia, semana) {
  const d = Math.max(0, Math.min(100, Number(dia) || 0)), s = Math.max(0, Math.min(500, Number(semana) || 0));
  db.prepare(`INSERT INTO metas_vendas (usuario_id, agendamentos_dia, agendamentos_semana) VALUES (?, ?, ?)
    ON CONFLICT(usuario_id) DO UPDATE SET agendamentos_dia = excluded.agendamentos_dia, agendamentos_semana = excluded.agendamentos_semana`).run(uid, d, s);
}
const tirarMeta = (uid) => uid && db.prepare('DELETE FROM metas_vendas WHERE usuario_id = ?').run(uid);

// ---- Indicadores (RN-31) ----
const PERIODOS = {
  hoje: { rotulo: 'Hoje', desde: "date('now','localtime')" },
  semana: { rotulo: 'Esta semana', desde: "date('now','localtime','weekday 0','-6 days')" },
  mes: { rotulo: 'Este mês', desde: "date('now','localtime','start of month')" }
};
const CONTATO_EFETIVO = "('contato_realizado','pediu_retorno','agendou','nao_agora')";

function indicadores(uid, periodo) {
  const desde = db.prepare(`SELECT ${PERIODOS[periodo].desde} AS d`).get().d;
  const filtroU = uid ? ' AND usuario_id = ?' : '';
  const p = uid ? [desde, uid] : [desde];
  const um = (sql) => db.prepare(sql).get(...p);
  const t = um(`SELECT COUNT(*) AS tentativas, SUM(canal = 'ligacao') AS ligacoes, SUM(resultado IN ${CONTATO_EFETIVO}) AS contatos,
    AVG(duracao_seg) AS tempoLead FROM tentativas_contato WHERE criado_em >= ?${filtroU}`);
  const agendamentos = um(`SELECT COUNT(*) AS n FROM reunioes_lead WHERE criado_em >= ?${filtroU}`).n;
  const r = um(`SELECT SUM(status = 'show') AS shows, SUM(status = 'no_show') AS noShows FROM reunioes_lead
    WHERE status IN ('show','no_show') AND atualizado_em >= ?${filtroU}`);
  const shows = r.shows || 0, noShows = r.noShows || 0;
  // Ciclo de venda: da 1ª tentativa ao show. Ticket médio: contratos dos clientes que vieram desses shows.
  const ciclo = um(`SELECT AVG(julianday(r.atualizado_em) - julianday(COALESCE(l.cadencia_inicio, l.criado_em))) AS dias
    FROM reunioes_lead r JOIN leads l ON l.id = r.lead_id WHERE r.status = 'show' AND r.atualizado_em >= ?${uid ? ' AND r.usuario_id = ?' : ''}`).dias;
  const ticket = um(`SELECT AVG(c.valor_mensal) AS v FROM contratos c JOIN leads l ON l.cliente_id = c.cliente_id
    JOIN reunioes_lead r ON r.lead_id = l.id AND r.status = 'show'
    WHERE r.atualizado_em >= ?${uid ? ' AND r.usuario_id = ?' : ''}`).v;
  const sess = um(`SELECT SUM(strftime('%s', COALESCE(fim, datetime('now','localtime'))) - strftime('%s', inicio) - pausado_seg
    - CASE WHEN pausa_inicio IS NOT NULL THEN strftime('%s', datetime('now','localtime')) - strftime('%s', pausa_inicio) ELSE 0 END) AS s
    FROM sessoes_trabalho WHERE inicio >= ?${filtroU}`).s;
  const cargas = um(`SELECT COUNT(*) AS n FROM cargas WHERE criado_em >= ?${filtroU}`).n;
  // Follow-up: tentativas que atendiam uma data marcada (retorno combinado ou cadência) feitas até essa data;
  // leads que chegaram à 8ª tentativa do ciclo no período; leads em cadência agora (com data marcada)
  const fu = um(`SELECT COUNT(*) AS previstos, SUM(date(criado_em) <= date(previsto_em)) AS noPrazo
    FROM tentativas_contato WHERE previsto_em IS NOT NULL AND criado_em >= ?${filtroU}`);
  const oitava = um(`SELECT COUNT(DISTINCT lead_id) AS n FROM tentativas_contato WHERE ordem_ciclo = ${require('./fila').TENTATIVAS_CICLO} AND criado_em >= ?${filtroU}`).n;
  const emCadencia = db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE ${require('./fila').EM_FOLLOW_UP}${uid ? ' AND responsavel_id = ?' : ''}`).get(...(uid ? [uid] : [])).n;
  return {
    tentativas: t.tentativas || 0, ligacoes: t.ligacoes || 0, contatos: t.contatos || 0, agendamentos, shows, noShows,
    conversao: shows + noShows ? Math.round((shows / (shows + noShows)) * 100) : null,
    cicloDias: ciclo == null ? null : Math.round(ciclo * 10) / 10,
    ticket, horas: sess || 0, cargas,
    horasPorCarga: cargas && sess ? Math.round(sess / cargas) : null,
    tempoLead: t.tempoLead == null ? null : Math.round(t.tempoLead),
    retornosPrevistos: fu.previstos || 0, retornosNoPrazo: fu.noPrazo || 0,
    retornosPct: fu.previstos ? Math.round(((fu.noPrazo || 0) / fu.previstos) * 100) : null,
    emCadencia, oitava
  };
}

// Meta do período para o indicador de agendamentos (mês = 4 semanas)
const metaPeriodo = (m, periodo) => (periodo === 'hoje' ? m.dia : periodo === 'semana' ? m.semana : m.semana * 4);

function vendedores() {
  return db.prepare("SELECT id, nome, perfil_vendas FROM usuarios WHERE ativo = 1 AND nivel != 'leitura' ORDER BY nome").all();
}

module.exports = {
  expediente, acaoExpediente, abriuFicha, tempoNaFicha, duracao, fecharEsquecidas,
  metaDe, salvarMeta, tirarMeta, PERIODOS, indicadores, metaPeriodo, vendedores
};
