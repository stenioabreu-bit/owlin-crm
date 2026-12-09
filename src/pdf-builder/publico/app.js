// PDF Builder do CRM (veio do app OWLIN Apresentações): telas de início, editor com prévia e biblioteca.
"use strict";
const BASE = "/pdf-builder";

// ---------- Ajudantes ----------
function h(tag, attrs, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) el.append(f.nodeType ? f : String(f));
  return el;
}
const $tela = () => document.getElementById("tela");
async function api(metodo, url, corpo) {
  const formulario = corpo instanceof FormData;
  const r = await fetch(url, { method: metodo, headers: corpo && !formulario ? { "Content-Type": "application/json" } : {}, body: corpo ? (formulario ? corpo : JSON.stringify(corpo)) : undefined });
  // Sessão do CRM expirou: o servidor manda para o login.
  if (r.redirected && new URL(r.url).pathname === "/login") { location.href = "/login"; throw new Error("Sua sessão expirou. Entre de novo."); }
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(dados.erro || "Erro " + r.status);
  return dados;
}
let avisoTimer;
function avisar(msg, tipo = "") {
  const el = document.getElementById("aviso");
  el.textContent = msg; el.className = "aviso " + tipo; el.hidden = false;
  clearTimeout(avisoTimer); avisoTimer = setTimeout(() => (el.hidden = true), 4500);
}
const pegar = (obj, cam) => cam.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
function pôr(obj, cam, val) {
  const ks = cam.split("."); let o = obj;
  ks.slice(0, -1).forEach((k, i) => { if (o[k] == null || typeof o[k] !== "object") o[k] = /^\d+$/.test(ks[i + 1]) ? [] : {}; o = o[k]; });
  o[ks.at(-1)] = val;
}
const lerArquivo = (f) => new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = falha; r.readAsDataURL(f); });
const dataBR = (d) => new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const iniciais = (n) => String(n ?? "").split(/\s+/).map((p) => p[0] ?? "").slice(0, 2).join("").toUpperCase();

let ESTADO = { biblioteca: null, empresas: [] };
// Erros de botões sem tratamento próprio também aparecem na tela.
window.addEventListener("unhandledrejection", (e) => avisar(e.reason?.message || "Algo deu errado.", "erro"));
async function carregarEstado() { ESTADO = await api("GET", BASE + "/api/estado"); }

// ---------- Abas ----------
document.querySelectorAll(".aba").forEach((b) => b.addEventListener("click", () => irPara(b.dataset.aba)));
function marcarAba(nome) { document.querySelectorAll(".aba").forEach((b) => b.classList.toggle("ativa", b.dataset.aba === nome)); }
async function irPara(aba, arg) {
  await salvarAgora();
  location.hash = aba === "editor" ? "editor/" + arg : aba;
}
window.addEventListener("hashchange", rotear);
async function rotear() {
  const [aba, arg] = location.hash.slice(1).split("/");
  await carregarEstado();
  if (ESTADO.bibliotecaVazia) { marcarAba(""); return telaImportar(); }
  // Vindo da ficha do lead: #nova?nome=...&segmento=...&cidade=...&contato=... cria e abre a apresentação
  if (aba.startsWith("nova?") && ESTADO.podeEditar) {
    const p = new URLSearchParams(aba.slice(5));
    try {
      const { id } = await api("POST", BASE + "/api/empresa", { nome: p.get("nome"), segmento: p.get("segmento"), cidade: p.get("cidade"), contato: p.get("contato") });
      history.replaceState(null, "", "#editor/" + id); return rotear();
    } catch (e) { avisar(e.message, "erro"); }
  }
  if (aba === "editor" && arg) { marcarAba(""); return telaEditor(arg); }
  if (aba === "biblioteca") { marcarAba("biblioteca"); return telaBiblioteca(); }
  marcarAba("inicio"); telaInicio();
}

// =====================================================================
// INÍCIO
// =====================================================================
function telaInicio() {
  const lista = ESTADO.empresas;
  $tela().replaceChildren(
    h("div", { class: "topo-inicio" },
      h("div", {}, h("h2", {}, "Apresentações"),
        h("p", { class: "sub" }, "Cada empresa vira um PDF de 12 páginas que começa por ela, não pela OWLIN.")),
      h("div", { class: "nova", id: "nova" }, ESTADO.podeEditar && h("button", { class: "btn amarelo", onclick: mostrarNova }, "+ Nova apresentação"))),
    lista.length
      ? h("div", { class: "cards" }, lista.map((e) => h("div", { class: "card" },
          h("div", { class: "nome" }, e.nome),
          h("div", { class: "meta" }, [e.segmento, e.cidade].filter(Boolean).join(" · ") || "—"),
          h("div", { class: "meta" }, "Atualizada em " + dataBR(e.atualizado)),
          h("div", {}, e.pdfFinal ? h("span", { class: "selo final" }, "PDF final pronto") : h("span", { class: "selo" }, e.pdfRascunho ? "Rascunho gerado" : "Em montagem")),
          h("div", { class: "linha-botoes" },
            h("button", { class: "btn amarelo peq", onclick: () => irPara("editor", e.id) }, "Abrir"),
            e.pdfFinal && h("a", { class: "btn peq", href: e.pdfFinal.url, target: "_blank" }, "Ver PDF final"),
            e.pdfRascunho && h("a", { class: "btn peq", href: e.pdfRascunho.url, target: "_blank" }, "Ver rascunho"),
            ESTADO.podeEditar && h("button", { class: "btn peq perigo", onclick: () => arquivar(e) }, "Arquivar")))))
      : h("div", { class: "vazio" }, "Nenhuma apresentação ainda. Clique em “Nova apresentação”."));
}
function mostrarNova() {
  const criar = async () => {
    const nome = input.value.trim();
    if (!nome) return avisar("Escreva o nome da empresa.", "erro");
    try { const { id } = await api("POST", BASE + "/api/empresa", { nome }); irPara("editor", id); }
    catch (e) { avisar(e.message, "erro"); }
  };
  const input = h("input", { type: "text", placeholder: "Nome da empresa", onkeydown: (e) => { if (e.key === "Enter") criar(); } });
  document.getElementById("nova").replaceChildren(input, h("button", { class: "btn amarelo", onclick: criar }, "Criar"), h("button", { class: "btn", onclick: telaInicio }, "Cancelar"));
  input.focus();
}
async function arquivar(e) {
  if (!confirm(`Arquivar "${e.nome}"?\n\nEla sai da lista, mas não é apagada: fica guardada no CRM (empresas/_arquivadas).`)) return;
  await api("POST", `${BASE}/api/empresa/${e.id}/arquivar`);
  avisar("Arquivada."); rotear();
}

// =====================================================================
// EDITOR
// =====================================================================
let ED = null; // { id, ap, passo, salvarTimer, previaTimer, sujo }

const PASSOS = [
  { nome: "Capa", dica: "Nome da empresa e uma promessa específica para ela." },
  { nome: "O que vimos", dica: "Diagnóstico real: site, Google, Meu Negócio, Instagram, anúncios, WhatsApp, concorrentes." },
  { nome: "Oportunidades perdidas", dica: "3 a 5 vazamentos claros." },
  { nome: "Custo de continuar", dica: "Sem inventar número: quem procura e não encontra vocês, encontra o concorrente." },
  { nome: "Método OWLIN", dica: "As 5 etapas já vêm prontas. Se quiser, escreva como cada uma vale para esta empresa." },
  { nome: "A operação", dica: "Marque os serviços. Cada um aparece ligado a um resultado, não como cardápio." },
  { nome: "Prova", dica: "Escolha cases do mesmo serviço. Sem case, mostre processo e entrega." },
  { nome: "Equipe", dica: "Marque quem está no projeto e quem assina." },
  { nome: "Plano 30/60/90", dica: "O caminho certo para esta empresa. Uma linha por item." },
  { nome: "O que recebem", dica: "Sem preço: o investimento é apresentado na reunião. Uma linha por item." },
  { nome: "Próximo passo", dica: "Uma ação só, com dois horários." },
  { nome: "Fechamento", dica: "Contatos e assinatura saem da Biblioteca e de quem assina." },
];

async function telaEditor(id) {
  let ap;
  try { ap = await api("GET", `${BASE}/api/empresa/${id}`); } catch (e) { avisar(e.message, "erro"); return irPara("inicio"); }
  ED = { id, ap, passo: ED?.id === id ? ED.passo : 0 };
  const iframe = h("iframe", { title: "Prévia" });
  ED.iframe = iframe;
  $tela().replaceChildren(
    h("div", { class: "topo-inicio" },
      h("div", {},
        h("button", { class: "btn peq", onclick: () => irPara("inicio") }, "← Voltar"),
        ap.lead_id && h("a", { class: "btn peq", href: "/comercial/" + Number(ap.lead_id) + "#apresentacao", style: "margin-left:8px" }, "Ver o lead no funil"),
        h("h1", { style: "margin-top:12px" }, ap.empresa?.nome || id),
        h("div", { class: "salvo", id: "salvo" }, "Tudo salvo")),
      h("div", { class: "linha-botoes" },
        h("button", { class: "btn contorno", id: "btnRascunho", onclick: () => gerar(false) }, "Gerar rascunho"),
        h("button", { class: "btn amarelo", id: "btnFinal", onclick: () => gerar(true) }, "Gerar PDF final"))),
    h("div", { class: "editor" },
      h("div", { class: "passos", id: "passos" }),
      h("div", { class: "form", id: "form" }),
      h("div", { class: "lado" },
        h("div", { class: "previa" }, iframe),
        h("div", { class: "previa-nav" },
          h("button", { class: "btn peq", onclick: () => irPasso(ED.passo - 1) }, "‹ Anterior"),
          h("span", { id: "numPagina" }),
          h("button", { class: "btn peq", onclick: () => irPasso(ED.passo + 1) }, "Próxima ›")),
        h("div", { class: "painel", id: "resultado", hidden: true }),
        h("div", { class: "painel" }, h("h3", {}, "O que falta para o PDF final"), h("div", { id: "falta" })))));
  iframe.addEventListener("load", mostrarPaginaNaPrevia);
  desenharPassos(); desenharForm(); atualizarPrevia(true);
}

function irPasso(n) {
  if (n < 0 || n >= PASSOS.length) return;
  ED.passo = n; desenharPassos(); desenharForm(); mostrarPaginaNaPrevia();
}
function desenharPassos() {
  document.getElementById("passos").replaceChildren(...PASSOS.map((p, i) =>
    h("button", { class: "passo" + (i === ED.passo ? " ativo" : ""), onclick: () => irPasso(i) }, h("b", {}, String(i + 1).padStart(2, "0")), p.nome)));
  document.getElementById("numPagina").textContent = `Página ${ED.passo + 1} de 12`;
}

// Mudança nos dados → salva e atualiza a prévia (com pequena espera).
function mudou() {
  document.getElementById("salvo").textContent = "Salvando…";
  ED.sujo = true;
  const sug = document.getElementById("sugestoes-titulo");
  if (sug) sug.replaceChildren(...conteudoSugestoes());
  clearTimeout(ED.salvarTimer); ED.salvarTimer = setTimeout(salvarAgora, 700);
  clearTimeout(ED.previaTimer); ED.previaTimer = setTimeout(() => atualizarPrevia(), 450);
}
async function salvarAgora() {
  if (!ED?.sujo) return;
  if (!ESTADO.podeEditar) { ED.sujo = false; avisar("Seu acesso é só de leitura: as mudanças não são salvas.", "erro"); return; }
  clearTimeout(ED.salvarTimer);
  ED.sujo = false;
  try {
    const r = await api("PUT", `${BASE}/api/empresa/${ED.id}`, ED.ap);
    const el = document.getElementById("salvo"); if (el) el.textContent = "Tudo salvo";
    mostrarFalta(r.problemas);
  } catch (e) { ED.sujo = true; avisar("Não consegui salvar: " + e.message, "erro"); }
}
async function atualizarPrevia() {
  try {
    const r = await api("POST", BASE + "/api/previa", ED.ap);
    ED.iframe.srcdoc = r.html;
    mostrarFalta(r.problemas);
  } catch (e) { /* prévia é só ajuda visual */ }
}
function mostrarPaginaNaPrevia() {
  const doc = ED?.iframe?.contentDocument;
  if (!doc?.body) return;
  if (!doc.getElementById("so-uma")) {
    doc.head.append(Object.assign(doc.createElement("style"), { id: "so-uma", textContent: "html,body{margin:0;background:#06070e;overflow:hidden}.pagina{margin:0!important;box-shadow:none!important}" }));
  }
  doc.querySelectorAll(".pagina").forEach((p, i) => (p.style.display = i === ED.passo ? "" : "none"));
}
function mostrarFalta(problemas) {
  const el = document.getElementById("falta"); if (!el) return;
  el.replaceChildren(problemas?.length
    ? h("ul", { class: "falta" }, problemas.map((p) => h("li", {}, p)))
    : h("div", { class: "tudo-certo" }, "✓ Tudo certo. Pode gerar o PDF final."));
}
async function gerar(final) {
  await salvarAgora();
  const btn = document.getElementById(final ? "btnFinal" : "btnRascunho");
  const textoOriginal = btn.textContent;
  btn.disabled = true; btn.textContent = "Gerando…";
  const caixa = document.getElementById("resultado");
  try {
    const r = await api("POST", `${BASE}/api/empresa/${ED.id}/gerar`, { final });
    caixa.hidden = false;
    if (!r.ok) {
      caixa.replaceChildren(h("h3", {}, "O PDF final não foi gerado"), h("p", { class: "resultado" }, "Resolva os itens da lista abaixo e tente de novo."));
      avisar("Ainda falta resolver alguns pontos.", "erro");
    } else {
      caixa.replaceChildren(
        h("h3", {}, final ? "✓ PDF final pronto" : "✓ Rascunho pronto"),
        h("p", { class: "resultado" }, h("a", { href: r.url, target: "_blank" }, "Abrir o PDF"), " · ",
          h("a", { href: r.url, download: "" }, "Baixar")),
        r.avisos?.length ? h("ul", { class: "falta" }, r.avisos.map((a) => h("li", {}, a))) : "");
      window.open(r.url, "_blank");
    }
  } catch (e) { avisar("Erro ao gerar: " + e.message, "erro"); }
  finally { btn.disabled = false; btn.textContent = textoOriginal; }
}

// ---------- Campos do formulário ----------
function campoTexto(rotulo, cam, { area = false, dica, placeholder, linhas } = {}) {
  const valor = pegar(ED.ap, cam) ?? "";
  const input = area
    ? h("textarea", { rows: linhas ?? 3, placeholder, oninput: (e) => { pôr(ED.ap, cam, e.target.value); mudou(); } })
    : h("input", { type: "text", placeholder, oninput: (e) => { pôr(ED.ap, cam, e.target.value); mudou(); } });
  input.value = valor;
  return h("div", { class: "campo" }, h("label", {}, rotulo), input, dica && h("div", { class: "dica" }, dica));
}
// Lista de frases: uma por linha.
function campoLinhas(rotulo, cam, { dica, placeholder, linhas = 4 } = {}) {
  const arr = pegar(ED.ap, cam) ?? [];
  const ta = h("textarea", { rows: linhas, placeholder, oninput: (e) => { pôr(ED.ap, cam, e.target.value.split("\n")); mudou(); } });
  ta.value = arr.join("\n");
  return h("div", { class: "campo" }, h("label", {}, rotulo), ta, h("div", { class: "dica" }, dica ?? "Uma por linha."));
}
// Lista de blocos repetidos (ex.: vazamentos).
function campoRepetido(rotulo, cam, campos, novo, { max = 8, nomeItem = "Item" } = {}) {
  const arr = pegar(ED.ap, cam) ?? [];
  if (!Array.isArray(pegar(ED.ap, cam))) pôr(ED.ap, cam, arr);
  return h("div", {},
    h("div", { class: "rot", style: "margin-bottom:8px" }, rotulo),
    arr.map((item, i) => h("div", { class: "item" },
      h("div", { class: "item-topo" }, `${nomeItem} ${i + 1}`,
        h("button", { class: "btn peq perigo", onclick: () => { arr.splice(i, 1); mudou(); desenharForm(); } }, "Remover")),
      campos.map((c) => c(`${cam}.${i}`)))),
    arr.length < max && h("button", { class: "btn peq", onclick: () => { arr.push(structuredClone(novo)); mudou(); desenharForm(); } }, "+ Adicionar"));
}
const DICA_DESTAQUE = "Dica: **negrito** e ==texto em amarelo==.";

// Liga/desliga um serviço da apresentação (mesma lista da página 6).
function alternarServico(id, ligar) {
  const ap = ED.ap, ordem = (ESTADO.biblioteca.servicos.servicos ?? []).map((x) => x.id);
  if (!Array.isArray(ap.operacao)) ap.operacao = [];
  if (ligar && !ap.operacao.some((o) => o.servico === id)) {
    ap.operacao.push({ servico: id, resultado: "" });
    ap.operacao.sort((a, b) => ordem.indexOf(a.servico) - ordem.indexOf(b.servico));
  }
  if (!ligar) ap.operacao = ap.operacao.filter((o) => o.servico !== id);
  mudou(); desenharForm();
}
// Na capa: escolher os serviços que vão ser apresentados (botões).
function campoServicosRapido() {
  const escolhidos = (ED.ap.operacao ?? []).map((o) => o.servico);
  return h("div", { class: "campo" },
    h("label", {}, "Serviços que vamos apresentar"),
    h("div", { class: "chips" }, (ESTADO.biblioteca.servicos.servicos ?? []).map((s) => {
      const on = escolhidos.includes(s.id);
      return h("button", { class: "chip" + (on ? " on" : "") + (s.foco ? " foco-chip" : ""), onclick: () => alternarServico(s.id, !on) }, (on ? "✓ " : "+ ") + s.nome);
    })),
    h("div", { class: "dica" }, "Os títulos prontos mudam conforme os serviços marcados. Dá para ajustar depois na página 6."));
}
// Títulos prontos (biblioteca/titulos.yml), com o nome, cidade e segmento da empresa.
function titulosSugeridos() {
  const t = ESTADO.biblioteca.titulos ?? {}, ap = ED.ap;
  const escolhidos = (ap.operacao ?? []).map((o) => o.servico);
  const focoPrimeiro = (ESTADO.biblioteca.servicos.servicos ?? []).filter((s) => escolhidos.includes(s.id)).sort((a, b) => (b.foco ? 1 : 0) - (a.foco ? 1 : 0)).map((s) => s.id);
  const lista = [];
  (t.combinacoes ?? []).filter((c) => (c.servicos ?? []).every((s) => escolhidos.includes(s)))
    .sort((a, b) => b.servicos.length - a.servicos.length).forEach((c) => lista.push(...(c.titulos ?? [])));
  focoPrimeiro.forEach((id) => lista.push(...(t.servicos?.[id] ?? [])));
  lista.push(...(t.geral ?? []));
  const valores = { empresa: ap.empresa?.nome?.trim(), cidade: ap.empresa?.cidade?.trim(), segmento: ap.empresa?.segmento?.trim().toLowerCase() };
  const prontos = [];
  for (const modelo of lista) {
    let faltou = false;
    const texto = String(modelo).replace(/\{(empresa|cidade|segmento)\}/g, (_, k) => {
      if (!valores[k]) { faltou = k !== "empresa"; return k === "empresa" ? "sua empresa" : ""; }
      return valores[k];
    });
    if (!faltou && !prontos.includes(texto)) prontos.push(texto);
  }
  return prontos;
}
function mostrarDestaque(texto) {
  return texto.split(/(==[^=]+==|\*\*[^*]+\*\*)/).map((p) =>
    p.startsWith("==") ? h("span", { class: "amarelo" }, p.slice(2, -2)) : p.startsWith("**") ? h("b", {}, p.slice(2, -2)) : p);
}
function sugestoesDeTitulo() {
  return h("div", { class: "campo", id: "sugestoes-titulo" }, ...conteudoSugestoes());
}
function conteudoSugestoes() {
  const todos = titulosSugeridos(), atual = ED.ap.capa?.promessa ?? "";
  const lista = ED.verTodosTitulos ? todos : todos.slice(0, 6);
  return [
    h("label", {}, "Títulos prontos (clique para usar)"),
    h("div", { class: "sugestoes" }, lista.map((txt) =>
      h("button", { class: "sugestao" + (txt === atual ? " on" : ""), onclick: () => {
        const agora = ED.ap.capa?.promessa ?? "";
        if (agora.trim() && agora !== txt && !confirm("Trocar o título que já está escrito por este?")) return;
        pôr(ED.ap, "capa.promessa", txt); mudou(); desenharForm();
      } }, mostrarDestaque(txt)))),
    todos.length > 6 && h("button", { class: "btn peq", style: "margin-top:8px", onclick: () => {
      ED.verTodosTitulos = !ED.verTodosTitulos;
      document.getElementById("sugestoes-titulo").replaceChildren(...conteudoSugestoes());
    } }, ED.verTodosTitulos ? "Mostrar menos" : `Ver mais ${todos.length - 6} títulos`),
    h("div", { class: "dica" }, "Quer mais opções ou mudar estes textos? Eles ficam em biblioteca/titulos.yml."),
  ];
}

// =====================================================================
// TEXTOS PRONTOS (biblioteca/diagnostico, etapas, escopos, prova)
// Cada página aproveita o que foi preenchido antes: serviços (capa/pág. 6) e problemas (pág. 2).
// =====================================================================
function preencher(texto) {
  const ap = ED.ap;
  const nome = ap?.empresa?.nome?.trim() || "empresa";
  const cidade = ap?.empresa?.cidade?.trim();
  const seg = ap?.empresa?.segmento?.trim().toLowerCase();
  const busca = seg && cidade ? `"${seg} em ${cidade}"` : seg ? `"${seg}"` : "o serviço de vocês";
  return String(texto ?? "").replace(/\{empresa\}/g, nome).replace(/\{busca\}/g, busca).replace(/\{em_cidade\}/g, cidade ? `em ${cidade}` : "na região");
}
const escolhidos = () => (ED.ap.operacao ?? []).map((o) => o.servico);
// Serviços marcados, os de foco (Tráfego, SEO, GMN) primeiro.
function ordemServicos() {
  const e = escolhidos();
  return (ESTADO.biblioteca.servicos.servicos ?? []).filter((s) => e.includes(s.id)).sort((a, b) => (b.foco ? 1 : 0) - (a.foco ? 1 : 0)).map((s) => s.id);
}
const nomeCurto = (id) => (id === "geral" ? "geral" : ((ESTADO.biblioteca.servicos.servicos ?? []).find((s) => s.id === id)?.nome ?? id).split(" (")[0]);
const PESO = { critico: 0, atencao: 1, ok: 2 };
const pior = (a, b) => ((PESO[a] ?? 1) <= (PESO[b] ?? 1) ? a : b);
const semRepetir = (arr, chave = (x) => x) => arr.filter((x, i) => arr.findIndex((y) => chave(y) === chave(x)) === i);
// Junta listas de vários serviços alternando entre eles, para todos aparecerem.
function intercalar(listas, max) {
  const out = []; const fila = listas.map((l) => [...l]);
  while (out.length < max && fila.some((l) => l.length)) for (const l of fila) { if (l.length && out.length < max) { const x = l.shift(); if (!out.includes(x)) out.push(x); } }
  return out;
}

// Lista de opções para marcar/desmarcar.
function listaOpcoes(titulo, opcoes, dica) {
  return h("div", { class: "opcoes" },
    titulo && h("div", { class: "rot", style: "margin:16px 0 6px" }, titulo),
    opcoes.map((o) => h("label", { class: "opcao" + (o.on ? " on" : "") },
      h("input", { type: "checkbox", checked: o.on, onchange: (e) => o.aoMudar(e.target.checked) }),
      h("span", { class: "txt" }, mostrarDestaque(o.texto)),
      o.etiqueta && h("span", { class: "etq" }, o.etiqueta))),
    dica && h("div", { class: "dica" }, dica));
}
function botaoAuto(rotulo, temAlgo, fazer) {
  return h("button", { class: "btn amarelo peq", style: "margin:4px 0 10px", onclick: () => {
    if (temAlgo() && !confirm("Isto troca o que já está escrito nesta página pelos textos prontos. Continuar?")) return;
    fazer(); mudou(); desenharForm(); avisar("Pronto! Agora é só ajustar o que quiser.");
  } }, "✨ " + rotulo);
}
// Preenche sozinho na primeira visita à página (se estiver vazia e houver de onde tirar).
function autoUmaVez(chave, temConteudo, pode, fazer) {
  ED.autoFeito ??= new Set();
  const k = ED.id + ":" + chave;
  if (ED.autoFeito.has(k)) return;
  if (temConteudo()) { ED.autoFeito.add(k); return; }
  if (pode()) { fazer(); mudou(); ED.autoFeito.add(k); }
}
const aviso = (texto) => h("p", { class: "dica-pagina", style: "color:var(--amarelo)" }, texto);

// ---------- Página 2: problemas comuns ----------
function problemasMarcados() {
  const m = ED.ap.diagnostico?.marcados ?? [];
  const out = [];
  for (const c of ESTADO.biblioteca.diagnostico?.canais ?? []) for (const p of c.problemas ?? []) if (m.includes(c.nome + ":" + p.id)) out.push({ canal: c, p });
  return out;
}
// Mais graves primeiro; empate: o do serviço oferecido (foco primeiro).
function ordenarProblemas(lista) {
  const ord = ordemServicos();
  const pos = (x) => { const i = ord.indexOf(x.p.servico); return i < 0 ? 99 : i; };
  return [...lista].sort((a, b) => (PESO[a.p.situacao] - PESO[b.p.situacao]) || (pos(a) - pos(b)));
}
function marcarProblema(canal, p, ligar) {
  const ap = ED.ap;
  ap.diagnostico ??= {}; if (!Array.isArray(ap.diagnostico.itens)) ap.diagnostico.itens = []; ap.diagnostico.marcados ??= [];
  const chave = canal.nome + ":" + p.id, texto = preencher(p.texto);
  let card = ap.diagnostico.itens.find((c) => c.canal === canal.nome);
  if (ligar) {
    if (!card) {
      if (ap.diagnostico.itens.length >= 6) { avisar("A página tem no máximo 6 cartões. Remova um canal antes."); return desenharForm(); }
      card = { canal: canal.nome, situacao: p.situacao, achado: "" }; ap.diagnostico.itens.push(card);
    } else card.situacao = pior(card.situacao, p.situacao);
    if (!(card.achado ?? "").includes(texto)) card.achado = [card.achado?.trim(), texto].filter(Boolean).join(" ");
    if (!ap.diagnostico.marcados.includes(chave)) ap.diagnostico.marcados.push(chave);
  } else {
    ap.diagnostico.marcados = ap.diagnostico.marcados.filter((x) => x !== chave);
    if (card) {
      card.achado = (card.achado ?? "").replace(texto, "").replace(/\s{2,}/g, " ").trim();
      const resto = (canal.problemas ?? []).filter((q) => ap.diagnostico.marcados.includes(canal.nome + ":" + q.id));
      if (resto.length) card.situacao = resto.reduce((s, q) => pior(s, q.situacao), "ok");
      if (!card.achado) ap.diagnostico.itens = ap.diagnostico.itens.filter((c) => c !== card);
    }
  }
  mudou(); desenharForm();
}
function blocoProblemas() {
  const canais = ESTADO.biblioteca.diagnostico?.canais ?? [];
  const ord = escolhidos(), m = ED.ap.diagnostico?.marcados ?? [];
  ED.abertos ??= new Set();
  const ligado = (c) => (c.servicos ?? []).some((s) => ord.includes(s));
  const lista = [...canais].sort((a, b) => (ligado(b) ? 1 : 0) - (ligado(a) ? 1 : 0));
  return h("div", {},
    h("div", { class: "rot", style: "margin-bottom:8px" }, "Marque o que vocês viram: o cartão se monta sozinho"),
    lista.map((c) => {
      const n = (c.problemas ?? []).filter((p) => m.includes(c.nome + ":" + p.id)).length;
      const det = h("details", { class: "canal", open: n > 0 || ED.abertos.has(c.nome) },
        h("summary", {}, c.nome,
          n ? h("span", { class: "foco" }, `${n} marcado${n > 1 ? "s" : ""}`) : (ligado(c) && h("span", { class: "etq" }, "ligado aos serviços"))),
        listaOpcoes(null, (c.problemas ?? []).map((p) => ({
          texto: p.rotulo, etiqueta: p.situacao === "critico" ? "🔴" : "🟡", on: m.includes(c.nome + ":" + p.id),
          aoMudar: (v) => { ED.abertos.add(c.nome); marcarProblema(c, p, v); },
        }))));
      det.addEventListener("toggle", () => (det.open ? ED.abertos.add(c.nome) : ED.abertos.delete(c.nome)));
      return det;
    }));
}

// ---------- Página 3: vazamentos ----------
function sugestoesVazamento() {
  const d = ESTADO.biblioteca.diagnostico ?? {};
  const esp = ordenarProblemas(problemasMarcados()).filter((x) => x.p.vazamento).map((x) => ({ titulo: preencher(x.p.vazamento.titulo), texto: preencher(x.p.vazamento.texto) }));
  const gerais = (d.vazamentos_gerais ?? []).map((g) => ({ titulo: preencher(g.titulo), texto: preencher(g.texto), geral: true }));
  return semRepetir([...esp, ...gerais], (x) => x.titulo);
}
function montarVazamentos() {
  const s = sugestoesVazamento();
  let pick = s.filter((x) => !x.geral).slice(0, 5);
  if (pick.length < 3) pick = pick.concat(s.filter((x) => x.geral).slice(0, 3 - pick.length));
  ED.ap.vazamentos = pick.map(({ titulo, texto }) => ({ titulo, texto }));
}

// ---------- Página 4: custo ----------
function montarCusto() {
  const d = ESTADO.biblioteca.diagnostico ?? {};
  const ord = ordenarProblemas(problemasMarcados());
  const canal = ord[0]?.canal.nome;
  const fr = (d.custo_frases ?? []).find((f) => canal && (f.canais ?? []).includes(canal)) ?? (d.custo_frases ?? []).find((f) => !(f.canais ?? []).length);
  const pontos = semRepetir([...ord.map((x) => preencher(x.p.custo)).filter(Boolean).slice(0, 3), ...(d.custo_gerais ?? []).map(preencher)]).slice(0, 4);
  ED.ap.custo = { frase: preencher(fr?.frase ?? ""), pontos };
}

// ---------- Página 7: como entregamos ----------
function opcoesProva() {
  const e = escolhidos();
  const ops = (ESTADO.biblioteca.prova?.opcoes ?? []).filter((o) => !(o.servicos ?? []).length || o.servicos.some((s) => e.includes(s)));
  const especificas = ordemServicos().flatMap((id) => ops.filter((o) => (o.servicos ?? []).includes(id)));
  return semRepetir([...especificas, ...ops.filter((o) => !(o.servicos ?? []).length)], (o) => o.titulo);
}
function montarProva() {
  const ops = opcoesProva();
  const umPorServico = ordemServicos().map((id) => ops.find((o) => (o.servicos ?? []).includes(id))).filter(Boolean);
  const pick = semRepetir([...umPorServico, ...ops.filter((o) => !(o.servicos ?? []).length)], (o) => o.titulo).slice(0, 3);
  ED.ap.prova ??= {};
  ED.ap.prova.alternativa = pick.map((o) => ({ titulo: preencher(o.titulo), texto: preencher(o.texto) }));
}

// ---------- Página 9: 30/60/90 ----------
const FASES = ["d30", "d60", "d90"];
function candidatosEtapa(i) {
  const et = ESTADO.biblioteca.etapas ?? {}, e = et.servicos ?? {};
  const porServico = ordemServicos().map((id) => ({ id, itens: (e[id]?.[FASES[i]] ?? []).map(preencher) }));
  const comum = (et.comum?.[FASES[i]] ?? []).map(preencher);
  return porServico.length && comum.length ? [{ id: "geral", itens: comum }, ...porServico] : porServico;
}
function montarPlano() {
  const subs = ESTADO.biblioteca.etapas?.subtitulos ?? [];
  ED.ap.plano = [0, 1, 2].map((i) => ({
    periodo: ED.ap.plano?.[i]?.periodo || `${(i + 1) * 30} dias`,
    subtitulo: subs[i] ?? "",
    itens: intercalar(candidatosEtapa(i).map((c) => c.itens), 5),
  }));
}

// ---------- Página 10: o que recebem ----------
const PLANOS_TRAFEGO = [["essencial", "Essencial"], ["performance", "Performance"], ["escala", "Escala"], ["enterprise", "Enterprise"]];
function candidatosEntrega() {
  const e = ESTADO.biblioteca.escopos?.servicos ?? {};
  const plano = ED.ap.entrega?.plano_trafego || "essencial";
  return ordemServicos().map((id) => {
    const b = e[id] ?? {}, p = id === "trafego" ? (b.planos?.[plano] ?? {}) : {};
    return {
      id,
      itens: [...(p.itens ?? []), ...(b.itens ?? [])].map(preencher),
      como_funciona: [...(p.como_funciona ?? []), ...(b.como_funciona ?? [])].map(preencher),
      // "exceto": some quando aquele serviço também está sendo oferecido.
      nao_incluso: (b.nao_incluso ?? []).filter((x) => !(x?.exceto && escolhidos().includes(x.exceto))).map((x) => preencher(x?.texto ?? x)),
    };
  });
}
function montarEntrega() {
  const c = candidatosEntrega();
  ED.ap.entrega ??= {};
  ED.ap.entrega.itens = intercalar(c.map((x) => x.itens), 9);
  ED.ap.entrega.como_funciona = intercalar(c.map((x) => x.como_funciona), 4);
  ED.ap.entrega.nao_incluso = intercalar(c.map((x) => x.nao_incluso), 4);
}
// Opções de uma lista (página 9 e 10): marcar inclui, desmarcar tira.
function opcoesDeLista(cam, candidatos, max) {
  const atual = () => (pegar(ED.ap, cam) ?? []).filter((x) => x?.trim?.());
  return candidatos.flatMap((c) => c.itens.map((t) => ({
    texto: t, etiqueta: nomeCurto(c.id), on: atual().includes(t),
    aoMudar: (v) => {
      const lista = atual();
      if (v) { if (lista.length >= max) { avisar(`No máximo ${max} itens aqui, para caber na página.`); return desenharForm(); } pôr(ED.ap, cam, [...lista, t]); }
      else pôr(ED.ap, cam, lista.filter((x) => x !== t));
      mudou(); desenharForm();
    },
  })));
}

// ---------- Página 11: horários da reunião (calendário + hora, checando a agenda) ----------
// Guarda o texto que vai no PDF ("Terça, 15/12 às 18h") e a data/hora em proximo_passo.horarios_iso.
const DIAS_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const DURACAO_REUNIAO = 30; // minutos reservados para cada opção
const doisDig = (n) => String(n).padStart(2, "0");
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())}`; };
const minutosDe = (hhmm) => { const [hh, mm] = String(hhmm).split(":").map(Number); return hh * 60 + (mm || 0); };
const horaTexto = (min) => `${doisDig(Math.floor(min / 60))}:${doisDig(min % 60)}`;
function textoHorario(data, hora) {
  const [a, m, d] = data.split("-").map(Number);
  const [hh, mm] = hora.split(":");
  return `${DIAS_SEMANA[new Date(a, m - 1, d).getDay()]}, ${doisDig(d)}/${doisDig(m)} às ${Number(hh)}h${mm !== "00" ? mm : ""}`;
}
const AGENDA = new Map(); // data → reuniões do usuário (cache da sessão)
async function reunioesDoDia(data) {
  if (!AGENDA.has(data)) AGENDA.set(data, api("GET", `${BASE}/api/agenda?data=${data}`).then((r) => r.reunioes).catch(() => []));
  return AGENDA.get(data);
}
function conflitos(reunioes, hora) {
  const ini = minutosDe(hora), fim = ini + DURACAO_REUNIAO;
  return reunioes.filter((r) => r.horario && minutosDe(r.horario) < fim && ini < minutosDe(r.horario) + (r.duracao_min || 60));
}
function campoHorario(i) {
  const pp = (ED.ap.proximo_passo ??= {});
  if (!Array.isArray(pp.horarios)) pp.horarios = ["", ""];
  if (!Array.isArray(pp.horarios_iso)) pp.horarios_iso = ["", ""];
  const [dataIni, horaIni] = (pp.horarios_iso[i] || "").split("T");
  const data = h("input", { type: "date", min: hojeISO(), "aria-label": `Dia da opção ${i + 1}` });
  const hora = h("input", { type: "time", step: 900, "aria-label": `Hora da opção ${i + 1}` });
  data.value = dataIni || ""; hora.value = horaIni || "";
  const texto = h("div", { class: "dica" });
  const agenda = h("div", { class: "agenda-dia" });
  const mostrarTexto = () => texto.replaceChildren(pp.horarios[i]
    ? h("span", {}, "No PDF: ", h("b", {}, pp.horarios[i]), !pp.horarios_iso[i] ? " (texto antigo: escolha o dia e a hora para trocar)" : "")
    : "Escolha o dia e a hora.");

  async function mostrarAgenda() {
    if (!data.value) return agenda.replaceChildren();
    const reunioes = await reunioesDoDia(data.value);
    const avisos = [];
    const [a, m, d] = data.value.split("-").map(Number);
    const semana = new Date(a, m - 1, d).getDay();
    if (data.value < hojeISO()) avisos.push(h("div", { class: "conflito" }, "⚠ Essa data já passou."));
    if (semana === 0 || semana === 6) avisos.push(h("div", { class: "atencao" }, "Fim de semana: confira se é isso mesmo."));
    if (hora.value) {
      for (const r of conflitos(reunioes, hora.value)) {
        avisos.push(h("div", { class: "conflito" }, `⚠ Conflito com sua reunião das ${r.horario}: ${r.titulo}${r.cliente ? " (" + r.cliente + ")" : ""}.`));
      }
      const outra = pp.horarios_iso[1 - i];
      if (outra && outra === `${data.value}T${hora.value}`) avisos.push(h("div", { class: "atencao" }, "As duas opções estão no mesmo horário."));
    }
    // Horários livres do dia (8h às 18h, de hora em hora), sem bater com as suas reuniões
    const agora = new Date();
    const livres = [];
    for (let min = 8 * 60; min <= 18 * 60; min += 60) {
      if (data.value === hojeISO() && min <= agora.getHours() * 60 + agora.getMinutes()) continue;
      if (!conflitos(reunioes, horaTexto(min)).length) livres.push(min);
    }
    agenda.replaceChildren(
      ...avisos,
      h("div", { class: "rot" }, reunioes.length ? "Suas reuniões nesse dia:" : "Nenhuma reunião sua nesse dia."),
      reunioes.length ? h("ul", { class: "lista-reunioes" }, reunioes.map((r) => h("li", {},
        r.horario ? `${r.horario}–${horaTexto(minutosDe(r.horario) + (r.duracao_min || 60))}` : "sem horário", " · ", r.titulo, r.cliente ? ` (${r.cliente})` : ""))) : "",
      livres.length ? h("div", { class: "chips", style: "margin-top:6px" },
        h("span", { class: "rot", style: "align-self:center" }, "Livres:"),
        livres.map((min) => h("button", { class: "chip" + (hora.value === horaTexto(min) ? " on" : ""), type: "button",
          onclick: () => { hora.value = horaTexto(min); atualizar(); } }, `${min / 60}h`))) : h("div", { class: "rot" }, "Sem horário livre entre 8h e 18h."));
  }
  function atualizar() {
    if (data.value && hora.value) {
      pp.horarios_iso[i] = `${data.value}T${hora.value}`;
      pp.horarios[i] = textoHorario(data.value, hora.value);
      mudou();
    }
    mostrarTexto(); mostrarAgenda();
  }
  data.addEventListener("change", atualizar);
  hora.addEventListener("change", atualizar);
  mostrarTexto(); mostrarAgenda();
  return h("div", { class: "campo" }, h("label", {}, `Horário — opção ${i + 1}`), h("div", { class: "data-hora" }, data, hora), texto, agenda);
}

function desenharForm() {
  const ap = ED.ap, bib = ESTADO.biblioteca, p = PASSOS[ED.passo];
  const mesmoPasso = ED.ultimoPasso === ED.passo, rolagem = window.scrollY;
  ED.ultimoPasso = ED.passo;
  const corpo = [];
  switch (ED.passo) {
    case 0:
      corpo.push(
        campoTexto("Nome da empresa", "empresa.nome"),
        h("div", { class: "duas" }, campoTexto("Segmento", "empresa.segmento"), campoTexto("Cidade", "empresa.cidade", { placeholder: "Ex.: Campinas – SP" })),
        h("div", { class: "duas" }, campoTexto("Quem pediu (nome)", "contato_cliente.nome"), campoTexto("Cargo", "contato_cliente.cargo")),
        campoTexto("Data", "data", { placeholder: "Ex.: dezembro de 2026" }),
        campoServicosRapido(),
        campoTexto("Promessa da capa", "capa.promessa", { area: true, placeholder: "Clique num dos títulos prontos abaixo ou escreva o seu", dica: DICA_DESTAQUE }),
        sugestoesDeTitulo());
      break;
    case 1:
      corpo.push(
        campoTexto("Título (opcional)", "diagnostico.titulo", { placeholder: `O que vimos na ${ap.empresa?.nome ?? "empresa"}` }),
        blocoProblemas(),
        h("h3", { style: "margin-top:22px" }, "Cartões da página (ajuste o texto se quiser)"),
        h("datalist", { id: "canais" }, ["Site", "Google e Maps", "Google Meu Negócio", "Instagram", "Anúncios", "WhatsApp", "Concorrentes"].map((c) => h("option", { value: c }))),
        campoRepetido("Cartões do diagnóstico (até 6)", "diagnostico.itens", [
          (b) => h("div", { class: "duas" },
            (() => { const c = campoTexto("Canal", b + ".canal"); c.querySelector("input").setAttribute("list", "canais"); return c; })(),
            (() => {
              const sel = h("select", { onchange: (e) => { pôr(ap, b + ".situacao", e.target.value); mudou(); } },
                h("option", { value: "critico" }, "🔴 Precisa de ação"), h("option", { value: "atencao" }, "🟡 Pode melhorar"), h("option", { value: "ok" }, "🟢 Bom"));
              sel.value = pegar(ap, b + ".situacao") ?? "atencao";
              return h("div", { class: "campo" }, h("label", {}, "Situação"), sel);
            })()),
          (b) => campoTexto("O que vimos", b + ".achado", { area: true, dica: "Só o que foi visto de verdade. " + DICA_DESTAQUE }),
        ], { canal: "", situacao: "atencao", achado: "" }, { max: 6, nomeItem: "Cartão" }));
      break;
    case 2: {
      const temVaz = () => (ap.vazamentos ?? []).some((v) => v?.titulo?.trim());
      autoUmaVez("vaz", temVaz, () => problemasMarcados().length > 0, montarVazamentos);
      if (!problemasMarcados().length) corpo.push(aviso("Dica: marque os problemas na página 2 e os vazamentos vêm prontos."));
      corpo.push(
        botaoAuto("Montar a partir do diagnóstico", temVaz, montarVazamentos),
        campoRepetido("Vazamentos (3 a 5)", "vazamentos", [
          (b) => campoTexto("Título", b + ".titulo", { placeholder: "Ex.: Não aparece quando o cliente procura" }),
          (b) => campoTexto("Explicação", b + ".texto", { area: true, linhas: 2 }),
        ], { titulo: "", texto: "" }, { max: 5, nomeItem: "Vazamento" }),
        listaOpcoes("Outras opções (marque para incluir)", sugestoesVazamento().map((s) => ({
          texto: s.titulo + " — " + s.texto, etiqueta: s.geral ? "geral" : "", on: (ap.vazamentos ?? []).some((v) => v.titulo === s.titulo),
          aoMudar: (v) => {
            const atual = (ap.vazamentos ?? []).filter((x) => x?.titulo?.trim());
            if (v) { if (atual.length >= 5) { avisar("No máximo 5 vazamentos."); return desenharForm(); } ap.vazamentos = [...atual, { titulo: s.titulo, texto: s.texto }]; }
            else ap.vazamentos = atual.filter((x) => x.titulo !== s.titulo);
            mudou(); desenharForm();
          },
        }))));
      break;
    }
    case 3: {
      const d = bib.diagnostico ?? {};
      autoUmaVez("custo", () => !!(ap.custo?.frase ?? "").trim(), () => true, montarCusto);
      const marcados = ordenarProblemas(problemasMarcados());
      const pontosOp = semRepetir([...marcados.map((x) => preencher(x.p.custo)).filter(Boolean), ...(d.custo_gerais ?? []).map(preencher)]);
      corpo.push(
        botaoAuto("Montar a partir do diagnóstico", () => !!(ap.custo?.frase ?? "").trim(), montarCusto),
        campoTexto("Frase principal", "custo.frase", { area: true, dica: DICA_DESTAQUE }),
        listaOpcoes("Outras frases (marque para usar)", (d.custo_frases ?? []).map((f) => preencher(f.frase)).map((f) => ({
          texto: f, on: ap.custo?.frase === f, aoMudar: (v) => { if (v) { pôr(ap, "custo.frase", f); mudou(); desenharForm(); } else desenharForm(); },
        }))),
        campoLinhas("Pontos", "custo.pontos", { dica: "Uma frase por linha. Não invente números." }),
        listaOpcoes("Pontos prontos (marque para incluir)", pontosOp.map((t) => ({
          texto: t, on: (ap.custo?.pontos ?? []).includes(t),
          aoMudar: (v) => {
            const atual = (ap.custo?.pontos ?? []).filter((x) => x?.trim?.());
            if (v) { if (atual.length >= 5) { avisar("No máximo 5 pontos, para caber na página."); return desenharForm(); } pôr(ap, "custo.pontos", [...atual, t]); }
            else pôr(ap, "custo.pontos", atual.filter((x) => x !== t));
            mudou(); desenharForm();
          },
        }))));
      break;
    }
    case 4:
      if (!ap.metodo_aplicacao || typeof ap.metodo_aplicacao !== "object") ap.metodo_aplicacao = {};
      (bib.metodo.etapas ?? []).forEach((e, i) => corpo.push(h("div", { class: "item" },
        h("div", { class: "item-topo" }, `${i + 1}. ${e.nome}`),
        h("div", { class: "dica", style: "margin-bottom:8px;color:#8a8a92" }, e.descricao),
        campoTexto("Como vale para esta empresa (opcional)", "metodo_aplicacao." + e.nome))));
      break;
    case 5: {
      if (!Array.isArray(ap.operacao)) ap.operacao = [];
      (bib.servicos.servicos ?? []).forEach((s) => {
        const atual = ap.operacao.find((o) => o.servico === s.id);
        const ta = h("textarea", { rows: 2, placeholder: s.resultado, oninput: (e) => { atual.resultado = e.target.value; mudou(); } });
        ta.value = atual?.resultado ?? "";
        corpo.push(h("label", { class: "marcar" + (atual ? " ligado" : "") },
          h("input", { type: "checkbox", checked: !!atual, onchange: (e) => {
            if (e.target.checked) { const ordem = (bib.servicos.servicos ?? []).map((x) => x.id); ap.operacao.push({ servico: s.id, resultado: "" }); ap.operacao.sort((a, b) => ordem.indexOf(a.servico) - ordem.indexOf(b.servico)); }
            else ap.operacao = ap.operacao.filter((o) => o.servico !== s.id);
            mudou(); desenharForm();
          } }),
          h("div", { style: "flex:1" },
            h("div", { class: "titulo" }, s.nome, s.foco && h("span", { class: "foco" }, "foco")),
            h("div", { class: "descr" }, s.etapa + " · " + s.resultado),
            atual && h("div", {}, h("div", { class: "dica", style: "margin-top:8px" }, "Resultado para esta empresa (em branco = usa o texto padrão acima):"), ta))));
      });
      break;
    }
    case 6: {
      if (!ap.prova) ap.prova = {};
      if (!Array.isArray(ap.prova.cases)) ap.prova.cases = [];
      const servicosEscolhidos = (ap.operacao ?? []).map((o) => o.servico);
      corpo.push(h("div", { class: "rot", style: "margin-bottom:8px" }, "Cases (até 3)"));
      if (!bib.cases.length) corpo.push(h("p", { class: "dica-pagina" }, "Nenhum case cadastrado ainda. Cadastre na aba Biblioteca."));
      bib.cases.forEach((c) => {
        const marcado = ap.prova.cases.includes(c.id);
        const combina = (c.servicos ?? []).some((s) => servicosEscolhidos.includes(s));
        corpo.push(h("label", { class: "marcar" + (marcado ? " ligado" : "") },
          h("input", { type: "checkbox", checked: marcado, onchange: (e) => {
            if (e.target.checked) { if (ap.prova.cases.length >= 3) { avisar("No máximo 3 cases."); e.target.checked = false; return; } ap.prova.cases.push(c.id); }
            else ap.prova.cases = ap.prova.cases.filter((x) => x !== c.id);
            mudou(); desenharForm();
          } }),
          h("div", {},
            h("div", { class: "titulo" }, c.cliente || c.id, combina && h("span", { class: "foco" }, "mesmo serviço")),
            h("div", { class: "descr" }, c.resultado || ""),
            !c.autorizado && h("div", { class: "descr", style: "color:var(--alerta)" }, "Sem autorização do cliente: não pode ir no PDF final."))));
      });
      if (!ap.prova.cases.length) {
        const temAlt = () => (ap.prova.alternativa ?? []).some((a) => a?.titulo?.trim());
        autoUmaVez("prova", temAlt, () => true, montarProva);
        corpo.push(h("h3", { style: "margin-top:18px" }, "Sem case: processo e entrega"),
          botaoAuto("Escolher pelos serviços", temAlt, montarProva),
          listaOpcoes("Opções prontas (até 3)", opcoesProva().map((o) => {
            const t = preencher(o.titulo), x = preencher(o.texto);
            return {
              texto: `**${t}** — ${x}`, etiqueta: (o.servicos ?? []).length ? o.servicos.map(nomeCurto).join(", ") : "geral",
              on: (ap.prova.alternativa ?? []).some((a) => a.titulo === t),
              aoMudar: (v) => {
                const atual = (ap.prova.alternativa ?? []).filter((a) => a?.titulo?.trim());
                if (v) { if (atual.length >= 3) { avisar("No máximo 3 cartões. Desmarque um antes."); return desenharForm(); } ap.prova.alternativa = [...atual, { titulo: t, texto: x }]; }
                else ap.prova.alternativa = atual.filter((a) => a.titulo !== t);
                mudou(); desenharForm();
              },
            };
          })),
          campoTexto("Título", "prova.titulo", { placeholder: "Como entregamos" }),
          campoRepetido("Cartões", "prova.alternativa", [
            (b) => campoTexto("Título", b + ".titulo"),
            (b) => campoTexto("Texto", b + ".texto", { area: true, linhas: 2 }),
          ], { titulo: "", texto: "" }, { max: 3, nomeItem: "Cartão" }));
      }
      break;
    }
    case 7: {
      if (!Array.isArray(ap.equipe)) ap.equipe = [];
      corpo.push(h("div", { class: "rot", style: "margin-bottom:8px" }, "Quem está no projeto"));
      bib.equipe.forEach((pess) => {
        const marcado = ap.equipe.includes(pess.id);
        corpo.push(h("label", { class: "marcar" + (marcado ? " ligado" : "") },
          h("input", { type: "checkbox", checked: marcado, onchange: (e) => {
            const ordem = bib.equipe.map((x) => x.id);
            ap.equipe = e.target.checked ? [...ap.equipe, pess.id].sort((a, b) => ordem.indexOf(a) - ordem.indexOf(b)) : ap.equipe.filter((x) => x !== pess.id);
            mudou(); desenharForm();
          } }),
          h("div", {}, h("div", { class: "titulo" }, pess.nome), h("div", { class: "descr" }, `${pess.funcao} · ${pess.responsabilidade ?? ""}`))));
      });
      const sel = h("select", { onchange: (e) => { ap.remetente = e.target.value; mudou(); } }, bib.equipe.map((x) => h("option", { value: x.id }, x.nome)));
      sel.value = ap.remetente ?? "";
      corpo.push(h("div", { class: "campo", style: "margin-top:16px" }, h("label", {}, "Quem assina a apresentação"), sel));
      break;
    }
    case 8: {
      const temPlano = () => (ap.plano ?? []).some((f) => (f?.itens ?? []).some((x) => x?.trim?.()));
      if (!escolhidos().length) corpo.push(aviso("Marque os serviços (capa ou página 6) e o plano vem pronto."));
      autoUmaVez("plano", temPlano, () => escolhidos().length > 0, montarPlano);
      if (!Array.isArray(ap.plano)) ap.plano = [];
      corpo.push(botaoAuto("Montar a partir dos serviços", temPlano, montarPlano));
      for (let i = 0; i < 3; i++) {
        if (!ap.plano[i]) ap.plano[i] = { periodo: `${(i + 1) * 30} dias`, subtitulo: "", itens: [] };
        corpo.push(h("div", { class: "item" },
          h("div", { class: "duas" }, campoTexto("Período", `plano.${i}.periodo`), campoTexto("Subtítulo", `plano.${i}.subtitulo`)),
          campoLinhas("O que acontece", `plano.${i}.itens`, { linhas: 4, dica: "Uma por linha. Até 5 para caber bem." }),
          h("details", { class: "canal" }, h("summary", {}, "Etapas prontas dos serviços"),
            listaOpcoes(null, opcoesDeLista(`plano.${i}.itens`, candidatosEtapa(i), 6)))));
      }
      break;
    }
    case 9: {
      const temEnt = () => (ap.entrega?.itens ?? []).some((x) => x?.trim?.());
      if (!escolhidos().length) corpo.push(aviso("Marque os serviços (capa ou página 6) e esta página vem pronta."));
      autoUmaVez("entrega", temEnt, () => escolhidos().length > 0, montarEntrega);
      const cand = candidatosEntrega();
      const secoes = [["O que está incluído", "entrega.itens", "itens", 10, 5], ["Como funciona", "entrega.como_funciona", "como_funciona", 5, 3], ["Não está incluso", "entrega.nao_incluso", "nao_incluso", 5, 3]];
      corpo.push(
        h("p", { class: "dica-pagina", style: "color:var(--amarelo)" }, "Esta apresentação não mostra preço. Se aparecer R$, o PDF final não é gerado."));
      if (escolhidos().includes("trafego")) {
        const sel = h("select", { onchange: (e) => {
          ap.entrega ??= {}; ap.entrega.plano_trafego = e.target.value;
          if (!temEnt() || confirm("Atualizar a lista com o escopo deste plano? O que você escreveu nesta página será trocado.")) montarEntrega();
          mudou(); desenharForm();
        } }, PLANOS_TRAFEGO.map(([v, n]) => h("option", { value: v }, n)));
        sel.value = ap.entrega?.plano_trafego || "essencial";
        corpo.push(h("div", { class: "campo" }, h("label", {}, "Tráfego Pago: plano de referência"), sel,
          h("div", { class: "dica" }, "Define o escopo (plataformas, campanhas, landing pages). O nome do plano e o preço não aparecem no PDF.")));
      }
      corpo.push(
        botaoAuto("Montar a partir dos serviços", temEnt, montarEntrega),
        campoTexto("Título", "entrega.titulo", { placeholder: "O que vocês recebem" }),
        ...secoes.map(([rot, cam, k, max, linhas]) => h("div", {},
          campoLinhas(rot, cam, { linhas }),
          h("details", { class: "canal" }, h("summary", {}, "Opções prontas dos serviços"),
            listaOpcoes(null, opcoesDeLista(cam, cand.map((c) => ({ id: c.id, itens: c[k] })), max))))),
        campoTexto("Frase do investimento", "entrega.frase_investimento", { area: true, linhas: 2, placeholder: "O investimento é apresentado na reunião, sob medida para o que vocês precisam.", dica: DICA_DESTAQUE }));
      break;
    }
    case 10:
      corpo.push(
        campoTexto("Ação", "proximo_passo.acao", { area: true, linhas: 2, placeholder: "Uma reunião de ==20 minutos== para apresentar o diagnóstico e a proposta.", dica: DICA_DESTAQUE }),
        campoHorario(0), campoHorario(1),
        campoTexto("Como responder", "proximo_passo.resposta", { placeholder: "Basta me enviar uma mensagem com a melhor opção da sua agenda e marcamos uma reunião.", dica: "Em branco, o PDF usa esse texto padrão." }));
      break;
    case 11: {
      const ct = bib.owlin.contato ?? {};
      const quem = bib.equipe.find((x) => x.id === ap.remetente);
      corpo.push(h("div", { class: "item" },
        h("p", {}, "Instagram: ", h("b", {}, ct.instagram ?? "—")), h("p", {}, "Site: ", h("b", {}, ct.site ?? "—")),
        h("p", {}, "WhatsApp: ", h("b", {}, ct.whatsapp ?? "—")), h("p", {}, "E-mail: ", h("b", {}, ct.email ?? "—")),
        h("p", {}, "Assinatura: ", h("b", {}, `${quem?.nome ?? "—"}, OWLIN ${bib.owlin.ano ?? ""}`))),
        h("div", { class: "linha-botoes" },
          h("button", { class: "btn peq", onclick: () => irPara("biblioteca") }, "Editar contatos na Biblioteca"),
          h("button", { class: "btn peq", onclick: () => irPasso(7) }, "Trocar quem assina")));
      break;
    }
  }
  document.getElementById("form").replaceChildren(
    h("h2", {}, `${String(ED.passo + 1).padStart(2, "0")} · ${p.nome}`),
    h("p", { class: "dica-pagina" }, p.dica), ...corpo,
    h("div", { class: "linha-botoes", style: "margin-top:18px;justify-content:space-between" },
      ED.passo > 0 ? h("button", { class: "btn", onclick: () => irPasso(ED.passo - 1) }, "‹ Anterior") : h("span"),
      ED.passo < PASSOS.length - 1 ? h("button", { class: "btn amarelo", onclick: () => irPasso(ED.passo + 1) }, "Próxima página ›") : h("button", { class: "btn amarelo", onclick: () => gerar(false) }, "Gerar rascunho")));
  if (mesmoPasso) window.scrollTo(0, rolagem);
}

// =====================================================================
// BIBLIOTECA
// =====================================================================
async function enviarImagem(destino, arquivo) {
  if (arquivo.size > 15 * 1024 * 1024) throw new Error("Imagem grande demais (máximo 15 MB).");
  return api("POST", BASE + "/api/upload", { destino, nome: arquivo.name, dados: await lerArquivo(arquivo) });
}

function telaBiblioteca() {
  const bib = ESTADO.biblioteca;
  // --- Contatos ---
  const contatos = structuredClone(bib.owlin.contato ?? {});
  const campoC = (rot, k) => { const i = h("input", { type: "text", oninput: (e) => (contatos[k] = e.target.value) }); i.value = contatos[k] ?? ""; return h("div", { class: "campo" }, h("label", {}, rot), i); };

  // --- Equipe ---
  const equipe = structuredClone(bib.equipe);
  const gradeEquipe = h("div", { class: "grade-equipe" });
  const desenharEquipe = () => gradeEquipe.replaceChildren(...equipe.map((p, i) => {
    const campoP = (rot, k) => { const inp = h("input", { type: "text", oninput: (e) => (p[k] = e.target.value) }); inp.value = p[k] ?? ""; return h("div", { class: "campo" }, h("label", {}, rot), inp); };
    return h("div", { class: "item" },
      h("div", { class: "pessoa-topo" },
        p.fotoUrl ? h("img", { class: "foto", src: p.fotoUrl }) : h("div", { class: "foto" }, iniciais(p.nome)),
        h("div", {},
          h("span", { class: "btn peq arquivo-btn" }, p.foto ? "Trocar foto" : "Pôr foto",
            h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: async (e) => {
              try { const r = await enviarImagem("equipe", e.target.files[0]); p.foto = r.arquivo; p.fotoUrl = r.url; desenharEquipe(); avisar("Foto enviada. Clique em “Salvar equipe”."); }
              catch (err) { avisar(err.message, "erro"); }
            } })),
          " ",
          h("button", { class: "btn peq perigo", onclick: () => { if (confirm(`Tirar ${p.nome || "esta pessoa"} da equipe?`)) { equipe.splice(i, 1); desenharEquipe(); } } }, "Remover"))),
      campoP("Nome", "nome"), campoP("Função", "funcao"), campoP("O que faz pelo cliente", "responsabilidade"));
  }));
  desenharEquipe();

  // --- Cases ---
  const listaCases = h("div", { class: "lista-cases" });
  const editorCase = h("div", {});
  const desenharCases = () => listaCases.replaceChildren(...(bib.cases.length ? bib.cases.map((c) =>
    h("div", { class: "marcar", style: "cursor:default" },
      h("div", { style: "flex:1" },
        h("div", { class: "titulo" }, c.cliente || c.id, " ", c.autorizado ? h("span", { class: "selo final" }, "autorizado") : h("span", { class: "selo" }, "sem autorização")),
        h("div", { class: "descr" }, c.resultado || "")),
      h("button", { class: "btn peq", onclick: () => abrirCase(c) }, "Editar"))) : [h("p", { class: "sub" }, "Nenhum case ainda.")]));
  const abrirCase = (original) => {
    const c = structuredClone(original ?? { cliente: "", segmento: "", cidade: "", servicos: [], autorizado: false, resultado: "", numeros: [], depoimento: { texto: "", autor: "" }, imagens: [], imagensUrl: [] });
    c.numeros ??= []; c.imagens ??= []; c.imagensUrl ??= []; c.depoimento ??= { texto: "", autor: "" }; c.servicos ??= [];
    const campoK = (rot, obj, k, area) => { const el = area ? h("textarea", { rows: 2, oninput: (e) => (obj[k] = e.target.value) }) : h("input", { type: "text", oninput: (e) => (obj[k] = e.target.value) }); el.value = obj[k] ?? ""; return h("div", { class: "campo" }, h("label", {}, rot), el); };
    const numerosBox = h("div", {});
    const desenharNumeros = () => numerosBox.replaceChildren(...c.numeros.map((n, i) => h("div", { class: "duas", style: "align-items:end" },
      campoK("Número", n, "valor"), h("div", { style: "display:flex;gap:8px;align-items:end" }, campoK("Legenda", n, "legenda"),
        h("button", { class: "btn peq perigo", style: "margin-bottom:16px", onclick: () => { c.numeros.splice(i, 1); desenharNumeros(); } }, "×")))),
      c.numeros.length < 3 ? h("button", { class: "btn peq", onclick: () => { c.numeros.push({ valor: "", legenda: "" }); desenharNumeros(); } }, "+ Número") : "");
    desenharNumeros();
    const imagensBox = h("div", {});
    const desenharImagens = () => imagensBox.replaceChildren(
      h("div", { class: "miniaturas" }, c.imagens.map((arq, i) => h("div", {}, h("img", { src: c.imagensUrl[i] }),
        h("button", { class: "btn peq perigo", onclick: () => { c.imagens.splice(i, 1); c.imagensUrl.splice(i, 1); desenharImagens(); } }, "×")))),
      h("span", { class: "btn peq arquivo-btn" }, "+ Print / foto",
        h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: async (e) => {
          try {
            if (!c.id) {
              if (!c.cliente?.trim()) { e.target.value = ""; return avisar("Escreva o nome do cliente antes de pôr imagens.", "erro"); }
              const r = await api("PUT", BASE + "/api/biblioteca/case", { ...c, imagensUrl: undefined }); c.id = r.id;
            }
            const r = await enviarImagem("case:" + c.id, e.target.files[0]); c.imagens.push(r.arquivo); c.imagensUrl.push(r.url); desenharImagens();
          } catch (err) { avisar(err.message, "erro"); }
        } })));
    desenharImagens();
    editorCase.replaceChildren(h("div", { class: "item" },
      h("h3", {}, original ? "Editar case" : "Novo case"),
      h("div", { class: "duas" }, campoK("Cliente", c, "cliente"), campoK("Segmento", c, "segmento")),
      campoK("Cidade", c, "cidade"),
      h("div", { class: "rot", style: "margin-bottom:6px" }, "Serviços que este case prova"),
      h("div", { class: "linha-botoes", style: "margin-bottom:14px" }, (bib.servicos.servicos ?? []).map((s) =>
        h("label", { class: "selo", style: "cursor:pointer;text-transform:none;letter-spacing:0;font-size:13px" },
          h("input", { type: "checkbox", checked: c.servicos.includes(s.id), onchange: (e) => { c.servicos = e.target.checked ? [...c.servicos, s.id] : c.servicos.filter((x) => x !== s.id); } }), " ", s.nome))),
      h("label", { class: "marcar" + (c.autorizado ? " ligado" : "") },
        h("input", { type: "checkbox", checked: c.autorizado, onchange: (e) => { c.autorizado = e.target.checked; e.target.closest(".marcar").classList.toggle("ligado", c.autorizado); } }),
        h("div", {}, h("div", { class: "titulo" }, "O cliente autorizou aparecer na apresentação"), h("div", { class: "descr" }, "Sem isso, o case não entra no PDF final."))),
      campoK("Resultado em uma frase", c, "resultado", true),
      h("div", { class: "rot", style: "margin-bottom:6px" }, "Números reais (até 3)"), numerosBox,
      campoK("Depoimento (opcional)", c.depoimento, "texto", true), campoK("Autor do depoimento", c.depoimento, "autor"),
      h("div", { class: "rot" }, "Prints e fotos (a primeira é a principal)"), imagensBox,
      h("div", { class: "linha-botoes", style: "margin-top:14px" },
        h("button", { class: "btn amarelo", onclick: async () => {
          if (!c.cliente?.trim()) return avisar("Escreva o nome do cliente.", "erro");
          const { imagensUrl, ...dados } = c;
          await api("PUT", BASE + "/api/biblioteca/case", dados); avisar("Case salvo."); await carregarEstado(); telaBiblioteca();
        } }, "Salvar case"),
        h("button", { class: "btn", onclick: () => editorCase.replaceChildren() }, "Cancelar"))));
    editorCase.scrollIntoView({ behavior: "smooth" });
  };
  desenharCases();

  $tela().replaceChildren(
    h("h2", {}, "Biblioteca"),
    h("p", { class: "sub" }, "O que é fixo da OWLIN e vale para todas as apresentações."),
    !ESTADO.ehAdmin && h("p", { class: "dica-pagina", style: "font-size:13px" }, "Só administradores salvam mudanças na Biblioteca."),
    h("div", { class: "secao" }, h("h2", {}, "Contatos da OWLIN"),
      h("div", { class: "duas" }, campoC("Instagram", "instagram"), campoC("Site", "site")),
      h("div", { class: "duas" }, campoC("WhatsApp", "whatsapp"), campoC("E-mail", "email")),
      h("button", { class: "btn amarelo", onclick: async () => { await api("PUT", BASE + "/api/biblioteca/contatos", contatos); avisar("Contatos salvos."); } }, "Salvar contatos")),
    h("div", { class: "secao" }, h("h2", {}, "Equipe"),
      h("p", { class: "sub" }, "Em cada apresentação você marca quem está no projeto."),
      gradeEquipe,
      h("div", { class: "linha-botoes", style: "margin-top:12px" },
        h("button", { class: "btn", onclick: () => { equipe.push({ id: "", nome: "", funcao: "", responsabilidade: "", foto: "" }); desenharEquipe(); } }, "+ Pessoa"),
        h("button", { class: "btn amarelo", onclick: async () => {
          if (equipe.some((p) => !p.nome?.trim())) return avisar("Toda pessoa precisa de nome.", "erro");
          await api("PUT", BASE + "/api/biblioteca/equipe", { pessoas: equipe }); avisar("Equipe salva."); await carregarEstado(); telaBiblioteca();
        } }, "Salvar equipe"))),
    h("div", { class: "secao" }, h("h2", {}, "Cases"),
      h("p", { class: "sub" }, "Prova real: prints, números e depoimentos. Só entram no PDF final com autorização do cliente."),
      listaCases,
      h("button", { class: "btn", onclick: () => abrirCase(null) }, "+ Novo case"),
      editorCase),
    ESTADO.ehAdmin && h("div", { class: "secao" }, h("h2", {}, "Importar do app antigo"), ...blocoImportar()));
}

// =====================================================================
// IMPORTAR (zip da pasta do app OWLIN Apresentações)
// =====================================================================
function blocoImportar() {
  const entrada = h("input", { type: "file", accept: ".zip,application/zip" });
  const botao = h("button", { class: "btn amarelo", onclick: async () => {
    const arq = entrada.files[0];
    if (!arq) return avisar("Escolha o arquivo .zip.", "erro");
    const fd = new FormData(); fd.append("arquivo", arq);
    botao.disabled = true; botao.textContent = "Importando…";
    try {
      const r = await api("POST", BASE + "/api/importar", fd);
      avisar(`Importado: ${r.biblioteca} arquivos da biblioteca e ${r.empresas.length} apresentações` +
        (r.ignoradas.length ? ` (${r.ignoradas.length} já existiam e não foram mexidas).` : "."));
      location.hash = "inicio"; rotear();
    } catch (e) { avisar(e.message, "erro"); }
    finally { botao.disabled = false; botao.textContent = "Importar"; }
  } }, "Importar");
  return [
    h("p", { class: "sub" }, "Envie o .zip da pasta do app (com as pastas biblioteca e empresas). A biblioteca é substituída; apresentações que já existem aqui não são mexidas."),
    h("div", { class: "linha-botoes" }, entrada, botao),
  ];
}
function telaImportar() {
  $tela().replaceChildren(
    h("h1", {}, "PDF Builder"),
    h("p", { class: "sub" }, "A biblioteca da OWLIN (textos, equipe, cases e logos) ainda não foi carregada."),
    ESTADO.ehAdmin
      ? h("div", { class: "secao" }, h("h2", {}, "Importar do app antigo"), ...blocoImportar())
      : h("div", { class: "vazio" }, "Peça a um administrador para importar a biblioteca."));
}

// Avisa se fechar a aba com algo ainda não salvo (o app salva sozinho logo depois de cada digitação).
window.addEventListener("beforeunload", (e) => { if (ED?.sujo) { salvarAgora(); e.preventDefault(); } });

rotear();
