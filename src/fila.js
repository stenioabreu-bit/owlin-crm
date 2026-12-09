// Fila do time de vendas: base comum, cargas, tentativas (tabulação), cadência,
// desqualificação e reciclagem. Regras do quadro "Owlin: processos em sprints" (Miro),
// documento "Regras de negócio: time de vendas" (RN-07 a RN-21).
const { db } = require('./db');

const CARGA = 50;                 // RN-07
const MAX_ATIVOS = 150;           // RN-08 (3 cargas)
const DIAS_SEM_TABULAR = 15;      // RN-11
const TENTATIVAS_CICLO = 8;       // RN-20
const MESES_RECICLAGEM = 6;       // RN-20
const CADENCIA = [1, 2, 4, 7, 10, 14, 17, 21]; // RN-19: D1, D2, D4, D7, D10, D14, D17, D21
const DIAS_SEM_DINHEIRO = 30;     // RN-14a: follow-up de quem quer negociar

const ATIVOS = ['novo', 'validado', 'em_contato', 'proposta'];
const EM_ATIVOS = `('${ATIVOS.join("','")}')`;

// Follow-up: etapa do funil calculada, não gravada. É o lead validado ou em contato que tem data
// marcada (retorno combinado ou próxima tentativa da cadência). Proposta tem a data da reunião: fica em Proposta.
const EM_FOLLOW_UP = "status IN ('validado','em_contato') AND proxima_tentativa_em IS NOT NULL";
const ETAPA_SQL = `CASE WHEN ${EM_FOLLOW_UP} THEN 'follow_up' ELSE status END`;
const ETAPAS = { novo: 'Novo', validado: 'Validado', em_contato: 'Em contato', follow_up: 'Follow-up', proposta: 'Proposta', ganho: 'Ganho', perdido: 'Perdido' };
const etapaDe = (l) => (['validado', 'em_contato'].includes(l.status) && l.proxima_tentativa_em ? 'follow_up' : l.status);
const hojeLocal = () => db.prepare("SELECT date('now','localtime') AS d").get().d;

const CANAIS = { ligacao: 'Ligação', whatsapp: 'WhatsApp', email: 'E-mail', redes: 'Redes sociais', presencial: 'Presencial' };
// RN-18
const RESULTADOS = {
  sem_contato: 'Sem contato',
  contato_realizado: 'Contato realizado',
  pediu_retorno: 'Pediu retorno',
  nao_agora: 'Não quer agora',
  agendou: 'Agendou reunião',
  impeditivo: 'Impeditivo (perda definitiva)'
};
const SEM_DINHEIRO = 'Sem dinheiro para pagar';

const agora = () => db.prepare("SELECT datetime('now','localtime') AS t").get().t;

// RN-11 e RN-20: o que o sistema faz sozinho. Roda ao abrir a fila, ao pedir carga e de hora em hora.
function aplicarRegras() {
  // Lead carregado sem nenhuma tabulação em 15 dias volta para a base
  const voltaram = db.prepare(`
    UPDATE leads SET responsavel_id = NULL, carga_id = NULL, carregado_em = NULL, proxima_tentativa_em = NULL
    WHERE responsavel_id IS NOT NULL AND carregado_em IS NOT NULL AND status IN ('novo','validado')
      AND carregado_em <= datetime('now','localtime','-${DIAS_SEM_TABULAR} days')
      AND (ultima_tentativa_em IS NULL OR ultima_tentativa_em < carregado_em)
  `).run().changes;
  // Reciclagem vencida: volta para a base como novo, com a cadência zerada
  const reciclados = db.prepare(`
    UPDATE leads SET status = 'novo', motivo_perda = NULL, reciclar_em = NULL, responsavel_id = NULL,
      carga_id = NULL, carregado_em = NULL, cadencia_inicio = NULL, proxima_tentativa_em = NULL,
      atualizado_em = datetime('now','localtime')
    WHERE status = 'perdido' AND reciclar_em IS NOT NULL AND reciclar_em <= date('now','localtime')
  `).run().changes;
  return { voltaram, reciclados };
}

const ativosDe = (uid) => db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE responsavel_id = ? AND status IN ${EM_ATIVOS}`).get(uid).n;

// RN-09: a última carga e quanto dela já foi tabulado
function ultimaCarga(uid) {
  const c = db.prepare('SELECT * FROM cargas WHERE usuario_id = ? ORDER BY id DESC LIMIT 1').get(uid);
  if (!c) return null;
  const tabulados = db.prepare(`
    SELECT COUNT(*) AS n FROM carga_leads cl
    WHERE cl.carga_id = ? AND EXISTS (SELECT 1 FROM tentativas_contato t WHERE t.lead_id = cl.lead_id AND t.criado_em >= ?)
  `).get(c.id, c.criado_em).n;
  return { ...c, tabulados, pct: c.quantidade ? Math.round((tabulados / c.quantidade) * 100) : 100 };
}

// Filtro da carga: segmento, cidade, UF (vazio = aleatória). Monta o WHERE dos leads da base.
function whereBase(filtro = {}) {
  let sql = `responsavel_id IS NULL AND status IN ('novo','validado') AND cliente_id IS NULL`;
  const p = [];
  for (const campo of ['segmento', 'cidade', 'estado']) {
    if (filtro[campo]) { sql += ` AND ${campo} = ? COLLATE NOCASE`; p.push(filtro[campo]); }
  }
  return { sql, p };
}

const naBase = (filtro) => { const w = whereBase(filtro); return db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE ${w.sql}`).get(...w.p).n; };

// O que impede o vendedor de pedir carga agora (null = pode pedir)
function bloqueioCarga(uid) {
  const ativos = ativosDe(uid);
  if (ativos >= MAX_ATIVOS) return `Você já tem ${ativos} leads ativos (máximo ${MAX_ATIVOS}). Trabalhe os que tem antes de pedir mais.`;
  const ult = ultimaCarga(uid);
  if (ult && ult.tabulados * 2 < ult.quantidade) {
    const falta = Math.ceil(ult.quantidade / 2) - ult.tabulados;
    return `A carga anterior tem ${ult.tabulados} de ${ult.quantidade} leads tabulados. Tabule mais ${falta} para liberar uma nova carga.`;
  }
  return null;
}

// RN-07 a RN-10
function pedirCarga(uid, filtro = {}) {
  aplicarRegras();
  const bloqueio = bloqueioCarga(uid);
  if (bloqueio) return { ok: false, erro: bloqueio };
  const quantos = Math.min(CARGA, MAX_ATIVOS - ativosDe(uid));
  const w = whereBase(filtro);
  // Aleatória dentro do filtro (RN-07)
  const ids = db.prepare(`SELECT id FROM leads WHERE ${w.sql} ORDER BY random() LIMIT ?`).all(...w.p, quantos).map((r) => r.id);
  if (!ids.length) return { ok: false, erro: 'Não há leads na base com esse filtro.' };
  const filtroTxt = ['segmento', 'cidade', 'estado'].filter((k) => filtro[k]).map((k) => `${k}: ${filtro[k]}`).join(', ') || 'aleatória';
  db.exec('BEGIN');
  try {
    const cargaId = db.prepare('INSERT INTO cargas (usuario_id, filtro, quantidade) VALUES (?, ?, ?)').run(uid, filtroTxt, ids.length).lastInsertRowid;
    const t = db.prepare('SELECT criado_em FROM cargas WHERE id = ?').get(cargaId).criado_em;
    const ligar = db.prepare('INSERT INTO carga_leads (carga_id, lead_id) VALUES (?, ?)');
    const atribuir = db.prepare(`UPDATE leads SET responsavel_id = ?, carga_id = ?, carregado_em = ?, proxima_tentativa_em = NULL,
      atualizado_em = datetime('now','localtime') WHERE id = ? AND responsavel_id IS NULL`);
    for (const id of ids) { ligar.run(cargaId, id); atribuir.run(uid, cargaId, t, id); }
    db.exec('COMMIT');
    return { ok: true, quantidade: ids.length, cargaId, filtro: filtroTxt };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Pegar um lead da base pela ficha (conta no limite de ativos e na regra dos 15 dias)
function pegarLead(uid, leadId) {
  if (ativosDe(uid) >= MAX_ATIVOS) return { ok: false, erro: `Você já tem ${MAX_ATIVOS} leads ativos.` };
  const r = db.prepare(`UPDATE leads SET responsavel_id = ?, carregado_em = datetime('now','localtime'), atualizado_em = datetime('now','localtime')
    WHERE id = ? AND responsavel_id IS NULL`).run(uid, leadId);
  return r.changes ? { ok: true } : { ok: false, erro: 'Este lead já está na fila de alguém.' };
}

// Tentativas do ciclo atual (desde a 1ª tentativa depois da última reciclagem)
function cadencia(lead) {
  if (!lead.cadencia_inicio) return { feitas: 0, semContato: 0, proxima: lead.proxima_tentativa_em || null, maximo: TENTATIVAS_CICLO };
  const r = db.prepare(`SELECT COUNT(*) AS feitas, SUM(resultado = 'sem_contato') AS sem FROM tentativas_contato WHERE lead_id = ? AND criado_em >= ?`)
    .get(lead.id, lead.cadencia_inicio);
  return { feitas: r.feitas, semContato: r.sem || 0, proxima: lead.proxima_tentativa_em || null, maximo: TENTATIVAS_CICLO };
}

const somarDias = (dataHora, dias) => db.prepare("SELECT date(?, ?) AS d").get(dataHora, `+${dias} days`).d;
const diasEntre = (a, b) => db.prepare('SELECT CAST(julianday(date(?)) - julianday(date(?)) AS INTEGER) AS n').get(b, a).n;

// "D7" quando a próxima data cai num dia da cadência contado do início do ciclo
function diaCadencia(lead) {
  if (!lead.cadencia_inicio || !lead.proxima_tentativa_em) return null;
  const d = diasEntre(lead.cadencia_inicio, lead.proxima_tentativa_em) + 1;
  return CADENCIA.includes(d) ? 'D' + d : null;
}

// A próxima data do lead para mostrar: "15/12 14h", "D4 · 14/12", atrasada ou não
function proximaDoLead(lead, hoje = hojeLocal()) {
  const p = lead.proxima_tentativa_em;
  if (!p) return null;
  const data = p.slice(0, 10), dm = data.split('-').reverse().slice(0, 2).join('/');
  const hora = p.length > 10 ? ' ' + p.slice(11, 13) + 'h' + (p.slice(14, 16) !== '00' ? p.slice(14, 16) : '') : '';
  const dia = diaCadencia(lead);
  const atrasado = data < hoje;
  return { data, atrasado, hoje: data === hoje, dia, texto: (dia && !hora ? dia + ' · ' : '') + dm + hora + (atrasado ? ' · atrasado' : '') };
}

// Retorno combinado (o último contato pediu retorno para essa data) ou tentativa da cadência
function tipoFollowUp(lead) {
  if (!lead.proxima_tentativa_em) return null;
  const u = db.prepare('SELECT resultado, retorno_em FROM tentativas_contato WHERE lead_id = ? ORDER BY id DESC LIMIT 1').get(lead.id);
  if (u && u.resultado === 'pediu_retorno' && u.retorno_em === lead.proxima_tentativa_em) return 'retorno';
  if (lead.observacoes && lead.observacoes.includes(`(follow-up em ${lead.proxima_tentativa_em.slice(0, 10).split('-').reverse().join('/')})`)) return 'negociar';
  return 'cadencia';
}

// As 8 tentativas do ciclo: feitas (com o resultado), a próxima e as que vêm depois (datas sugeridas)
function passosCadencia(lead) {
  const feitas = lead.cadencia_inicio
    ? db.prepare('SELECT resultado, criado_em FROM tentativas_contato WHERE lead_id = ? AND criado_em >= ? ORDER BY id').all(lead.id, lead.cadencia_inicio)
    : [];
  const inicio = lead.cadencia_inicio || hojeLocal();
  return CADENCIA.map((d, i) => {
    if (i < feitas.length) return { d: 'D' + d, situacao: 'feito', data: feitas[i].criado_em.slice(0, 10), resultado: feitas[i].resultado };
    const sugerida = somarDias(inicio, d - 1);
    if (i === feitas.length) return { d: 'D' + d, situacao: 'proxima', data: (lead.proxima_tentativa_em || sugerida).slice(0, 10), hora: (lead.proxima_tentativa_em || '').slice(11, 16) };
    return { d: 'D' + d, situacao: 'depois', data: sugerida };
  });
}

// Normaliza "2026-12-15T14:30" ou "2026-12-15" do formulário
function dataHoraValida(v) {
  const s = String(v || '').trim().replace('T', ' ');
  return /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(s) ? s : null;
}

function reciclar(leadId, motivo) {
  db.prepare(`UPDATE leads SET status = 'perdido', motivo_perda = ?, reciclar_em = date('now','localtime','+${MESES_RECICLAGEM} months'),
    proxima_tentativa_em = NULL, atualizado_em = datetime('now','localtime') WHERE id = ?`).run(motivo, leadId);
}

// RN-17 a RN-20: registra a tentativa e aplica o resultado. Devolve a mensagem para o vendedor.
function registrarTentativa(lead, uid, { canal, resultado, observacao, retorno, duracao, falouCom }) {
  if (!CANAIS[canal]) return { ok: false, erro: 'Escolha o canal do contato.' };
  if (!RESULTADOS[resultado]) return { ok: false, erro: 'Escolha o resultado do contato.' };
  const retornoEm = dataHoraValida(retorno);
  if (resultado === 'pediu_retorno' && !retornoEm) return { ok: false, erro: 'Informe a data do retorno combinado.' };
  if (resultado === 'agendou' && !(retornoEm && retornoEm.length > 10)) return { ok: false, erro: 'Informe o dia e a hora da reunião.' };
  const obs = String(observacao || '').trim().slice(0, 1000) || null;
  const falou = String(falouCom || '').trim().slice(0, 120) || null;

  const t = agora();
  // previsto_em: a data que esta tentativa atende (para medir retorno feito no prazo)
  const tid = db.prepare('INSERT INTO tentativas_contato (lead_id, usuario_id, canal, resultado, observacao, retorno_em, criado_em, duracao_seg, falou_com, previsto_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(lead.id, uid, canal, resultado, obs, retornoEm, t, duracao || null, falou, lead.proxima_tentativa_em || null).lastInsertRowid;
  const inicio = lead.cadencia_inicio || t;
  // Quem tabula um lead da base passa a ser o responsável por ele
  db.prepare(`UPDATE leads SET ultima_tentativa_em = ?, cadencia_inicio = ?, responsavel_id = COALESCE(responsavel_id, ?),
    status = CASE WHEN status = 'novo' THEN 'validado' ELSE status END, atualizado_em = ? WHERE id = ?`)
    .run(t, inicio, uid, t, lead.id);
  const c = cadencia({ ...lead, cadencia_inicio: inicio, proxima_tentativa_em: null });
  db.prepare('UPDATE tentativas_contato SET ordem_ciclo = ? WHERE id = ?').run(c.feitas, tid); // "3 de 8"

  const mover = (status) => db.prepare(`UPDATE leads SET status = ?, motivo_perda = NULL, reciclar_em = NULL WHERE id = ? AND status IN ('novo','validado','em_contato')`).run(status, lead.id);
  const proxima = (d) => db.prepare('UPDATE leads SET proxima_tentativa_em = ? WHERE id = ?').run(d, lead.id);

  if (resultado === 'sem_contato') {
    if (c.semContato >= TENTATIVAS_CICLO) {
      reciclar(lead.id, `Reciclagem: ${TENTATIVAS_CICLO} tentativas sem contato`);
      return { ok: true, msg: `${TENTATIVAS_CICLO}ª tentativa sem contato: o lead foi para a reciclagem e volta para a base em ${MESES_RECICLAGEM} meses.` };
    }
    const prox = somarDias(inicio, CADENCIA[Math.min(c.feitas, CADENCIA.length - 1)] - 1);
    proxima(prox);
    return { ok: true, msg: `Tentativa ${c.feitas} registrada (sem contato). Próxima tentativa sugerida: ${prox.split('-').reverse().join('/')}.` };
  }
  if (resultado === 'contato_realizado') { mover('em_contato'); proxima(null); return { ok: true, msg: 'Contato registrado. Lead em "Em contato".' }; }
  if (resultado === 'pediu_retorno') {
    mover('em_contato'); proxima(retornoEm);
    return { ok: true, msg: `Retorno combinado para ${retornoEm.slice(0, 10).split('-').reverse().join('/')}${retornoEm.length > 10 ? ' às ' + retornoEm.slice(11) : ''}. Ele aparece na sua fila nesse dia.` };
  }
  if (resultado === 'nao_agora') {
    reciclar(lead.id, 'Reciclagem: não quer agora');
    return { ok: true, msg: `Lead foi para a reciclagem: volta para a base em ${MESES_RECICLAGEM} meses.` };
  }
  if (resultado === 'agendou') {
    const r = agendarReuniao(lead, uid, { data: retornoEm.slice(0, 10), hora: retornoEm.slice(11, 16), observacao: obs });
    return r.ok ? { ok: true, msg: r.msg } : r;
  }
  // impeditivo: perda definitiva, não volta para a base (RN-15)
  db.prepare(`UPDATE leads SET status = 'perdido', motivo_perda = ?, reciclar_em = NULL, proxima_tentativa_em = NULL WHERE id = ?`)
    .run(('Perda definitiva' + (obs ? ': ' + obs : '')).slice(0, 200), lead.id);
  return { ok: true, msg: 'Perda definitiva registrada. O lead não volta para a base.' };
}

// Follow-up de quem trabalha o lead (uid) ou da equipe toda (uid null): atrasados, de hoje e próximos
function followUps(uid) {
  const hoje = hojeLocal();
  const leads = db.prepare(`SELECT l.*, u.nome AS responsavel FROM leads l LEFT JOIN usuarios u ON u.id = l.responsavel_id
    WHERE ${EM_FOLLOW_UP.replace(/status|proxima_tentativa_em/g, 'l.$&')}${uid ? ' AND l.responsavel_id = ?' : ''}
    ORDER BY l.proxima_tentativa_em`).all(...(uid ? [uid] : []));
  const nota = (l) => { const m = /^Nota: (\d+)/m.exec(l.observacoes || ''); return m ? Number(m[1]) : null; };
  const grupos = { atrasados: [], hoje: [], proximos: [] };
  for (const l of leads) {
    const item = { ...l, nota: nota(l), cad: cadencia(l), prox: proximaDoLead(l, hoje), tipo: tipoFollowUp(l) };
    grupos[item.prox.atrasado ? 'atrasados' : item.prox.hoje ? 'hoje' : 'proximos'].push(item);
  }
  return { grupos, total: leads.length };
}

// RN-13 a RN-14a
const motivosAtivos = () => db.prepare('SELECT id, nome FROM motivos_desqualificacao WHERE ativo = 1 ORDER BY nome').all();

function desqualificar(lead, uid, { motivos, outro, semDinheiro }) {
  const validos = new Map(motivosAtivos().map((m) => [String(m.id), m.nome]));
  const nomes = [].concat(motivos || []).map(String).filter((id) => validos.has(id)).map((id) => validos.get(id));
  const outroTxt = String(outro || '').trim().slice(0, 120);
  if (outroTxt) nomes.push(outroTxt);
  if (!nomes.length && semDinheiro) {
    // "Sem dinheiro para pagar" não desqualifica: o cliente quer negociar → follow-up
    const t = agora();
    const data = somarDias(t, DIAS_SEM_DINHEIRO);
    db.prepare(`UPDATE leads SET status = CASE WHEN status IN ('novo','validado') THEN 'em_contato' ELSE status END,
      responsavel_id = COALESCE(responsavel_id, ?), proxima_tentativa_em = ?,
      observacoes = COALESCE(observacoes || char(10), '') || ?, atualizado_em = ? WHERE id = ?`)
      .run(uid, data, `${SEM_DINHEIRO} agora, quer negociar (follow-up em ${data.split('-').reverse().join('/')})`, t, lead.id);
    return { ok: true, msg: `"${SEM_DINHEIRO}" não desqualifica: o lead fica em follow-up para ${data.split('-').reverse().join('/')}.` };
  }
  if (!nomes.length) return { ok: false, erro: 'Marque ao menos um motivo para desqualificar.' };
  const motivo = ('Desqualificado: ' + nomes.join(', ')).slice(0, 200);
  db.prepare(`UPDATE leads SET status = 'perdido', motivo_perda = ?, reciclar_em = NULL, proxima_tentativa_em = NULL,
    atualizado_em = datetime('now','localtime') WHERE id = ?`).run(motivo, lead.id);
  return { ok: true, msg: `Lead desqualificado (${nomes.join(', ')}) e arquivado.` };
}

// A fila do vendedor, na ordem de trabalho: atrasados e de hoje, depois os nunca tentados
// (maior nota primeiro), depois os agendados para frente.
function filaDe(uid) {
  const hoje = db.prepare("SELECT date('now','localtime') AS d").get().d;
  const leads = db.prepare(`SELECT * FROM leads WHERE responsavel_id = ? AND status IN ${EM_ATIVOS}`).all(uid);
  const nota = (l) => { const m = /^Nota: (\d+)/m.exec(l.observacoes || ''); return m ? Number(m[1]) : null; };
  const grupos = { hoje: [], novos: [], depois: [] };
  for (const l of leads) {
    const item = { ...l, nota: nota(l), cad: cadencia(l), etapa: etapaDe(l) };
    const prox = l.proxima_tentativa_em ? l.proxima_tentativa_em.slice(0, 10) : null;
    item.atrasado = !!prox && prox < hoje;
    if (prox && prox <= hoje) grupos.hoje.push(item);
    else if (!l.ultima_tentativa_em || l.ultima_tentativa_em < (l.carregado_em || '')) grupos.novos.push(item);
    else grupos.depois.push(item);
  }
  grupos.hoje.sort((a, b) => a.proxima_tentativa_em.localeCompare(b.proxima_tentativa_em));
  grupos.novos.sort((a, b) => (b.nota ?? -1) - (a.nota ?? -1) || a.id - b.id);
  grupos.depois.sort((a, b) => String(a.proxima_tentativa_em || '9').localeCompare(String(b.proxima_tentativa_em || '9')));
  return { hoje, grupos, total: leads.length };
}

// RN-33: visão do gestor
function resumoEquipe() {
  const usuarios = db.prepare("SELECT id, nome FROM usuarios WHERE ativo = 1 AND nivel != 'leitura' ORDER BY nome").all();
  return usuarios.map((u) => {
    const ult = ultimaCarga(u.id);
    const r = db.prepare(`SELECT COUNT(*) AS ativos,
      SUM(proxima_tentativa_em IS NOT NULL AND date(proxima_tentativa_em) <= date('now','localtime')) AS paraHoje
      FROM leads WHERE responsavel_id = ? AND status IN ${EM_ATIVOS}`).get(u.id);
    const tent = db.prepare(`SELECT COUNT(*) AS n FROM tentativas_contato WHERE usuario_id = ? AND date(criado_em) = date('now','localtime')`).get(u.id).n;
    return { ...u, ativos: r.ativos, paraHoje: r.paraHoje || 0, tentativasHoje: tent, ultimaCarga: ult };
  });
}

// RN-06: cada lote com tratados, não tratados e perdidos
function resumoLotes(limite = 10) {
  return db.prepare(`
    SELECT lt.*, u.nome AS quem,
      (SELECT COUNT(*) FROM leads l WHERE l.lote_id = lt.id) AS leads,
      (SELECT COUNT(*) FROM leads l WHERE l.lote_id = lt.id AND l.status = 'perdido') AS perdidos,
      (SELECT COUNT(*) FROM leads l WHERE l.lote_id = lt.id AND l.status != 'perdido'
         AND (l.ultima_tentativa_em IS NOT NULL OR l.status IN ('em_contato','proposta','ganho'))) AS tratados
    FROM lotes_importacao lt LEFT JOIN usuarios u ON u.id = lt.usuario_id
    ORDER BY lt.id DESC LIMIT ?
  `).all(limite).map((l) => ({ ...l, naoTratados: l.leads - l.perdidos - l.tratados }));
}

function opcoesFiltro() {
  const w = whereBase();
  const distintos = (campo) => db.prepare(`SELECT ${campo} AS v, COUNT(*) AS n FROM leads WHERE ${w.sql} AND ${campo} IS NOT NULL AND ${campo} != ''
    GROUP BY ${campo} COLLATE NOCASE ORDER BY n DESC, v LIMIT 60`).all();
  return { segmento: distintos('segmento'), cidade: distintos('cidade'), estado: distintos('estado') };
}

function historico(leadId) {
  return db.prepare(`SELECT t.*, u.nome AS quem FROM tentativas_contato t LEFT JOIN usuarios u ON u.id = t.usuario_id
    WHERE t.lead_id = ? ORDER BY t.id DESC LIMIT 50`).all(leadId);
}

// Contato validado/recusado pelo WhatsApp também é uma tentativa (conta para liberar a próxima carga)
function anotarTentativa(leadId, uid, canal, resultado, observacao) {
  const t = agora();
  db.prepare('INSERT INTO tentativas_contato (lead_id, usuario_id, canal, resultado, observacao, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
    .run(leadId, uid, canal, resultado, observacao || null, t);
  db.prepare('UPDATE leads SET ultima_tentativa_em = ?, cadencia_inicio = COALESCE(cadencia_inicio, ?), responsavel_id = COALESCE(responsavel_id, ?) WHERE id = ?')
    .run(t, t, uid, leadId);
}

// ---- Reunião (RN-22 a RN-25) ----
const DURACOES = [30, 45, 60, 90];
const reunioesDoLead = (leadId) => db.prepare(`SELECT r.*, u.nome AS quem FROM reunioes_lead r LEFT JOIN usuarios u ON u.id = r.usuario_id
  WHERE r.lead_id = ? ORDER BY r.data DESC, r.horario DESC`).all(leadId);
const noShows = (leadId) => db.prepare("SELECT COUNT(*) AS n FROM reunioes_lead WHERE lead_id = ? AND status = 'no_show'").get(leadId).n;
const linkValido = (v) => { const s = String(v || '').trim(); return /^https:\/\/[^\s<>"]+$/.test(s) ? s.slice(0, 300) : null; };

// Conflito com outra reunião do mesmo vendedor (de lead ou de cliente) no mesmo horário
function conflito(uid, data, hora, duracao, ignorarId) {
  const min = (h) => { const [a, b] = String(h || '').split(':').map(Number); return a * 60 + (b || 0); };
  const ini = min(hora), fim = ini + duracao;
  const outras = [
    ...db.prepare("SELECT id, horario, duracao_min FROM reunioes_lead WHERE usuario_id = ? AND data = ? AND status = 'agendada' AND id != ?").all(uid, data, ignorarId || 0),
    ...db.prepare("SELECT 0 AS id, horario, COALESCE(duracao_min, 60) AS duracao_min FROM reunioes WHERE usuario_id = ? AND data = ? AND status = 'agendado'").all(uid, data)
  ].filter((r) => r.horario);
  return outras.find((r) => min(r.horario) < fim && ini < min(r.horario) + r.duracao_min) || null;
}

function agendarReuniao(lead, uid, { data, hora, duracao, link, observacao }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || '')) || !/^\d{2}:\d{2}$/.test(String(hora || ''))) return { ok: false, erro: 'Informe o dia e a hora da reunião.' };
  const dur = DURACOES.includes(Number(duracao)) ? Number(duracao) : 60;
  const choque = conflito(uid, data, hora, dur);
  db.prepare(`INSERT INTO reunioes_lead (lead_id, usuario_id, data, horario, duracao_min, link, observacao) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(lead.id, uid, data, hora, dur, linkValido(link), observacao || null);
  db.prepare(`UPDATE leads SET status = 'proposta', motivo_perda = NULL, reciclar_em = NULL, proxima_tentativa_em = ?,
    responsavel_id = COALESCE(responsavel_id, ?), atualizado_em = datetime('now','localtime')
    WHERE id = ? AND status IN ${EM_ATIVOS}`).run(`${data} ${hora}`, uid, lead.id);
  const quando = `${data.split('-').reverse().join('/')} às ${hora}`;
  return { ok: true, msg: `Reunião agendada para ${quando}. Envie o convite pelo Google Agenda (botão na ficha).` + (choque ? ` Atenção: você já tem outra reunião às ${choque.horario} nesse dia.` : '') };
}

// Convite do Google Agenda já preenchido (o vendedor só adiciona o Meet e os convidados)
function linkGoogleAgenda(lead, r) {
  const [a, m, d] = r.data.split('-'); const [h, mi] = (r.horario || '09:00').split(':').map(Number);
  const ini = new Date(Date.UTC(+a, +m - 1, +d, h, mi));
  const fim = new Date(ini.getTime() + r.duracao_min * 60000);
  const f = (x) => x.toISOString().slice(0, 19).replace(/[-:]/g, '');
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: `Reunião OWLIN · ${lead.empresa || lead.nome || 'lead'}`,
    dates: `${f(ini)}/${f(fim)}`,
    ctz: 'America/Sao_Paulo',
    details: ['Reunião de apresentação da OWLIN.', r.link ? `Link: ${r.link}` : 'Adicione a videoconferência do Google Meet antes de salvar.'].join('\n')
  });
  if (lead.email) p.set('add', lead.email);
  return 'https://calendar.google.com/calendar/render?' + p.toString();
}

// Show é venda (RN-24) → vira cliente com o dossiê; no-show conta e pede reagendamento (RN-25)
function marcarReuniao(reuniao, lead, uid, acao, { promessas } = {}) {
  if (reuniao.status !== 'agendada') return { ok: false, erro: 'Esta reunião já foi encerrada.' };
  if (acao === 'cancelar') {
    db.prepare("UPDATE reunioes_lead SET status = 'cancelada', atualizado_em = datetime('now','localtime') WHERE id = ?").run(reuniao.id);
    return { ok: true, msg: 'Reunião cancelada.' };
  }
  if (acao === 'no_show') {
    db.prepare("UPDATE reunioes_lead SET status = 'no_show', atualizado_em = datetime('now','localtime') WHERE id = ?").run(reuniao.id);
    db.prepare("UPDATE leads SET proxima_tentativa_em = date('now','localtime'), atualizado_em = datetime('now','localtime') WHERE id = ?").run(lead.id);
    const n = noShows(lead.id);
    return { ok: true, msg: `No-show registrado (${n}º deste lead). Remarque: não há limite de reagendamentos.` };
  }
  if (acao === 'show') {
    db.prepare("UPDATE reunioes_lead SET status = 'show', observacao = COALESCE(?, observacao), atualizado_em = datetime('now','localtime') WHERE id = ?")
      .run(String(promessas || '').trim().slice(0, 2000) || null, reuniao.id);
    const c = converterEmCliente(lead, uid, { promessas });
    return { ok: true, msg: 'Show é venda! Lead convertido em cliente, com o dossiê de venda. Complete o cadastro (contrato, vencimento).', clienteId: c.clienteId };
  }
  return { ok: false, erro: 'Ação inválida.' };
}

// ---- Conversão com dossiê (RN-26, RN-27) ----
function linhaObs(obs, rotulo) { const m = new RegExp('^' + rotulo + ': (.+)$', 'mi').exec(obs || ''); return m ? m[1].trim() : null; }

function dossie(lead, promessas) {
  let validacao = null, produtos = [];
  try { validacao = lead.validacao ? JSON.parse(lead.validacao) : null; } catch {}
  try { produtos = lead.produtos_sugeridos ? JSON.parse(lead.produtos_sugeridos) : []; } catch {}
  const { ROTULOS_CHECKS } = require('./validador-site');
  const falhas = validacao && validacao.checks ? Object.entries(validacao.checks).filter(([, c]) => c.ok === false).map(([k]) => ROTULOS_CHECKS[k] || k) : [];
  const vendedor = lead.responsavel_id ? (db.prepare('SELECT nome FROM usuarios WHERE id = ?').get(lead.responsavel_id) || {}).nome : null;
  const tent = db.prepare('SELECT COUNT(*) AS n FROM tentativas_contato WHERE lead_id = ?').get(lead.id).n;
  const linhas = [
    '— Dossiê de venda —',
    vendedor && `Vendedor: ${vendedor}`,
    lead.origem && `Origem: ${lead.origem}`,
    linhaObs(lead.observacoes, 'Nota') && `Nota da pesquisa: ${linhaObs(lead.observacoes, 'Nota')}`,
    `Contatos: ${[lead.nome, lead.whatsapp && 'WhatsApp ' + lead.whatsapp, lead.telefone, lead.email].filter(Boolean).join(' · ') || '—'}`,
    linhaObs(lead.observacoes, 'Sócios') && `Sócios: ${linhaObs(lead.observacoes, 'Sócios')}`,
    [lead.instagram, lead.facebook, lead.linkedin].some(Boolean) && `Redes: ${[lead.instagram, lead.facebook, lead.linkedin].filter(Boolean).join(' · ')}`,
    falhas.length && `Dores (validação do site): ${falhas.join(', ')}`,
    produtos.length && `Produtos indicados: ${produtos.map((p) => p.produto).join(', ')}`,
    linhaObs(lead.observacoes, 'Problemas') && `Problemas da pesquisa: ${linhaObs(lead.observacoes, 'Problemas')}`,
    `Tentativas até a venda: ${tent}${noShows(lead.id) ? ` · no-shows: ${noShows(lead.id)}` : ''}`,
    `Promessas feitas: ${String(promessas || '').trim() || '(não registradas)'}`
  ];
  return linhas.filter(Boolean).join('\n');
}

function converterEmCliente(lead, uid, { promessas } = {}) {
  if (lead.cliente_id) return { clienteId: lead.cliente_id, jaEra: true };
  const vendedor = lead.responsavel_id ? (db.prepare('SELECT nome FROM usuarios WHERE id = ?').get(lead.responsavel_id) || {}).nome : null;
  const cnpj = lead.cnpj || linhaObs(lead.observacoes, 'CNPJ');
  const razao = linhaObs(lead.observacoes, 'Razão social');
  const texto = dossie(lead, promessas);
  const r = db.prepare(`
    INSERT INTO clientes (nome, razao_social, cnpj, contato_nome, telefone, email, site, segmento, cidade, estado, observacoes, vendedor)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(lead.empresa || lead.nome, razao, cnpj, lead.nome, lead.whatsapp || lead.telefone, lead.email, lead.site, lead.segmento,
    lead.cidade, lead.estado, texto, vendedor);
  const hoje = db.prepare("SELECT date('now','localtime') AS d").get().d;
  db.prepare("INSERT INTO interacoes (cliente_id, usuario_id, data, tipo, titulo, conteudo) VALUES (?, ?, ?, 'reuniao', ?, ?)")
    .run(r.lastInsertRowid, uid, hoje, 'Venda fechada (handoff do comercial)', texto);
  db.prepare("UPDATE leads SET cliente_id = ?, status = 'ganho', motivo_perda = NULL, proxima_tentativa_em = NULL, atualizado_em = datetime('now','localtime') WHERE id = ?")
    .run(r.lastInsertRowid, lead.id);
  return { clienteId: r.lastInsertRowid };
}

// ---- RN-06: retrabalhar um lote ----
// Volta para a base o que do lote ficou parado na fila de alguém (sem nenhuma tentativa) e os perdidos
// que ainda podem ser trabalhados (reciclagem e desqualificação). Não mexe em perda definitiva,
// número inexistente, nem em lead que virou cliente ou está em conversa.
const PERDA_SEM_VOLTA = "(COALESCE(motivo_perda, '') LIKE 'Perda definitiva%' OR COALESCE(motivo_perda, '') = 'Número inexistente')";
function retrabalharLote(loteId) {
  const parados = db.prepare(`UPDATE leads SET responsavel_id = NULL, carga_id = NULL, carregado_em = NULL, proxima_tentativa_em = NULL,
      atualizado_em = datetime('now','localtime')
    WHERE lote_id = ? AND status IN ('novo','validado') AND responsavel_id IS NOT NULL
      AND (ultima_tentativa_em IS NULL OR ultima_tentativa_em < COALESCE(carregado_em, ''))`).run(loteId).changes;
  const perdidos = db.prepare(`UPDATE leads SET status = 'novo', motivo_perda = NULL, reciclar_em = NULL, responsavel_id = NULL,
      carga_id = NULL, carregado_em = NULL, cadencia_inicio = NULL, proxima_tentativa_em = NULL, atualizado_em = datetime('now','localtime')
    WHERE lote_id = ? AND status = 'perdido' AND cliente_id IS NULL AND NOT ${PERDA_SEM_VOLTA}`).run(loteId).changes;
  return { parados, perdidos };
}

// ---- RN-21: retorno sem dono ----
// Retorno/tentativa vencida há 2 dias ou mais, ou de quem foi desativado: o gestor redistribui.
function retornosSemDono() {
  return db.prepare(`
    SELECT l.id, l.empresa, l.nome, l.proxima_tentativa_em, l.status, u.nome AS responsavel, u.ativo AS responsavelAtivo
    FROM leads l JOIN usuarios u ON u.id = l.responsavel_id
    WHERE l.status IN ${EM_ATIVOS} AND l.proxima_tentativa_em IS NOT NULL
      AND (u.ativo = 0 OR date(l.proxima_tentativa_em) <= date('now','localtime','-2 days'))
    ORDER BY l.proxima_tentativa_em LIMIT 100
  `).all();
}

function redistribuir(leadId, paraUid) {
  if (paraUid) {
    const u = db.prepare("SELECT id FROM usuarios WHERE id = ? AND ativo = 1 AND nivel != 'leitura'").get(paraUid);
    if (!u) return { ok: false, erro: 'Escolha uma pessoa ativa da equipe.' };
  }
  db.prepare(`UPDATE leads SET responsavel_id = ?, carga_id = NULL, carregado_em = CASE WHEN ? IS NULL THEN NULL ELSE datetime('now','localtime') END,
    atualizado_em = datetime('now','localtime') WHERE id = ?`).run(paraUid || null, paraUid || null, leadId);
  return { ok: true };
}

let relogio = null;
function iniciarRelogio() {
  if (relogio) return;
  aplicarRegras();
  relogio = setInterval(() => { try { aplicarRegras(); } catch (e) { console.error('Regras da fila:', e); } }, 3600 * 1000);
  relogio.unref();
}

module.exports = {
  EM_FOLLOW_UP, ETAPA_SQL, ETAPAS, etapaDe, proximaDoLead, tipoFollowUp, passosCadencia, diaCadencia, followUps,
  CARGA, MAX_ATIVOS, DIAS_SEM_TABULAR, TENTATIVAS_CICLO, MESES_RECICLAGEM, CADENCIA, CANAIS, RESULTADOS, SEM_DINHEIRO,
  aplicarRegras, ativosDe, ultimaCarga, bloqueioCarga, pedirCarga, pegarLead, naBase, cadencia, registrarTentativa,
  motivosAtivos, desqualificar, retrabalharLote, retornosSemDono, redistribuir, DURACOES, reunioesDoLead, noShows, agendarReuniao, linkGoogleAgenda, marcarReuniao, converterEmCliente, dossie, conflito, filaDe, resumoEquipe, resumoLotes, opcoesFiltro, historico, anotarTentativa, iniciarRelogio
};
