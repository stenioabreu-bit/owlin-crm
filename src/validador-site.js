// Varredura automática do site de um lead, feita deste servidor (sem APIs externas).
// Retorna { ok, erro?, checks } — cada check: { ok: boolean|null, detalhe }.
// null = não foi possível verificar.

const dns = require('dns').promises;
const net = require('net');
const { extrairContatos, juntarContatos } = require('./contatos-site');

const TEMPO_LIMITE = 12000;
const BOTS_IA = ['GPTBot', 'ClaudeBot', 'Claude-Web', 'Google-Extended', 'PerplexityBot', 'anthropic-ai'];

function normalizarUrl(site) {
  let s = String(site || '').trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { return new URL(s); } catch { return null; }
}

// Proteção contra SSRF: a varredura só visita endereços públicos da internet.
// Um "site" apontando para IP interno (localhost, 192.168.x, 10.x...) é recusado.
function ipPrivado(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  const v6 = ip.toLowerCase();
  return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd')
    || v6.startsWith('fe80') || v6.startsWith('::ffff:');
}

async function garantirHostPublico(url) {
  const host = url.hostname;
  if (/^(localhost|.+\.local|.+\.internal)$/i.test(host)) throw new Error('endereço interno não é validado');
  if (net.isIP(host)) {
    if (ipPrivado(host)) throw new Error('endereço interno não é validado');
    return;
  }
  const enderecos = await dns.lookup(host, { all: true });
  for (const e of enderecos) {
    if (ipPrivado(e.address)) throw new Error('endereço interno não é validado');
  }
}

async function buscar(url) {
  return fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TEMPO_LIMITE),
    headers: { 'user-agent': 'Mozilla/5.0 (compatible; OwlinDigital-validador/1.0)' }
  });
}

async function validarSite(site) {
  const url = normalizarUrl(site);
  if (!url) return { ok: false, erro: 'Endereço de site vazio ou inválido.', checks: {} };

  try {
    await garantirHostPublico(url);
  } catch (e) {
    return { ok: false, erro: 'O endereço aponta para a rede interna e não foi validado (proteção do servidor).', checks: {} };
  }

  const checks = {};
  let resposta, html = '';
  try {
    resposta = await buscar(url.href);
    html = (await resposta.text()).slice(0, 500000);
  } catch (e) {
    // https falhou: tenta http antes de dar o site como fora do ar
    try {
      url.protocol = 'http:';
      resposta = await buscar(url.href);
      html = (await resposta.text()).slice(0, 500000);
    } catch (e2) {
      return {
        ok: false,
        erro: 'Site não respondeu (fora do ar, domínio inexistente ou bloqueando acesso automático).',
        checks: { existe: { ok: false, detalhe: String(e2.message || e2).slice(0, 120) } }
      };
    }
  }

  const urlFinal = resposta.url || url.href;
  try {
    await garantirHostPublico(new URL(urlFinal));
  } catch {
    return { ok: false, erro: 'O site redirecionou para um endereço interno — validação interrompida (proteção do servidor).', checks: {} };
  }
  checks.existe = { ok: resposta.status < 400, detalhe: `HTTP ${resposta.status} em ${urlFinal}` };
  checks.https = { ok: urlFinal.startsWith('https://'), detalhe: urlFinal.startsWith('https://') ? 'com HTTPS' : 'sem HTTPS (só HTTP)' };

  const titulo = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  checks.titulo = { ok: !!(titulo && titulo.trim()), detalhe: titulo ? titulo.trim().slice(0, 90) : 'sem <title>' };
  const meta = /<meta[^>]+name=["']description["'][^>]*content=["'][^"']{10,}/i.test(html)
    || /<meta[^>]+content=["'][^"']{10,}["'][^>]*name=["']description["']/i.test(html);
  checks.meta_description = { ok: meta, detalhe: meta ? 'presente' : 'ausente ou vazia' };
  const viewport = /<meta[^>]+name=["']viewport["']/i.test(html);
  checks.responsivo = { ok: viewport, detalhe: viewport ? 'meta viewport presente' : 'sem meta viewport (provavelmente não responsivo)' };
  const analytics = /googletagmanager\.com|google-analytics\.com|gtag\(|GTM-[A-Z0-9]+/i.test(html);
  checks.analytics = { ok: analytics, detalhe: analytics ? 'GA/GTM detectado' : 'nenhum Google Analytics/Tag Manager detectado' };
  const pixel = /fbq\(|connect\.facebook\.net\/[^"']*fbevents\.js/i.test(html);
  checks.pixel_meta = { ok: pixel, detalhe: pixel ? 'Meta Pixel detectado' : 'sem Meta Pixel (ou carregado só pelo GTM)' };
  const schema = /application\/ld\+json|itemtype=["']https?:\/\/schema\.org/i.test(html);
  checks.schema = { ok: schema, detalhe: schema ? 'dados estruturados presentes' : 'sem dados estruturados (schema.org)' };

  // llms.txt e robots.txt na raiz do domínio final
  let origem;
  try { origem = new URL(urlFinal).origin; } catch { origem = url.origin; }
  try {
    const r = await buscar(origem + '/llms.txt');
    const corpo = r.status === 200 ? (await r.text()).slice(0, 2000) : '';
    const temLlms = r.status === 200 && corpo.trim().length > 0 && !/^\s*</.test(corpo);
    checks.llms_txt = { ok: temLlms, detalhe: temLlms ? 'llms.txt presente' : 'sem llms.txt' };
  } catch { checks.llms_txt = { ok: null, detalhe: 'não foi possível verificar' }; }
  try {
    const r = await buscar(origem + '/robots.txt');
    if (r.status === 200) {
      const corpo = (await r.text()).slice(0, 20000);
      const bloqueados = [];
      for (const bot of BOTS_IA) {
        const re = new RegExp(`user-agent:\\s*${bot}[\\s\\S]{0,200}?disallow:\\s*/\\s*$`, 'im');
        if (re.test(corpo)) bloqueados.push(bot);
      }
      checks.robots_ia = {
        ok: bloqueados.length === 0,
        detalhe: bloqueados.length === 0 ? 'robots.txt não bloqueia bots de IA' : 'bloqueia: ' + bloqueados.join(', ')
      };
    } else {
      checks.robots_ia = { ok: true, detalhe: 'sem robots.txt (nada bloqueado)' };
    }
  } catch { checks.robots_ia = { ok: null, detalhe: 'não foi possível verificar' }; }

  // Contatos (e-mail, telefone, WhatsApp, redes): da página inicial e, se faltar e-mail ou
  // telefone, da página de contato do próprio site
  let contatos = extrairContatos(html, urlFinal);
  const pagina = contatos.paginasContato[0];
  if (pagina && (!contatos.emails.length || !(contatos.telefones.length || contatos.whatsapp.length))) {
    try {
      const r = await buscar(pagina);
      await garantirHostPublico(new URL(r.url || pagina));
      if (r.status < 400) contatos = juntarContatos(contatos, extrairContatos((await r.text()).slice(0, 500000), r.url || pagina));
    } catch { /* sem a página de contato, fica o que veio da inicial */ }
  }
  delete contatos.paginasContato;

  return { ok: true, erro: null, checks, contatos };
}

// Regras sinal → produto sugerido. Editáveis aqui; a tela mostra o porquê de cada sugestão.
function sugerirProdutos(resultado, lead) {
  const s = [];
  const c = resultado.checks || {};
  const falhou = (k) => c[k] && c[k].ok === false;
  if (!lead.site || (c.existe && c.existe.ok === false)) {
    s.push({ produto: 'Criação de site', motivo: lead.site ? 'o site não responde' : 'o lead não tem site' });
    if (!lead.google_business) s.push({ produto: 'Google Meu Negócio', motivo: 'sem perfil informado' });
    return s;
  }
  const errosBasicos = ['https', 'titulo', 'meta_description', 'responsivo'].filter(falhou);
  if (errosBasicos.length >= 2) {
    s.push({ produto: 'Refatoração de site', motivo: 'erros básicos: ' + errosBasicos.join(', ') });
  }
  if (falhou('titulo') || falhou('meta_description') || falhou('schema')) {
    s.push({ produto: 'Pacote SEO', motivo: 'fundamentos de SEO ausentes (título, descrição ou dados estruturados)' });
  }
  if (falhou('llms_txt') || falhou('robots_ia')) {
    s.push({ produto: 'AEO / GEO (busca por IA)', motivo: 'site não preparado para buscadores de IA' });
  }
  if (falhou('analytics')) {
    s.push({ produto: 'Implantação GA4/GTM', motivo: 'sem medição instalada' });
  }
  if (!lead.google_business) {
    s.push({ produto: 'Google Meu Negócio', motivo: 'sem perfil informado no cadastro' });
  }
  if (s.length === 0) s.push({ produto: 'Pacote SEO (crescimento)', motivo: 'site saudável — oferta de evolução/posicionamento' });
  return s;
}

const ROTULOS_CHECKS = {
  existe: 'Site no ar',
  https: 'HTTPS',
  titulo: 'Título da página',
  meta_description: 'Meta description',
  responsivo: 'Responsivo (viewport)',
  analytics: 'Google Analytics / GTM',
  pixel_meta: 'Meta Pixel',
  schema: 'Dados estruturados (schema.org)',
  llms_txt: 'llms.txt (IA)',
  robots_ia: 'robots.txt libera bots de IA'
};

module.exports = { validarSite, sugerirProdutos, ROTULOS_CHECKS };
