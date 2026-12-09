// Funil de leads: arrastar um cartão para outra coluna muda a etapa do lead.
(function () {
  const funil = document.querySelector('.funil');
  if (!funil || !funil.dataset.podeEditar) return;
  let arrastando = null;

  funil.addEventListener('dragstart', (e) => {
    const c = e.target.closest('.cartao-lead');
    if (!c) return;
    arrastando = c;
    c.classList.add('arrastando');
    e.dataTransfer.effectAllowed = 'move';
  });
  funil.addEventListener('dragend', () => {
    if (arrastando) arrastando.classList.remove('arrastando');
    funil.querySelectorAll('.alvo').forEach((x) => x.classList.remove('alvo'));
    arrastando = null;
  });
  funil.addEventListener('dragover', (e) => {
    const col = e.target.closest('.coluna-funil');
    if (!col || !arrastando) return;
    e.preventDefault();
    funil.querySelectorAll('.alvo').forEach((x) => x !== col && x.classList.remove('alvo'));
    col.classList.add('alvo');
  });
  funil.addEventListener('drop', async (e) => {
    const col = e.target.closest('.coluna-funil');
    if (!col || !arrastando) return;
    e.preventDefault();
    const cartao = arrastando;
    const de = cartao.closest('.coluna-funil');
    const status = col.dataset.status;
    if (de === col) return;

    // Ganhou e ainda não é cliente: oferece cadastrar como cliente na hora
    if (status === 'ganho' && !cartao.dataset.cliente &&
        confirm('Negócio fechado! Cadastrar este lead como cliente agora?')) {
      const f = document.createElement('form');
      f.method = 'post'; f.action = '/comercial/' + cartao.dataset.id + '/converter';
      document.body.append(f); f.submit();
      return;
    }
    const r = await fetch('/comercial/' + cartao.dataset.id + '/status', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: 'status=' + encodeURIComponent(status)
    }).catch(() => null);
    if (!r || !r.ok) { alert('Não consegui mudar a etapa. Recarregue a página e tente de novo.'); return; }
    // move o cartão e atualiza as contagens
    const lista = col.querySelector('.cartoes-funil');
    lista.querySelector('.vazio-coluna')?.remove();
    lista.prepend(cartao);
    for (const [c, d] of [[de, -1], [col, 1]]) {
      const n = c.querySelector('.contagem');
      n.textContent = Number(n.textContent) + d;
    }
  });
})();

// Lista: marcar leads para excluir vários de uma vez (só administrador vê)
(function () {
  const form = document.getElementById('excluir-leads');
  if (!form) return;
  const todos = document.getElementById('marcar-todos');
  const caixas = () => [...form.querySelectorAll('input[name=ids]')];
  const atualizar = () => {
    const n = caixas().filter((c) => c.checked).length;
    document.getElementById('botao-excluir').disabled = n === 0;
    document.getElementById('contagem-selecao').textContent = n
      ? `${n} lead${n > 1 ? 's' : ''} marcado${n > 1 ? 's' : ''}.`
      : 'Marque os leads para excluir vários de uma vez.';
    if (todos) todos.checked = n > 0 && n === caixas().length;
  };
  form.addEventListener('change', (e) => {
    if (e.target === todos) caixas().forEach((c) => { c.checked = todos.checked; });
    atualizar();
  });
})();
