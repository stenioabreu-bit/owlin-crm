// Pequenos comportamentos comuns a todas as telas do CRM (arquivo externo: a política de
// segurança das páginas não deixa rodar script escrito dentro do HTML em todas elas).

// Contador do expediente: volta para a mesma tela e o relógio anda sozinho
for (const f of document.querySelectorAll('form.expediente')) f.querySelector('[name=voltar]').value = location.pathname + location.search;
const relogio = document.querySelector('.expediente-tempo[data-segundos]');
if (relogio) {
  const inicio = Date.now() - Number(relogio.dataset.segundos) * 1000;
  const span = relogio.querySelector('span');
  const tic = () => { const s = Math.floor((Date.now() - inicio) / 1000); span.textContent = String(Math.floor(s / 3600)).padStart(2, '0') + ':' + String(Math.floor((s % 3600) / 60)).padStart(2, '0'); };
  setInterval(tic, 20000); tic();
}

// Atalhos do painel (#novo) já abrem o formulário de cadastro da tela
if (location.hash === '#novo') {
  const n = document.getElementById('novo');
  if (n && n.tagName === 'DETAILS') n.open = true;
}

// Link para um quadro recolhível (<details>, ex.: "Desqualificar" na ficha do lead): abre o quadro e
// rola até ele. Só o salto de âncora não abre o <details>, e parecia que o botão não fazia nada.
function abrirQuadroDoLink(hash) {
  const alvo = hash && hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
  if (!alvo || alvo.tagName !== 'DETAILS') return false;
  alvo.open = true;
  alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const campo = alvo.querySelector('input, select, textarea');
  if (campo) campo.focus({ preventScroll: true });
  return true;
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#"]');
  if (a && abrirQuadroDoLink(a.getAttribute('href'))) e.preventDefault();
});
abrirQuadroDoLink(location.hash);
