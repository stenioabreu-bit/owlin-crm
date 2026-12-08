// Pequenos comportamentos comuns a todas as telas do CRM (arquivo externo: a política de
// segurança das páginas não deixa rodar script escrito dentro do HTML em todas elas).

// Atalhos do painel (#novo) já abrem o formulário de cadastro da tela
if (location.hash === '#novo') {
  const n = document.getElementById('novo');
  if (n && n.tagName === 'DETAILS') n.open = true;
}
