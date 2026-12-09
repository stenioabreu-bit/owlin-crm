// Contatos de um lead achados no site dele (e-mail, telefone, WhatsApp, redes, Google Meu Negócio, CNPJ)
// e nas observações vindas da Pesquisa de Leads (sócios, contato na Receita). Usado pela validação do
// site para preencher os campos vazios do lead; nunca troca o que já está preenchido.

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_LIXO = /\.(png|jpe?g|gif|webp|svg|css|js)$|@(\d+x\.|sentry|wixpress|example\.|exemplo\.|email\.com$|dominio|seudominio|domain\.com$)/i;
const CNPJ_RE = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/;

function decodificar(html) {
  return String(html || '')
    .replace(/&#64;|&commat;/gi, '@').replace(/&#46;|&period;/gi, '.')
    .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
}

// Só os dígitos de um telefone brasileiro (sem +55), ou null se não parecer telefone
function digitosTelefone(v) {
  let d = String(v || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 || d.length === 11 ? d : null;
}

// DDDs que existem no Brasil
const DDDS = new Set(('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 '
  + '51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 '
  + '91 92 93 94 95 96 97 98 99').split(' '));

// 'celular' (DDD + 9 + 8 dígitos), 'fixo' (DDD + 2..5 + 7 dígitos), '0800' ou 'invalido'
function tipoTelefone(v) {
  const bruto = String(v || '').replace(/\D/g, '');
  if (/^0?[38]00/.test(bruto)) return '0800';
  const d = digitosTelefone(v);
  if (!d || !DDDS.has(d.slice(0, 2))) return 'invalido';
  if (d.length === 11) return d[2] === '9' ? 'celular' : 'invalido';
  return /[2-5]/.test(d[2]) ? 'fixo' : 'invalido';
}

// Link do WhatsApp (wa.me/55DDDNÚMERO) ou null se o número não pode ser de WhatsApp.
// Fixo só vale quando a própria empresa divulga como WhatsApp (WhatsApp Business no fixo).
function linkWhatsapp(v, { aceitaFixo = false } = {}) {
  const tipo = tipoTelefone(v);
  if (tipo === 'celular' || (aceitaFixo && tipo === 'fixo')) return 'https://wa.me/55' + digitosTelefone(v);
  return null;
}

function formatarTelefone(v) {
  const d = digitosTelefone(v);
  if (!d) return null;
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
}

function hrefs(html) {
  const lista = [];
  const re = /href\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(html))) lista.push(m[1].trim());
  return lista;
}

function urlDe(href, base) {
  try { return new URL(href, base); } catch { return null; }
}

// Perfil de rede social a partir de um link (ignora links de compartilhar, posts e embeds)
function perfilSocial(u) {
  const host = u.hostname.replace(/^(www\.|m\.|pt-br\.|br\.)/, '');
  const partes = u.pathname.split('/').filter(Boolean);
  const p0 = (partes[0] || '').toLowerCase();
  if (host === 'instagram.com') {
    if (!p0 || ['p', 'reel', 'reels', 'explore', 'stories', 'accounts', 'tv', 'share'].includes(p0)) return null;
    return ['instagram', `https://instagram.com/${partes[0]}`];
  }
  if (host === 'facebook.com' || host === 'fb.com') {
    if (!p0 || ['sharer', 'sharer.php', 'share', 'plugins', 'dialog', 'tr', 'login', 'events', 'watch', 'photo.php', 'hashtag'].includes(p0)) return null;
    if (p0 === 'profile.php') return u.searchParams.get('id') ? ['facebook', `https://facebook.com/profile.php?id=${u.searchParams.get('id')}`] : null;
    return ['facebook', `https://facebook.com/${partes[0]}`];
  }
  if (host === 'linkedin.com' && ['company', 'in', 'school'].includes(p0) && partes[1]) {
    return ['linkedin', `https://linkedin.com/${p0}/${partes[1]}`];
  }
  if (host === 'youtube.com') {
    if (p0.startsWith('@')) return ['youtube', `https://youtube.com/${partes[0]}`];
    if (['channel', 'c', 'user'].includes(p0) && partes[1]) return ['youtube', `https://youtube.com/${p0}/${partes[1]}`];
    return null;
  }
  if (host === 'tiktok.com' && p0.startsWith('@')) return ['tiktok', `https://tiktok.com/${partes[0]}`];
  if (host === 'g.page' || host === 'business.site' || host.endsWith('.business.site')
    || (host === 'maps.app.goo.gl') || (host === 'goo.gl' && p0 === 'maps')
    || (/^google\.[a-z.]+$/.test(host) && p0 === 'maps' && ['place', 'search'].includes((partes[1] || '').toLowerCase()))) {
    return ['google_business', u.href.slice(0, 300)];
  }
  return null;
}

// Tudo o que der para achar numa página
function extrairContatos(html, base) {
  const texto = decodificar(html);
  const r = { emails: [], telefones: [], whatsapp: [], redes: {}, cnpj: null, paginasContato: [] };
  const addUnico = (lista, v) => { if (v && !lista.includes(v)) lista.push(v); };
  let origem = null;
  try { origem = new URL(base).origin; } catch {}

  for (const h of hrefs(texto)) {
    const baixo = h.toLowerCase();
    if (baixo.startsWith('mailto:')) {
      const e = decodeURIComponent(h.slice(7).split('?')[0]).trim().toLowerCase();
      if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) && !EMAIL_LIXO.test(e)) addUnico(r.emails, e);
      continue;
    }
    if (baixo.startsWith('tel:')) { addUnico(r.telefones, formatarTelefone(h.slice(4))); continue; }
    const u = urlDe(h, base);
    if (!u) continue;
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'wa.me' || host === 'api.whatsapp.com' || host === 'web.whatsapp.com' || u.protocol === 'whatsapp:') {
      const numero = host === 'wa.me' ? u.pathname.slice(1) : u.searchParams.get('phone');
      addUnico(r.whatsapp, formatarTelefone(numero));
      continue;
    }
    const social = perfilSocial(u);
    if (social && !r.redes[social[0]]) { r.redes[social[0]] = social[1]; continue; }
    if (origem && u.origin === origem && /contato|contact|fale-?conosco|atendimento/i.test(u.pathname)) {
      u.hash = '';
      addUnico(r.paginasContato, u.href);
    }
  }

  // E-mails e telefones escritos no texto da página (sem link)
  const visivel = texto.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  for (const e of visivel.match(EMAIL_RE) || []) {
    const limpo = e.toLowerCase().replace(/\.$/, '');
    if (!EMAIL_LIXO.test(limpo)) addUnico(r.emails, limpo);
  }
  if (!r.telefones.length) {
    for (const m of visivel.match(/\(\d{2}\)\s?9?\d{4}[-\s.]\d{4}/g) || []) addUnico(r.telefones, formatarTelefone(m));
  }
  const cnpj = visivel.match(CNPJ_RE);
  if (cnpj) r.cnpj = cnpj[0];
  r.emails = r.emails.slice(0, 5);
  r.telefones = r.telefones.filter(Boolean).slice(0, 5);
  r.whatsapp = r.whatsapp.filter(Boolean).slice(0, 3);
  return r;
}

// Junta o que veio da página inicial com o da página de contato
function juntarContatos(a, b) {
  if (!b) return a;
  const uni = (x, y) => [...new Set([...(x || []), ...(y || [])])];
  return {
    emails: uni(a.emails, b.emails).slice(0, 5),
    telefones: uni(a.telefones, b.telefones).slice(0, 5),
    whatsapp: uni(a.whatsapp, b.whatsapp).slice(0, 3),
    redes: { ...b.redes, ...a.redes },
    cnpj: a.cnpj || b.cnpj,
    paginasContato: a.paginasContato
  };
}

// Nome de pessoa da Receita (CAIXA ALTA) em formato normal: "Marcelo Rodrigues Zacarkim"
function nomeProprio(s) {
  const minusculas = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return String(s).toLowerCase().split(/\s+/).filter(Boolean)
    .map((p, i) => (i > 0 && minusculas.has(p) ? p : p[0].toUpperCase() + p.slice(1))).join(' ');
}

// Linha "Campo: valor" das observações (como a importação da pesquisa grava)
function linhaObs(obs, campo) {
  const m = new RegExp(`^${campo}: (.+)$`, 'm').exec(obs || '');
  return m ? m[1].trim() : '';
}

// O que dá para tirar das observações da Pesquisa de Leads
function contatosDasObservacoes(obs) {
  const r = { nome: null, telefones: [], emails: [], instagram: null, whatsapp: null, whatsappOrigem: null };
  const socios = linhaObs(obs, 'Sócios');
  if (socios) {
    const lista = socios.split(';').map((s) => s.trim()).filter(Boolean);
    const escolhido = lista.find((s) => /administrador/i.test(s)) || lista[0];
    if (escolhido) r.nome = nomeProprio(escolhido.replace(/\(.*?\)/g, '').trim());
  }
  const zap = linhaObs(obs, 'WhatsApp').match(/\(?\d{2}\)?\s?9?\d{4}-?\d{4}/);
  if (zap && formatarTelefone(zap[0])) {
    r.whatsapp = formatarTelefone(zap[0]);
    r.whatsappOrigem = linhaObs(obs, 'Origem do WhatsApp') || 'pesquisa, não confirmado';
  }
  const receita = linhaObs(obs, 'Contato na Receita');
  for (const m of receita.match(/\(?\d{2}\)?\s?9?\d{4}-?\d{4}/g) || []) {
    const t = formatarTelefone(m);
    if (t && !r.telefones.includes(t)) r.telefones.push(t);
  }
  for (const e of receita.match(EMAIL_RE) || []) if (!r.emails.includes(e.toLowerCase())) r.emails.push(e.toLowerCase());
  const insta = linhaObs(obs, 'Instagram');
  if (insta) r.instagram = insta;
  return r;
}

// De onde veio o WhatsApp do lead. "Confirmado" = a própria empresa divulga ou alguém da equipe informou.
const ORIGEM_SITE = 'divulgado no site';
const ORIGEM_MANUAL = 'informado manualmente';
const ORIGEM_CELULAR = 'celular, não confirmado';
const ORIGEM_EQUIPE = 'confirmado pela equipe'; // alguém abriu no WhatsApp e o número existe
const whatsappConfirmado = (origem) => /divulgado no site|manual|confirmado pela equipe/i.test(origem || '');

// Decide o que preencher no lead: só campos vazios (o WhatsApp não confirmado pode ser trocado pelo
// que o site divulga). Devolve { campos, observacoesExtras, preenchidos }
const ROTULOS = {
  nome: 'nome do contato', email: 'e-mail', telefone: 'telefone', whatsapp: 'WhatsApp', instagram: 'Instagram',
  facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', google_business: 'Google Meu Negócio'
};

function planoPreenchimento(lead, site, obs) {
  const campos = {};
  const vazio = (k) => !String(lead[k] || '').trim();
  const dominio = (() => {
    try { return new URL(/^https?:/i.test(lead.site || '') ? lead.site : 'https://' + lead.site).hostname.replace(/^www\./, ''); } catch { return ''; }
  })();
  site = site || { emails: [], telefones: [], whatsapp: [], redes: {} };
  obs = obs || { telefones: [], emails: [] };

  if (vazio('nome') && obs.nome) campos.nome = obs.nome;
  const emails = [...site.emails].sort((a, b) => (dominio && b.endsWith('@' + dominio) ? 1 : 0) - (dominio && a.endsWith('@' + dominio) ? 1 : 0));
  const email = emails[0] || obs.emails[0];
  if (vazio('email') && email) campos.email = email;
  const telefone = site.telefones[0] || obs.telefones[0];
  if (vazio('telefone') && telefone) campos.telefone = telefone;
  for (const rede of ['instagram', 'facebook', 'linkedin', 'youtube', 'tiktok', 'google_business']) {
    const v = site.redes[rede] || (rede === 'instagram' ? obs.instagram : null);
    if (vazio(rede) && v) campos[rede] = v;
  }

  // WhatsApp: o link do próprio site vale mais que tudo; depois o que a pesquisa achou;
  // por último um celular do cadastro (fixo e 0800 não têm WhatsApp, salvo se a empresa divulga)
  const doSite = site.whatsapp.find((w) => linkWhatsapp(w, { aceitaFixo: true }));
  if (doSite && !whatsappConfirmado(lead.whatsapp_origem)) {
    if (doSite !== lead.whatsapp || lead.whatsapp_origem !== ORIGEM_SITE) {
      campos.whatsapp = doSite; campos.whatsapp_origem = ORIGEM_SITE;
    }
  } else if (vazio('whatsapp')) {
    const daPesquisa = obs.whatsapp && linkWhatsapp(obs.whatsapp, { aceitaFixo: whatsappConfirmado(obs.whatsappOrigem) });
    const celular = [campos.telefone, lead.telefone, ...site.telefones, ...obs.telefones].find((t) => tipoTelefone(t) === 'celular');
    if (daPesquisa) { campos.whatsapp = obs.whatsapp; campos.whatsapp_origem = obs.whatsappOrigem; }
    else if (celular) { campos.whatsapp = formatarTelefone(celular); campos.whatsapp_origem = ORIGEM_CELULAR; }
  }

  // O que não tem campo próprio vai para as observações (se ainda não estiver lá)
  const observacoesExtras = [];
  const atual = String(lead.observacoes || '');
  const outrosZap = site.whatsapp.filter((w) => w !== (campos.whatsapp || lead.whatsapp));
  if (outrosZap.length && !outrosZap.every((w) => atual.includes(w))) observacoesExtras.push(`Outros WhatsApp (site): ${outrosZap.join(', ')}`);
  const outrosEmails = emails.filter((e) => e !== (campos.email || lead.email));
  if (outrosEmails.length && !outrosEmails.every((e) => atual.includes(e))) observacoesExtras.push(`Outros e-mails (site): ${outrosEmails.join(', ')}`);
  if (site.cnpj && !atual.includes(site.cnpj)) observacoesExtras.push(`CNPJ (site): ${site.cnpj}`);

  const preenchidos = Object.keys(campos).filter((k) => ROTULOS[k]).map((k) => ROTULOS[k]);
  return { campos, observacoesExtras, preenchidos };
}

module.exports = {
  extrairContatos, juntarContatos, contatosDasObservacoes, planoPreenchimento, formatarTelefone,
  tipoTelefone, linkWhatsapp, whatsappConfirmado, ORIGEM_SITE, ORIGEM_MANUAL, ORIGEM_CELULAR, ORIGEM_EQUIPE
};
