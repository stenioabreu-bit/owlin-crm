// Motor das apresentações de prospecção OWLIN (PDF Builder do CRM).
// Monta o HTML das 12 páginas a partir dos dados de uma empresa + biblioteca,
// confere as travas e gera o PDF. Veio do app "OWLIN Apresentações".
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const yaml = require("js-yaml");
const { chromium } = require("playwright");

// Pasta dos dados (biblioteca + empresas): <dados do CRM>/apresentacoes. Definida por configurar().
const P = { DADOS: "", BIB: "", EMPRESAS: "" };
function configurar(dirDados) {
  P.DADOS = path.resolve(dirDados);
  P.BIB = path.join(P.DADOS, "biblioteca");
  P.EMPRESAS = path.join(P.DADOS, "empresas");
  fs.mkdirSync(P.BIB, { recursive: true });
  fs.mkdirSync(P.EMPRESAS, { recursive: true });
}

const lerYaml = (arq) => (fs.existsSync(arq) ? yaml.load(fs.readFileSync(arq, "utf8")) ?? {} : {});
const salvarYaml = (arq, dados, cabecalho = "") =>
  fs.writeFileSync(arq, cabecalho + yaml.dump(dados, { lineWidth: 120, noRefs: true }), "utf8");

// Tudo o que é fixo da OWLIN.
function lerBiblioteca() {
  const casesDir = path.join(P.BIB, "cases");
  const cases = fs.existsSync(casesDir)
    ? fs.readdirSync(casesDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
        .map((d) => ({ id: d.name, ...lerYaml(path.join(casesDir, d.name, "case.yml")) }))
    : [];
  return {
    owlin: lerYaml(path.join(P.BIB, "owlin.yml")),
    equipe: lerYaml(path.join(P.BIB, "equipe.yml")).pessoas ?? [],
    metodo: lerYaml(path.join(P.BIB, "metodo.yml")),
    servicos: lerYaml(path.join(P.BIB, "servicos.yml")),
    titulos: lerYaml(path.join(P.BIB, "titulos.yml")),
    diagnostico: lerYaml(path.join(P.BIB, "diagnostico.yml")),
    etapas: lerYaml(path.join(P.BIB, "etapas.yml")),
    escopos: lerYaml(path.join(P.BIB, "escopos.yml")),
    prova: lerYaml(path.join(P.BIB, "prova.yml")),
    cases,
  };
}

// Troca {empresa}, {busca} e {em_cidade} pelos dados da empresa (igual ao app).
function preencher(texto, ap) {
  const nome = ap?.empresa?.nome?.trim() || "empresa";
  const cidade = ap?.empresa?.cidade?.trim();
  const seg = ap?.empresa?.segmento?.trim().toLowerCase();
  const busca = seg && cidade ? `"${seg} em ${cidade}"` : seg ? `"${seg}"` : "o serviço de vocês";
  return String(texto ?? "").replace(/\{empresa\}/g, nome).replace(/\{busca\}/g, busca).replace(/\{em_cidade\}/g, cidade ? `em ${cidade}` : "na região");
}

// Textos prontos ainda não aprovados pelo Gustavo ("revisar: true"), por serviço.
function textosParaRevisar(bib, ap) {
  const nomeServ = (id) => (bib.servicos.servicos ?? []).find((s) => s.id === id)?.nome ?? id;
  const grupos = [];
  const juntar = (v, out = []) => { varrer(v, (s) => { if (s.trim().length > 12) out.push(s); }); return out; };
  for (const [arq, dados] of [["etapas.yml", bib.etapas], ["escopos.yml", bib.escopos]]) {
    for (const [id, bloco] of Object.entries(dados?.servicos ?? {})) {
      if (bloco?.revisar) grupos.push({ rotulo: `${nomeServ(id)} (biblioteca/${arq})`, textos: juntar(bloco) });
    }
  }
  for (const o of bib.prova?.opcoes ?? []) {
    if (o.revisar) grupos.push({ rotulo: `"${o.titulo}" (biblioteca/prova.yml)`, textos: [o.titulo, o.texto] });
  }
  return grupos.map((g) => ({ ...g, textos: g.textos.map((t) => preencher(t, ap)) }));
}

// ---------- Travas: o que impede o PDF final ----------
const TAGS = /\[(NÃO SEI|NAO SEI|ESTIMATIVA|FATO)\]/i;
function varrer(valor, fn) {
  if (typeof valor === "string") fn(valor);
  else if (Array.isArray(valor)) valor.forEach((v) => varrer(v, fn));
  else if (valor && typeof valor === "object") Object.values(valor).forEach((v) => varrer(v, fn));
}
const trecho = (s) => `"${s.length > 60 ? s.slice(0, 60) + "…" : s}"`;

function conferir(ap, bib) {
  const problemas = [];
  varrer(ap, (s) => {
    if (TAGS.test(s)) problemas.push(`Tem a etiqueta ${s.match(TAGS)[0]} no texto ${trecho(s)}. Confirme o dado ou tire a frase.`);
    // Regra do Gustavo (08/12/2026): a apresentação NÃO mostra preço. O investimento vai só na reunião.
    if (/R\$\s*\d/.test(s)) problemas.push(`Tem preço (R$) no texto ${trecho(s)}. A apresentação não mostra preço.`);
  });
  if (ap.investimento) problemas.push('Bloco antigo "investimento" encontrado: use "O que vocês recebem" (sem preço).');
  varrer(bib.owlin.contato, (s) => { if (TAGS.test(s)) problemas.push("Contatos da OWLIN incompletos (aba Biblioteca)."); });
  if (!bib.metodo.revisado) problemas.push("Os textos do Método OWLIN ainda não foram revisados.");
  if (!bib.servicos.revisado) problemas.push("Os textos dos serviços ainda não foram revisados.");
  if (!ap.empresa?.nome) problemas.push("Falta o nome da empresa.");
  if (!ap.capa?.promessa) problemas.push("Falta a promessa da capa.");
  if (!(ap.equipe ?? []).length) problemas.push("Falta escolher quem da equipe está no projeto.");
  if ((ap.proximo_passo?.horarios ?? []).filter(Boolean).length < 2) problemas.push("Faltam os dois horários da reunião.");
  const cartoes = ap.diagnostico?.itens ?? [];
  if (!cartoes.some((c) => c?.achado?.trim())) problemas.push("O diagnóstico (página 2) está vazio.");
  cartoes.forEach((c, i) => { if (!c?.achado?.trim()) problemas.push(`O cartão ${i + 1} do diagnóstico (${c?.canal || "sem canal"}) está sem texto: preencha ou remova.`); });
  if ((ap.vazamentos ?? []).filter((v) => v?.titulo?.trim()).length < 3) problemas.push("Escreva pelo menos 3 oportunidades perdidas (página 3).");
  if (!(ap.custo?.frase ?? "").trim()) problemas.push("Falta a frase do custo de continuar assim (página 4).");
  if (!(ap.operacao ?? []).length) problemas.push("Marque pelo menos um serviço (página 6).");
  if (!(ap.prova?.cases ?? []).length && !(ap.prova?.alternativa ?? []).some((a) => a?.titulo?.trim())) problemas.push("A página de prova (7) está vazia.");
  if (!(ap.plano ?? []).some((f) => (f?.itens ?? []).some((x) => x?.trim?.()))) problemas.push("O plano de 30/60/90 dias (página 9) está vazio.");
  if (!(ap.entrega?.itens ?? []).some((x) => x?.trim?.())) problemas.push("Diga o que eles recebem (página 10).");
  for (const id of ap.equipe ?? []) {
    const p = bib.equipe.find((x) => x.id === id);
    if (!p) problemas.push(`A pessoa "${id}" não existe mais na equipe.`);
    else varrer(p, (s) => { if (TAGS.test(s)) problemas.push(`Dados de ${p.nome} incompletos (aba Biblioteca).`); });
  }
  for (const id of ap.prova?.cases ?? []) {
    const c = bib.cases.find((x) => x.id === id);
    if (!c) problemas.push(`O case "${id}" não existe mais.`);
    else if (!c.autorizado) problemas.push(`O case "${c.cliente || id}" não tem autorização do cliente.`);
  }
  // Texto pronto ainda em rascunho (sem documento da OWLIN) não vai para o PDF final.
  const usados = [];
  varrer(ap, (s) => usados.push(s));
  for (const g of textosParaRevisar(bib, ap)) {
    const achou = g.textos.find((t) => usados.some((u) => u.includes(t)));
    if (achou) problemas.push(`Texto pronto ainda não aprovado pelo Gustavo: ${g.rotulo}, ex.: ${trecho(achou)}. Peça a aprovação ou reescreva com as suas palavras.`);
  }
  return [...new Set(problemas)];
}

// ---------- Monta o HTML ----------
// urlDe(caminhoAbsoluto) → endereço da imagem (file:// no comando, http:// no app).
// assinatura: nome de quem gera o PDF (usuário do CRM); sem ela, usa o "remetente" antigo da apresentação.
function montarHtml(ap, bib, { final = false, urlDe = (p) => pathToFileURL(p).href, assinatura = "" } = {}) {
  const { owlin, equipe, metodo, servicos } = bib;
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // **negrito** e ==destaque amarelo==
  const txt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/==(.+?)==/g, '<span class="destaque">$1</span>');
  const img = (pasta, arq) => (arq ? urlDe(path.join(pasta, arq)) : "");
  const iniciais = (nome) => String(nome ?? "").split(/\s+/).map((p) => p[0] ?? "").slice(0, 2).join("").toUpperCase();
  const logo = owlin.logo_fundo_escuro ? img(P.BIB, owlin.logo_fundo_escuro) : "";
  // Só a coruja: mostra a parte de cima do logo (sem a palavra OWLIN).
  const coruja = (classe) => (logo ? `<div class="coruja ${classe}"><img src="${logo}" alt=""></div>` : "");
  const lista = (v) => (Array.isArray(v) ? v : []).filter((x) => x !== null && x !== undefined && x !== "");

  const remetente = equipe.find((x) => x.id === ap.remetente) ?? { nome: ap.remetente ?? "" };
  const pessoas = lista(ap.equipe).map((id) => equipe.find((x) => x.id === id)).filter(Boolean);
  const cases = lista(ap.prova?.cases).map((id) => bib.cases.find((x) => x.id === id)).filter(Boolean);
  const listaServicos = lista(ap.operacao).map((o) => {
    const s = (servicos.servicos ?? []).find((x) => x.id === o.servico);
    return s ? { ...s, resultado: o.resultado || s.resultado } : null;
  }).filter(Boolean);

  const empresa = ap.empresa?.nome ?? "";
  let numero = 0;
  const pagina = (conteudo, { classe = "", rotulo = "", topo = true } = {}) => {
    numero++;
    return `
<section class="pagina ${classe} ${final ? "" : "rascunho"}" data-pagina="${numero}">
  ${topo ? `<div class="topo"><span>${coruja("mini")}<b>OWLIN</b> <i>//</i> Proposta para ${esc(empresa)}</span><span>${String(numero).padStart(2, "0")}</span></div>` : ""}
  ${rotulo ? `<div class="rotulo">${esc(rotulo)}</div>` : ""}
  ${conteudo}
</section>`;
  };

  const paginas = [];

  // 1. Capa
  paginas.push(pagina(`
  <div class="faixa"></div>
  ${coruja("grande")}
  <div class="marca marca-topo">OWLIN <i>//</i> ${esc(owlin.conceito ?? "")}</div>
  <div class="rotulo">Proposta para ${esc(empresa)}</div>
  <h1>${txt(ap.capa?.promessa)}</h1>
  <div class="para">Preparado para ${[ap.contato_cliente?.nome, ap.empresa?.nome, ap.empresa?.segmento, ap.empresa?.cidade]
    .map((x) => String(x ?? "").trim()).filter(Boolean).map((x, i) => (i === 0 ? `<strong>${esc(x)}</strong>` : esc(x))).join(" · ")}</div>
`, { classe: "capa", topo: false }));

  // 2. O que vimos
  const diag = ap.diagnostico ?? {};
  const itensDiag = lista(diag.itens);
  paginas.push(pagina(`
  <h2>${txt(diag.titulo || `O que vimos na ${empresa}`)}</h2>
  <div class="grade ${itensDiag.length > 4 ? "g3" : "g2"}">
    ${itensDiag.map((i) => `
      <div class="cartao">
        <div class="canal"><span class="bola ${esc(i.situacao)}"></span>${esc(i.canal)}</div>
        <p>${txt(i.achado)}</p>
      </div>`).join("")}
  </div>
  <div class="legenda-status">
    <span><i class="bola critico"></i>precisa de ação</span>
    <span><i class="bola atencao"></i>pode melhorar</span>
    <span><i class="bola ok"></i>bom</span>
  </div>
`, { rotulo: "01 · Diagnóstico" }));

  // 3. Vazamentos
  paginas.push(pagina(`
  <h2>${txt(ap.vazamentos_titulo || "Onde vocês estão perdendo oportunidade")}</h2>
  <div>
    ${lista(ap.vazamentos).map((v, i) => `
      <div class="vazamento">
        <div class="num">${i + 1}</div>
        <div><h3>${txt(v.titulo)}</h3><p>${txt(v.texto)}</p></div>
      </div>`).join("")}
  </div>
`, { rotulo: "02 · Oportunidades perdidas" }));

  // 4. Custo de continuar assim
  const custo = ap.custo ?? {};
  paginas.push(pagina(`
  <div class="frase-grande">${txt(custo.frase)}</div>
  <ul class="lista-traco">${lista(custo.pontos).map((p) => `<li>${txt(p)}</li>`).join("")}</ul>
`, { rotulo: "03 · O custo de continuar assim" }));

  // 5. Método
  const aplic = ap.metodo_aplicacao ?? {};
  paginas.push(pagina(`
  <h2>${esc(metodo.nome)}: <span class="destaque">5 etapas</span>, um caminho só.</h2>
  <div class="metodo">
    ${lista(metodo.etapas).map((e, i) => `
      <div class="etapa">
        <div class="n">${i + 1}</div>
        <h3>${esc(e.nome)}</h3>
        <p>${txt(e.descricao)}</p>
        ${aplic[e.nome] ? `<div class="aplicacao">${txt(aplic[e.nome])}</div>` : ""}
      </div>`).join("")}
  </div>
`, { rotulo: "04 · Como trabalhamos" }));

  // 6. O que entra na operação
  paginas.push(pagina(`
  <h2>${txt(ap.operacao_titulo || "O que entra na operação, e para quê")}</h2>
  <div>
    ${listaServicos.map((s) => `
      <div class="servico ${s.foco ? "foco" : ""}">
        <div class="nome">${esc(s.nome)}</div>
        <p>${txt(s.resultado)}</p>
        <div class="etiqueta">${esc(s.etapa)}</div>
      </div>`).join("")}
  </div>
`, { rotulo: "05 · A operação" }));

  // 7. Prova
  const prova = ap.prova ?? {};
  paginas.push(pagina(cases.length ? `
  <h2>${txt(prova.titulo_cases || "Resultados reais, de clientes reais")}</h2>
  <div class="grade ${cases.length >= 3 ? "g3" : "g2"}">
    ${cases.slice(0, 3).map((c) => `
      <div class="cartao case">
        ${lista(c.imagens)[0] ? `<img src="${img(path.join(P.BIB, "cases", c.id), c.imagens[0])}" alt="">` : ""}
        <div class="canal">${esc(c.segmento)}${c.cidade ? ` · ${esc(c.cidade)}` : ""}</div>
        <div class="resultado">${txt(c.resultado)}</div>
        ${lista(c.numeros).length ? `<div class="numeros">${lista(c.numeros).map((n) => `<div><b>${esc(n.valor)}</b><span>${esc(n.legenda)}</span></div>`).join("")}</div>` : ""}
        ${c.depoimento?.texto ? `<p class="depoimento">“${esc(c.depoimento.texto)}” — ${esc(c.depoimento.autor)}</p>` : ""}
      </div>`).join("")}
  </div>` : `
  <h2>${txt(prova.titulo || "Como entregamos")}</h2>
  <div class="grade g3">
    ${lista(prova.alternativa).map((a) => `<div class="cartao"><h3>${txt(a.titulo)}</h3><p>${txt(a.texto)}</p></div>`).join("")}
  </div>`, { rotulo: "06 · Prova" }));

  // 8. Quem vai cuidar
  paginas.push(pagina(`
  <h2>${txt(ap.equipe_titulo || "Quem vai cuidar de vocês")}</h2>
  <div class="grade ${pessoas.length >= 5 ? "g5" : pessoas.length === 4 ? "g4" : "g3"}">
    ${pessoas.map((p) => `
      <div class="pessoa">
        ${p.foto ? `<img class="foto" src="${img(P.BIB, p.foto)}" alt="">` : `<div class="foto">${iniciais(p.nome)}</div>`}
        <h3>${esc(p.nome)}</h3>
        <div class="funcao">${esc(p.funcao)}</div>
        <p>${txt(p.responsabilidade)}</p>
      </div>`).join("")}
  </div>
`, { rotulo: "07 · Equipe" }));

  // 9. Plano de entrada
  paginas.push(pagina(`
  <h2>${txt(ap.plano_titulo || "O caminho que recomendamos para vocês")}</h2>
  <div class="grade g3">
    ${lista(ap.plano).map((f) => `
      <div class="cartao fase ${lista(f.itens).length > 4 ? "denso" : ""}">
        <div class="periodo">${esc(f.periodo)}</div>
        <div class="sub">${esc(f.subtitulo)}</div>
        <ul>${lista(f.itens).map((i) => `<li>${txt(i)}</li>`).join("")}</ul>
      </div>`).join("")}
  </div>
`, { rotulo: "08 · Plano de entrada" }));

  // 10. O que vocês recebem (SEM PREÇO: decisão do Gustavo, 08/12/2026 — a apresentação gera valor;
  //     o investimento é apresentado só na reunião)
  const ent = ap.entrega ?? {};
  paginas.push(pagina(`
  <h2>${txt(ent.titulo || "O que vocês recebem")}</h2>
  <div class="colunas ${lista(ent.itens).length > 6 || lista(ent.como_funciona).length + lista(ent.nao_incluso).length > 7 ? "denso" : ""}">
    <div>
      <ul class="lista-traco">${lista(ent.itens).map((x) => `<li>${txt(x)}</li>`).join("")}</ul>
    </div>
    <div class="mini">
      ${lista(ent.como_funciona).length ? `<div><h3>Como funciona</h3><ul>${lista(ent.como_funciona).map((x) => `<li>${txt(x)}</li>`).join("")}</ul></div>` : ""}
      ${lista(ent.nao_incluso).length ? `<div><h3>Não está incluso</h3><ul>${lista(ent.nao_incluso).map((x) => `<li>${txt(x)}</li>`).join("")}</ul></div>` : ""}
    </div>
  </div>
  <div class="investimento">${txt(ent.frase_investimento || "O investimento é apresentado na reunião, sob medida para o que vocês precisam.")}</div>
`, { rotulo: "09 · A entrega" }));

  // 11. Próximo passo
  const pp = ap.proximo_passo ?? {};
  paginas.push(pagina(`
  <div class="cta">
    <div class="frase-grande">${txt(pp.acao || "Uma reunião de ==20 minutos== para apresentar o diagnóstico e a proposta.")}</div>
    <div class="horarios">
      ${lista(pp.horarios).slice(0, 2).map((h, i) => `
        <div class="horario"><div class="op">Opção ${i + 1}</div><div class="quando">${esc(h)}</div></div>`).join("")}
    </div>
    <div class="resposta">${txt(pp.resposta || "Basta me enviar uma mensagem com a melhor opção da sua agenda e marcamos uma reunião.")}</div>
  </div>
`, { rotulo: "10 · Próximo passo" }));

  // 12. Fechamento
  const ct = owlin.contato ?? {};
  paginas.push(pagina(`
  ${logo ? `<img class="logo-final" src="${logo}" alt="OWLIN">` : `<div class="grande">OWLIN</div>`}
  <div class="conceito">${esc(owlin.conceito ?? "")}</div>
  <div class="contatos">
    ${ct.instagram ? `<div><span>Instagram</span>${esc(ct.instagram)}</div>` : ""}
    ${ct.site ? `<div><span>Site</span>${esc(ct.site)}</div>` : ""}
    ${ct.whatsapp ? `<div><span>WhatsApp</span>${esc(ct.whatsapp)}</div>` : ""}
    ${ct.email ? `<div><span>E-mail</span>${esc(ct.email)}</div>` : ""}
  </div>
  <div class="assinatura">${esc(assinatura || remetente.nome)}, OWLIN ${esc(owlin.ano)}</div>
`, { classe: "fechamento", topo: false }));

  const css = fs.readFileSync(path.join(__dirname, "estilo.css"), "utf8");
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>OWLIN · Proposta para ${esc(empresa)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400;1,8..60,600&display=swap">
<style>${css}</style>
</head>
<body>${paginas.join("\n")}</body>
</html>`;
}

// ---------- Gera o PDF ----------
// No Windows usa o Edge do computador; na hospedagem (Linux), o Chromium instalado na imagem.
async function abrirNavegador() {
  const canais = process.platform === "win32" ? ["msedge", "chrome", undefined] : [undefined, "chrome"];
  for (const channel of canais) {
    try { return await chromium.launch(channel ? { channel } : {}); } catch { /* tenta o próximo */ }
  }
  throw new Error("Nenhum navegador encontrado (Edge ou Chrome).");
}

const nomeDoPdf = (empresa, final) => (final ? "" : "RASCUNHO - ") + `OWLIN - ${String(empresa ?? "").replace(/[\\/:*?"<>|]/g, "")}.pdf`;

// Gera o PDF de empresas/<id>/. Devolve { ok, arquivo, problemas, avisos }.
// abrirHtml(arquivoHtml) → endereço que o navegador invisível abre (file:// ou http://).
// Um PDF por vez: cada geração abre um navegador inteiro, e a hospedagem tem pouca memória.
let fila = Promise.resolve();
function gerarPdf(id, opcoes) {
  const vez = fila.then(() => gerarPdfAgora(id, opcoes));
  fila = vez.catch(() => {});
  return vez;
}

async function gerarPdfAgora(id, { final = false, urlDe, abrirHtml = (p) => pathToFileURL(p).href, assinatura = "" } = {}) {
  const pasta = path.join(P.EMPRESAS, id);
  const ap = lerYaml(path.join(pasta, "apresentacao.yml"));
  const bib = lerBiblioteca();
  const problemas = conferir(ap, bib);
  if (final && problemas.length) return { ok: false, problemas, avisos: [] };

  const html = montarHtml(ap, bib, { final, urlDe, assinatura });
  const arqHtml = path.join(pasta, "apresentacao.html");
  fs.writeFileSync(arqHtml, html, "utf8");

  const arquivo = path.join(pasta, nomeDoPdf(ap.empresa?.nome, final));
  const avisos = [];
  const navegador = await abrirNavegador();
  try {
    const pg = await navegador.newPage({ viewport: { width: 1280, height: 720 } });
    await pg.goto(abrirHtml(arqHtml), { waitUntil: "networkidle" });
    await pg.evaluate(() => document.fonts.ready);
    // Avisa se algum texto não coube na página.
    const estouradas = await pg.evaluate(() =>
      [...document.querySelectorAll(".pagina")].map((p, i) => {
        const limite = p.getBoundingClientRect().bottom - 40;
        const passou = [...p.querySelectorAll("*")].some((el) => el.getBoundingClientRect().bottom > limite + 1 && getComputedStyle(el).position !== "absolute");
        return passou ? i + 1 : null;
      }).filter(Boolean));
    if (estouradas.length) avisos.push(`Texto passando do fim da página ${estouradas.join(", ")}: encurte o texto.`);
    await pg.pdf({ path: arquivo, width: "1280px", height: "720px", printBackground: true, preferCSSPageSize: true });
  } finally {
    await navegador.close();
  }
  return { ok: true, arquivo, problemas, avisos };
}

module.exports = { P, configurar, lerYaml, salvarYaml, lerBiblioteca, preencher, conferir, montarHtml, gerarPdf, nomeDoPdf };
