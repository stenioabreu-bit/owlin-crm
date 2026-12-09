// Apresentação montada a partir de um lead do funil: marca na página 2 os problemas que a
// Pesquisa de Leads e a validação do site comprovaram, escolhe os serviços e preenche as páginas
// 3, 4, 7, 9 e 10 com os textos prontos da biblioteca.
//
// ATENÇÃO: as funções montar* abaixo espelham as de publico/app.js (montarVazamentos, montarCusto,
// montarProva, montarPlano, montarEntrega e marcarProblema). Mudou lá, mude aqui também.
const { preencher } = require('./motor');

const PESO = { critico: 0, atencao: 1, ok: 2 };
const pior = (a, b) => ((PESO[a] ?? 1) <= (PESO[b] ?? 1) ? a : b);
const semRepetir = (arr, chave = (x) => x) => arr.filter((x, i) => arr.findIndex((y) => chave(y) === chave(x)) === i);
function intercalar(listas, max) {
  const out = []; const fila = listas.map((l) => [...l]);
  while (out.length < max && fila.some((l) => l.length)) for (const l of fila) { if (l.length && out.length < max) { const x = l.shift(); if (!out.includes(x)) out.push(x); } }
  return out;
}
const linhaObs = (obs, campo) => (new RegExp(`^${campo}: (.+)$`, 'm').exec(obs || '') || [])[1]?.trim() || '';

// ---------- O que o lead comprova ----------
// Só problemas com evidência: os de Google/Maps, Meu Negócio e Instagram dependem de olhar na mão.
function problemasDoLead(lead, validacao) {
  const obs = lead.observacoes || '';
  const codigos = new Set(linhaObs(obs, 'Problemas').split(';').map((s) => s.trim()).filter(Boolean));
  const ck = (validacao && validacao.checks) || {};
  const falhou = (k) => ck[k] && ck[k].ok === false;
  const ct = validacao && validacao.contatos;
  const ids = [];
  if (!String(lead.site || '').trim() || codigos.has('sem_site') || falhou('existe')) return ['sem-site'];
  if (codigos.has('sem_contato') || /nenhum botão/i.test(linhaObs(obs, 'Contato no site'))
    || (ct && !ct.whatsapp.length && !ct.telefones.length && !ct.emails.length)) ids.push('sem-whatsapp');
  if (/p[áa]gina [úu]nica/i.test(linhaObs(obs, 'Tipo de site'))) ids.push('pagina-unica');
  if (codigos.has('lento')) ids.push('lento');
  if (codigos.has('sem_title') || codigos.has('sem_description') || falhou('titulo') || falhou('meta_description')) ids.push('titulos');
  // "sem pixel nem medição": só quando também não há GTM (o pixel pode vir pelo GTM)
  const semPixel = codigos.has('sem_pixel_meta') || falhou('pixel_meta');
  const semGtm = codigos.has('sem_gtm') || falhou('analytics');
  if (semPixel && semGtm) ids.push('sem-pixel');
  return ids;
}

// Os problemas acima como estão na biblioteca: [{ canal, p }] (ignora o que a biblioteca não tiver)
function problemasNaBiblioteca(ids, bib) {
  const out = [];
  for (const id of ids) {
    for (const canal of bib.diagnostico?.canais ?? []) {
      const p = (canal.problemas ?? []).find((x) => x.id === id);
      if (p) { out.push({ canal, p }); break; }
    }
  }
  return out;
}

// ---------- Montagem (espelho de publico/app.js) ----------
function montador(ap, bib) {
  const tx = (t) => preencher(t, ap);
  const escolhidos = () => (ap.operacao ?? []).map((o) => o.servico);
  const ordemServicos = () => {
    const e = escolhidos();
    return (bib.servicos.servicos ?? []).filter((s) => e.includes(s.id)).sort((a, b) => (b.foco ? 1 : 0) - (a.foco ? 1 : 0)).map((s) => s.id);
  };
  const problemasMarcados = () => {
    const m = ap.diagnostico?.marcados ?? [];
    const out = [];
    for (const c of bib.diagnostico?.canais ?? []) for (const p of c.problemas ?? []) if (m.includes(c.nome + ':' + p.id)) out.push({ canal: c, p });
    return out;
  };
  const ordenarProblemas = (lista) => {
    const ord = ordemServicos();
    const pos = (x) => { const i = ord.indexOf(x.p.servico); return i < 0 ? 99 : i; };
    return [...lista].sort((a, b) => (PESO[a.p.situacao] - PESO[b.p.situacao]) || (pos(a) - pos(b)));
  };

  return {
    marcar(lista) {
      ap.diagnostico ??= {};
      if (!Array.isArray(ap.diagnostico.itens)) ap.diagnostico.itens = [];
      ap.diagnostico.marcados ??= [];
      const ordem = (bib.servicos.servicos ?? []).map((x) => x.id);
      if (!Array.isArray(ap.operacao)) ap.operacao = [];
      for (const { canal, p } of lista) {
        const chave = canal.nome + ':' + p.id, texto = tx(p.texto);
        let card = ap.diagnostico.itens.find((c) => c.canal === canal.nome);
        if (!card) {
          if (ap.diagnostico.itens.length >= 6) continue;
          card = { canal: canal.nome, situacao: p.situacao, achado: '' };
          ap.diagnostico.itens.push(card);
        } else card.situacao = pior(card.situacao, p.situacao);
        if (!(card.achado ?? '').includes(texto)) card.achado = [card.achado?.trim(), texto].filter(Boolean).join(' ');
        if (!ap.diagnostico.marcados.includes(chave)) ap.diagnostico.marcados.push(chave);
        if (p.servico && ordem.includes(p.servico) && !ap.operacao.some((o) => o.servico === p.servico)) {
          ap.operacao.push({ servico: p.servico, resultado: '' });
        }
      }
      ap.operacao.sort((a, b) => ordem.indexOf(a.servico) - ordem.indexOf(b.servico));
    },
    vazamentos() {
      const d = bib.diagnostico ?? {};
      const esp = ordenarProblemas(problemasMarcados()).filter((x) => x.p.vazamento).map((x) => ({ titulo: tx(x.p.vazamento.titulo), texto: tx(x.p.vazamento.texto) }));
      const gerais = (d.vazamentos_gerais ?? []).map((g) => ({ titulo: tx(g.titulo), texto: tx(g.texto), geral: true }));
      const s = semRepetir([...esp, ...gerais], (x) => x.titulo);
      let pick = s.filter((x) => !x.geral).slice(0, 5);
      if (pick.length < 3) pick = pick.concat(s.filter((x) => x.geral).slice(0, 3 - pick.length));
      ap.vazamentos = pick.map(({ titulo, texto }) => ({ titulo, texto }));
    },
    custo() {
      const d = bib.diagnostico ?? {};
      const ord = ordenarProblemas(problemasMarcados());
      const canal = ord[0]?.canal.nome;
      const fr = (d.custo_frases ?? []).find((f) => canal && (f.canais ?? []).includes(canal)) ?? (d.custo_frases ?? []).find((f) => !(f.canais ?? []).length);
      const pontos = semRepetir([...ord.map((x) => tx(x.p.custo)).filter(Boolean).slice(0, 3), ...(d.custo_gerais ?? []).map(tx)]).slice(0, 4);
      ap.custo = { frase: tx(fr?.frase ?? ''), pontos };
    },
    prova() {
      const e = escolhidos();
      const ops = (bib.prova?.opcoes ?? []).filter((o) => !(o.servicos ?? []).length || o.servicos.some((s) => e.includes(s)));
      const especificas = ordemServicos().flatMap((id) => ops.filter((o) => (o.servicos ?? []).includes(id)));
      const todas = semRepetir([...especificas, ...ops.filter((o) => !(o.servicos ?? []).length)], (o) => o.titulo);
      const umPorServico = ordemServicos().map((id) => todas.find((o) => (o.servicos ?? []).includes(id))).filter(Boolean);
      const pick = semRepetir([...umPorServico, ...todas.filter((o) => !(o.servicos ?? []).length)], (o) => o.titulo).slice(0, 3);
      ap.prova ??= {};
      ap.prova.alternativa = pick.map((o) => ({ titulo: tx(o.titulo), texto: tx(o.texto) }));
    },
    plano() {
      const FASES = ['d30', 'd60', 'd90'];
      const et = bib.etapas ?? {}, e = et.servicos ?? {};
      const candidatos = (i) => {
        const porServico = ordemServicos().map((id) => ({ id, itens: (e[id]?.[FASES[i]] ?? []).map(tx) }));
        const comum = (et.comum?.[FASES[i]] ?? []).map(tx);
        return porServico.length && comum.length ? [{ id: 'geral', itens: comum }, ...porServico] : porServico;
      };
      const subs = et.subtitulos ?? [];
      ap.plano = [0, 1, 2].map((i) => ({
        periodo: ap.plano?.[i]?.periodo || `${(i + 1) * 30} dias`,
        subtitulo: subs[i] ?? '',
        itens: intercalar(candidatos(i).map((c) => c.itens), 5)
      }));
    },
    entrega() {
      const e = bib.escopos?.servicos ?? {};
      const plano = ap.entrega?.plano_trafego || 'essencial';
      const c = ordemServicos().map((id) => {
        const b = e[id] ?? {}, p = id === 'trafego' ? (b.planos?.[plano] ?? {}) : {};
        return {
          itens: [...(p.itens ?? []), ...(b.itens ?? [])].map(tx),
          como_funciona: [...(p.como_funciona ?? []), ...(b.como_funciona ?? [])].map(tx),
          nao_incluso: (b.nao_incluso ?? []).filter((x) => !(x?.exceto && escolhidos().includes(x.exceto))).map((x) => tx(x?.texto ?? x))
        };
      });
      ap.entrega ??= {};
      ap.entrega.itens = intercalar(c.map((x) => x.itens), 9);
      ap.entrega.como_funciona = intercalar(c.map((x) => x.como_funciona), 4);
      ap.entrega.nao_incluso = intercalar(c.map((x) => x.nao_incluso), 4);
    },
    temProblemas: () => problemasMarcados().length > 0,
    temServicos: () => escolhidos().length > 0
  };
}

// Preenche uma apresentação nova com o que o lead comprova. Devolve os rótulos dos problemas marcados.
function preencherComLead(ap, bib, lead, validacao) {
  const lista = problemasNaBiblioteca(problemasDoLead(lead, validacao), bib);
  const m = montador(ap, bib);
  m.marcar(lista);
  if (m.temProblemas()) { m.vazamentos(); m.custo(); }
  m.prova();
  if (m.temServicos()) { m.plano(); m.entrega(); }
  return lista.map((x) => x.p.rotulo);
}

module.exports = { problemasDoLead, problemasNaBiblioteca, preencherComLead };
