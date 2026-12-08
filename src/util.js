// Converte valor monetário digitado ("1.500,00", "1500,50", "1500.50") em número.
function parseMoeda(texto) {
  const s = String(texto || '').trim().replace(/^R\$\s*/i, '');
  if (!s) return null;
  // Com vírgula: formato brasileiro — pontos são milhar, vírgula é decimal.
  const normalizado = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : null;
}

// Tentativas de contato sem resposta consecutivas desde o último contato realizado.
function tentativasSemRetorno(db, clienteId) {
  const linhas = db.prepare(
    'SELECT resultado FROM interacoes WHERE cliente_id = ? ORDER BY data DESC, id DESC'
  ).all(clienteId);
  let n = 0;
  for (const l of linhas) {
    if (l.resultado === 'sem_resposta') n++;
    else break;
  }
  return n;
}

// Health Score: pesos (financeiro 15, ticket 15,
// resultado 25, engajamento 15, reclamação 30 — total 100).
// Faixas: saudável >= 75, atenção 60–74, risco < 60.
const PONTOS_HS = {
  financeiro: { em_dia: 15, inadimplente: 0 },
  ticket: { alto: 15, medio: 8, baixo: 0 },
  resultado: { bom: 25, medio: 13, ruim: 0 },
  engajamento: { alto: 15, baixo: 0 },
  reclamacao: { elogio: 30, neutro: 15, uma_reclamacao: 8, duas_ou_mais: 0 }
};

function calcularHealthScore(h) {
  if (!h) return { score: null, status: 'sem_avaliacao' };
  const criterios = ['financeiro', 'ticket', 'resultado', 'engajamento', 'reclamacao'];
  if (criterios.some((c) => !h[c])) return { score: null, status: 'sem_avaliacao' };
  const score = criterios.reduce((soma, c) => soma + PONTOS_HS[c][h[c]], 0);
  const status = score >= 75 ? 'saudavel' : score >= 60 ? 'atencao' : 'risco';
  return { score, status };
}

module.exports = { parseMoeda, tentativasSemRetorno, calcularHealthScore, PONTOS_HS };
