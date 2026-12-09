// Saudação do Painel: muda a cada visita, conforme a hora e o dia (horário de Brasília).
// Linguagem neutra: nada de "bem-vindo"/"cansado"; quando a frase precisa, vai o "(a)".
// {n} = primeiro nome da pessoa (aparece em destaque).

const QUALQUER_HORA = [
  'E aí, {n}!', 'Eae, {n}!', 'Olá, {n}!', 'Fala, {n}!', 'Opa, {n}! Bora?',
  'Que bom te ver, {n}!', 'Que bom que você voltou, {n}!', 'Bora pra cima, {n}!',
  'Oi, {n}! Vamos fazer acontecer?', '{n} na área!', 'Tudo certo por aí, {n}?'
];

const POR_PERIODO = {
  madrugada: [
    'Boa madrugada, {n}. Ainda acordado(a)?', '{n}, a essa hora por aqui? Respeito.',
    'Corujão ligado, {n}? 🦉', 'Madrugada produtiva, {n}?', 'Ei, {n}, não esquece de dormir, viu?',
    'Café ou chá a essa hora, {n}?', 'A coruja aprova, {n}. Mas descansa depois!'
  ],
  manha: [
    'Bom dia, {n}!', 'Pronto(a) pra mais um dia, {n}?', 'Bom dia, {n}! Bora começar?',
    'Café na mão, {n}? Vamos nessa.', 'Bom dia, {n}! Hoje tem venda.', 'Manhã nova, fila nova, {n}.',
    'Que o dia renda, {n}!', 'E aí, {n}, dormiu bem?', 'Bom dia, {n}! Já de pé e no CRM, hein?',
    'Começando cedo, {n}? Assim que se faz.'
  ],
  tarde: [
    'Boa tarde, {n}!', 'E aí, {n}, como tá o dia?', 'Boa tarde, {n}! Já tomou água hoje?',
    'Tarde produtiva, {n}?', 'Opa, {n}! Seguimos firmes.', 'Bora pra segunda metade do dia, {n}?',
    '{n}, pós-almoço é hora boa de ligar pros leads.', 'Boa tarde, {n}! Como tá a fila?',
    'Meio do dia, {n}: dá tempo de fechar mais um.'
  ],
  noite: [
    'Boa noite, {n}!', 'Boa noite, {n}. Ainda acordado(a)?', 'Hora extra, {n}? Não esquece de descansar.',
    'Fechando o dia, {n}?', 'Boa noite, {n}! Último gás do dia?', 'Noite de trabalho, {n}? Bora resolver rápido.',
    'Boa noite, {n}! Amanhã a gente continua.', 'Ainda por aqui, {n}? Dedicação total.'
  ]
};

const POR_DIA = {
  1: ['Segunda-feira, {n}. Bora com tudo!', 'Semana nova, {n}. Metas novas!'],
  5: ['Sextou, {n}! Fecha a semana com chave de ouro.', 'Sexta-feira, {n}! Último empurrão da semana.'],
  0: ['Trabalhando no domingo, {n}? Respeito.', 'Domingo e você aqui, {n}? Descansa também, hein!'],
  6: ['Sábado no CRM, {n}? Isso que é compromisso.', 'Bom fim de semana, {n}! Só uma passadinha?']
};

function periodo(hora) {
  if (hora < 5) return 'madrugada';
  if (hora < 12) return 'manha';
  if (hora < 18) return 'tarde';
  return 'noite';
}

// Hora e dia da semana em Brasília, seja qual for o fuso do servidor
function agoraBrasilia(data = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(data).map((x) => [x.type, x.value]));
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { hora: Number(p.hour) % 24, dia: dias[p.weekday] };
}

function opcoes(data) {
  const { hora, dia } = agoraBrasilia(data);
  const per = periodo(hora);
  // As do período pesam mais (repetidas), as gerais e as do dia completam
  return [...POR_PERIODO[per], ...POR_PERIODO[per], ...QUALQUER_HORA, ...(POR_DIA[dia] || [])];
}

// Devolve a frase em partes: antes do nome, o nome, depois do nome
function saudacao(nome, { data = new Date(), sortear = Math.random } = {}) {
  const lista = opcoes(data);
  const frase = lista[Math.floor(sortear() * lista.length) % lista.length];
  const [antes, depois] = frase.split('{n}');
  return { antes, nome, depois, frase: frase.replace('{n}', nome) };
}

module.exports = { saudacao, opcoes, periodo, agoraBrasilia, POR_PERIODO, QUALQUER_HORA, POR_DIA };
