// Funil: segurar e arrastar o fundo (cabeçalhos, espaços, colunas vazias) rola para o lado.
(function () {
  const funil = document.querySelector('.funil');
  if (!funil) return;
  let x0 = 0, rolagem0 = 0, ativo = false, moveu = false;
  funil.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('.cartao-lead, a, button, input, select, textarea, label')) return;
    ativo = true; moveu = false; x0 = e.clientX; rolagem0 = funil.scrollLeft;
  });
  window.addEventListener('mousemove', (e) => {
    if (!ativo) return;
    const dx = e.clientX - x0;
    if (!moveu && Math.abs(dx) < 4) return;
    moveu = true;
    funil.classList.add('rolando');
    funil.scrollLeft = rolagem0 - dx;
    e.preventDefault();
  });
  window.addEventListener('mouseup', () => { ativo = false; funil.classList.remove('rolando'); });
})();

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

    // Em contato e Follow-up seguem a tabulação: o arrasto abre o registro da tentativa
    // (canal e resultado; em Follow-up, a data do retorno). Quem decide a etapa é o resultado.
    const ativos = ['novo', 'validado', 'em_contato', 'follow_up'];
    if (['em_contato', 'follow_up'].includes(status) && ativos.includes(de.dataset.status)) {
      abrirTabulacao(cartao, status);
      return;
    }
    if (status === 'follow_up') {
      alert('Para pôr este lead em follow-up, abra a ficha e registre a tentativa com "Pediu retorno" e a data.');
      return;
    }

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
    if (r && r.status === 409) { abrirTabulacao(cartao, status); return; }
    if (!r || !r.ok) { alert('Não consegui mudar a etapa. Recarregue a página e tente de novo.'); return; }
    if (status === 'novo' || status === 'validado') { location.reload(); return; } // sai do follow-up: recarrega os resumos
    // move o cartão e atualiza as contagens
    const lista = col.querySelector('.cartoes-funil');
    lista.querySelector('.vazio-coluna')?.remove();
    lista.prepend(cartao);
    for (const [c, d] of [[de, -1], [col, 1]]) {
      const n = c.querySelector('.contagem');
      n.textContent = Number(n.textContent) + d;
    }
  });

  const janela = document.getElementById('tabular-funil');
  function abrirTabulacao(cartao, status) {
    if (!janela || !janela.showModal) { location.href = '/comercial/' + cartao.dataset.id + '#tentativas'; return; }
    const f = janela.querySelector('form');
    f.action = '/comercial/' + cartao.dataset.id + '/tentativa';
    f.reset();
    const followUp = status === 'follow_up';
    f.resultado.value = followUp ? 'pediu_retorno' : 'contato_realizado';
    f.retorno.required = followUp;
    janela.querySelector('[data-explica]').textContent = (cartao.dataset.nome || 'Lead') + ': ' + (followUp
      ? 'para ir para Follow-up, registre o contato com a data do retorno combinado.'
      : 'para ir para Em contato, registre o contato feito (canal e resultado).');
    janela.showModal();
  }
  if (janela) {
    const f = janela.querySelector('form');
    f.resultado.addEventListener('change', () => { f.retorno.required = ['pediu_retorno', 'agendou'].includes(f.resultado.value); });
    janela.querySelector('[data-fechar]').addEventListener('click', () => janela.close());
  }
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
