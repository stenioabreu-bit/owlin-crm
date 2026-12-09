# CRM Owlin Digital — Manual

Manual único do sistema: uso no dia a dia, manutenção técnica e o caminho para disponibilizar o CRM na internet (Cloudflare). Atualizado em 08/12/2026.

---

## Parte 1 — Uso

### Como acessar o sistema

O CRM fica **hospedado na Railway** (Parte 3) e funciona 24 horas por dia: a equipe abre o link do CRM no navegador, de qualquer lugar, e faz login. Ninguém precisa ligar computador nenhum.

**Primeiro acesso (uma vez só):** o sistema pede a criação do usuário administrador e um **código de primeiro acesso**. O código aparece no registro da Railway (Parte 3, "Código de primeiro acesso") e protege o sistema: quem achar o link antes não consegue virar administrador. Depois disso, o acesso é sempre pela tela de login, e os demais usuários são criados na tela Usuários.

### Rodar num computador (testes)

Para testar sem mexer no CRM da Railway: no computador, dê **dois cliques em "Iniciar CRM"** (arquivo `Iniciar CRM.cmd` na pasta do sistema). Abre uma janela com os endereços de acesso, e o navegador abre sozinho. Para desligar, feche a janela.

- **Atenção:** rodando no computador, os dados ficam **nesse computador**, separados dos da Railway. Use para testes, não para o trabalho do dia a dia.
- Na primeira vez (e depois de cada atualização) ele prepara o sistema sozinho: leva alguns segundos e precisa de internet.
- O computador precisa do **Node.js** (versão LTS, em https://nodejs.org). Se faltar, o atalho avisa.
- O código de primeiro acesso aparece na própria janela.
- Outros computadores do mesmo Wi-Fi acessam pelo endereço "Na rede do escritório" mostrado na janela, se o Firewall do Windows permitir a porta 3000.

### Esqueceu sua senha

O sistema não envia e-mail; a redefinição é por link:

- Um **administrador** abre a tela Usuários e clica em "Link de redefinição" na linha da pessoa. O link aparece no topo da tela (válido por 1 hora) — copie e envie; a pessoa define a nova senha ao abri-lo.
- Se o **único administrador** esqueceu a própria senha: no terminal do servidor (no computador: na pasta do sistema; na Railway: `railway ssh`), rode `node redefinir-senha.js seu-email`. O link aparece no terminal.

### Níveis de permissão

| Nível | O que pode fazer |
|---|---|
| Administrador | Tudo: cadastros, interações, integrações (credenciais), usuários, abono em lote e exclusões |
| Equipe | Cadastrar e editar clientes, leads, serviços, contratos, etiquetas, interações e financeiro. Vê o status das integrações, mas não as credenciais |
| Leitura | Só consulta |

Exclusões são sempre restritas ao Administrador.

**Perfil no time de vendas** (tela Usuários, coluna "Vendas"), separado do nível:

| Perfil | O que faz no comercial |
|---|---|
| SDR | Pede carga, qualifica, tabula e agenda a reunião. Não marca show/no-show nem cadastra o cliente |
| Vendedor (padrão) | Tudo do SDR e também conduz a reunião e fecha a venda (o cenário atual, híbrido) |
| Gestor | Vê todas as filas, os lotes e as metas; redistribui leads e edita os motivos de desqualificação. O Administrador também é gestor |

SDR e vendedor veem só a própria fila e a base; lead na fila de outra pessoa abre só para leitura.

### Telas

#### Agenda do dia
Operação diária do CS: reuniões de hoje; clientes sem contato há 30+ dias; retornos para hoje/atrasados (e próximos 7 dias); tentativas seguidas sem resposta (alerta a partir da 3ª, vermelho na 5ª — a contagem zera com um "Contato realizado"); briefings pendentes; contratos vencendo em até 30 dias.

#### Painel
A saudação do topo muda a cada visita, conforme a hora e o dia (ex.: "Pronto(a) pra mais um dia?", "Boa noite, ainda acordado(a)?", "Sextou!"), sempre em linguagem neutra.
Resumo: clientes ativos, contratos ativos, interações dos últimos 30 dias, contratos vencendo em até 60 dias e últimas interações.

#### Clientes
Lista com busca e filtro por status. Cada cliente tem uma **ficha** com:

- Dados cadastrais (contato, CNPJ, site, segmento, cidade, início do contrato, publicação do site, vendedor, dia de vencimento e como o contrato foi assinado — digital com chave de verificação, ou manual).
- **Etiquetas** e **Integrações** do cliente.
- **Health Score** — avaliação nos 5 critérios com score calculado.
- **Contratos** — serviço, vigência, recorrência (mensal/trimestral/semestral/anual/pontual), valor (com sugestão do preço padrão do serviço) e status.
- **Financeiro** — contrato assinado, resumo do contratado, parcelas, anexos e adendos (regras na seção Financeiro abaixo).
- **Renovações** — histórico com período e valores; calcula e atualiza a próxima renovação.
- **Palavras-chave** — palavras contratadas com Tier (T1–T4) e fluxo de aprovação.
- **Briefings** — SEO, refatoração ou outro, com status Não enviado → Enviado → Preenchido → Validado e datas de cada etapa.
- **Interações e entrevistas** — data, tipo, título, conteúdo, resultado (Contato realizado / Sem resposta) e retorno prometido; grava quem registrou e alimenta a Agenda do dia.
- **Reuniões** e **Pesquisas de satisfação** (NPS 0–10 com classificação promotor/neutro/detrator e CSAT 1–5 por categoria).

#### Health Score
5 critérios: Financeiro (15 pts), Ticket (15), Resultado (25), Engajamento (15) e Reclamação (30). Saudável 75+, Atenção 60–74, Risco abaixo de 60. A tela mostra a carteira ordenada do pior para o melhor. (Pesos inferidos dos sistemas de referência — ajustáveis em `src/util.js`.)

#### Financeiro
Visão geral da cobrança (em aberto, atrasado, recebido no mês), contratos manuais sem documento anexado, abono em lote e o histórico de ações.

**Regras do negócio:**

1. **Contrato assinado** — todo cliente registra como o contrato foi assinado. Digital: chave/código de verificação e onde está. Manual (à mão): o documento digitalizado deve ser anexado — solicitado em alerta, sem impedir o uso. O contrato anexado abre para visualização ou impressão.
2. **Boletos e comprovantes** — o boleto enviado ao cliente e o comprovante de cada pagamento ficam anexados à parcela (PDF, imagem ou Word, até 15 MB).
3. **Vencimento e postergação** — cada cliente tem um dia de vencimento. Postergar uma parcela gera cobrança proporcional automática: (valor ÷ 30) × dias postergados. A data original fica registrada.
4. **Abono** — dispensar uma cobrança (parcela inteira ou só o acréscimo) exige digitar a própria senha; fica registrado quem, quando e o motivo. Abono em lote é excepcional, restrito ao administrador, também com senha.
5. **Rastreabilidade** — vendedor, data de fechamento, onde está o contrato, e os adendos (renegociação, cross-sell, upsell), cada um com o campo "onde está". O resumo do contratado mostra serviços ativos, palavras-chave e custo por palavra (valor SEO ativo ÷ palavras aprovadas).
6. **Parcelas** — Em aberto, Paga, Renegociada ou Abonada; toda ação entra no histórico.

#### Comercial: minha fila, cadência e reunião
Segue as regras do quadro "Owlin: processos em sprints" (Miro), RN-01 a RN-34.
- **Base comum:** a planilha importada vira um **lote** e os leads entram na base, sem responsável, marcados com quem importou.
- **Duplicados e reimportação:** o lead repetido é reconhecido pelo e-mail, telefone, WhatsApp, site ou **CNPJ** e não entra de novo. Se a planilha traz um dado que faltava, ele completa a ficha; se traz um dado **diferente** do que está na ficha, nada é trocado e a ficha mostra um alerta (no funil aparece "⚠ revisar dados"). Depois de conferir, clique em **Revisei**.
- **Gestor:** em Minha fila, **Retornos sem dono** lista retornos e tentativas vencidos há 2 dias ou mais (ou na fila de quem foi desativado) para passar a outra pessoa ou devolver à base. Em **Lotes importados**, **Retrabalhar** devolve à base os leads do lote parados na fila sem tentativa e os perdidos que ainda dá para trabalhar (reciclagem e desqualificação); perda definitiva, número inexistente, clientes e quem está em conversa não mudam.
- **Minha fila → Pedir carga:** cada pedido traz até **50 leads** da base, aleatórios ou filtrados por segmento, cidade ou UF. No máximo **150 ativos** por pessoa. Uma nova carga só sai quando **metade da anterior foi tabulada**. Lead carregado e parado **15 dias** sem nenhuma tabulação volta para a base. Pela ficha, um lead da base pode ser pego com **Pegar para minha fila**.
- **Follow-up:** todo lead validado ou em contato com data marcada (retorno combinado, próxima tentativa da cadência ou "sem dinheiro, quer negociar") fica na etapa **Follow-up**: coluna própria no funil, aba **Follow-up** em Minha fila (Atrasados, Hoje, Próximos), retornos na **Agenda do dia** e no cartão "Retornos para fazer" do Painel (o gestor vê os da equipe). O cartão do funil mostra "3 de 8" (tentativas do ciclo) e a próxima data, em amarelo no prazo e em vermelho atrasada. Na ficha, o **Próximo passo** traz a data e a tentativa da cadência, e o quadro *Contato e cadência* mostra D1 a D21 (feitas, próxima e as seguintes). Voltar o lead para Novo ou Validado tira a data.
- **A fila do dia** mostra primeiro o que vence hoje (retornos combinados e a cadência, inclusive atrasados), depois os leads sem tentativa (maior nota primeiro) e os próximos dias.
- **Registrar tentativa** (ficha, quadro *Contato e cadência*): canal + resultado (e, se quiser, **Falou com**, que aparece na ficha como "falamos por último com"). *Sem contato* sugere a próxima data pela cadência **D1, D2, D4, D7, D10, D14, D17, D21**; na **8ª sem contato** o lead vai para a reciclagem e volta para a base em **6 meses** (o mesmo vale para *Não quer agora*). *Pediu retorno* pede a data e o lead aparece na fila nesse dia. *Agendou reunião* pede dia e hora e cria a reunião. *Impeditivo* é perda definitiva (não volta para a base).
- **Desqualificar:** caixas de seleção com os motivos (o gestor edita a lista em Minha fila) e um campo "outro". **"Sem dinheiro para pagar" não desqualifica**: vira follow-up em 30 dias.
- **Reunião:** agende na ficha (dia, hora, duração e o link do Meet, se já tiver). **Convite no Google Agenda** abre o evento preenchido: adicione o Google Meet e salve para enviar o convite. A reunião aparece na Agenda do dia, no Painel e na checagem de conflito do PDF Builder. Depois dela: **No-show** (conta, sem limite de remarcações) ou **Aconteceu: show é venda**, que cadastra o cliente com o **dossiê de venda** (vendedor, contatos, sócios, CNPJ, dores da validação, produtos indicados, tentativas, no-shows e as promessas feitas) nas observações e no histórico de interações.
- **Painel de vendas:** tentativas, ligações, contatos, agendamentos, shows, no-shows, conversão da reunião, ciclo de venda, ticket médio, horas trabalhadas, horas por carga e tempo por lead, **retornos no prazo** (tentativas que atendiam uma data marcada e foram feitas até ela), **leads em cadência** (em Follow-up agora) e **leads que chegaram à 8ª tentativa**, por hoje, semana ou mês, com a barra da meta de agendamentos. Meta de referência: 3 por dia e 15 por semana por pessoa; o gestor muda a da equipe ou dá uma meta própria a alguém. SDR e vendedor veem os próprios números e os da equipe.
- **Expediente:** na barra lateral, **Iniciar / Pausar / Retomar / Encerrar** mede as horas de trabalho (sessão esquecida aberta fecha sozinha em 12 h). O tempo por lead é medido de abrir a ficha até registrar a tentativa.

#### Comercial: funil de leads
O caminho do lead até virar cliente, no estilo do Odoo CRM: **Novo → Validado → Em contato → Follow-up → Proposta → Ganho** (ou Perdido). Follow-up é calculada: é o lead com data marcada (ver "minha fila, cadência e reunião"). No topo, **Todos / Meus / Na base** filtra de quem são os leads.
- **Funil** (tela padrão): uma coluna por etapa, com os leads de maior nota da pesquisa em cima. Arraste o cartão para mudar de etapa. Para *Em contato* e *Follow-up* o arrasto abre o **registro da tentativa** (canal, resultado e, em Follow-up, a data do retorno): é o resultado que define a etapa, e nenhum lead fica "Em contato" sem contato registrado. Soltar em *Ganho* oferece cadastrar o lead como cliente na hora. **Lista** mostra a tabela com filtros.
- **Ficha do lead:** a barra de etapas no topo e o quadro **Próximo passo** dizem o que fazer e trazem o botão certo: validar o site, chamar no WhatsApp, "Fiz o contato", **Montar apresentação** (abre o PDF Builder já com empresa, segmento e cidade), "Enviei a proposta" e **Fechou: cadastrar como cliente**.
- **WhatsApp:** o lead tem um campo próprio de WhatsApp, com a origem: *divulgado no site* (a empresa publica o número), *celular, não confirmado* ou *informado manualmente*. O botão **Chamar no WhatsApp** só aparece para número que pode ter WhatsApp (celular, ou fixo divulgado pela própria empresa); para telefone fixo ou 0800 aparece **Ligar**. **Validar site agora** procura o WhatsApp no site e troca um número não confirmado pelo que a empresa divulga; o que a equipe digitou na ficha não é trocado.
- **Contato validado:** na etapa *Validado*, clique em **Chamar no WhatsApp** para conferir se o número existe. Se a conversa abrir, clique em **Contato validado**: o WhatsApp fica como *confirmado pela equipe* e o lead vai para *Em contato*. Se o WhatsApp disser que o número não existe, clique em **Número não existe**: o lead vai para **Perdido** com o motivo *Número inexistente* (aparece na ficha, no funil e na lista) e o número fica anotado nas observações. Achou outro contato? Reabra o lead pela barra de etapas; o motivo some.
- **Apresentação do lead (PDF Builder):** na ficha, o quadro **Apresentação** cria uma apresentação por lead (clicar de novo abre a mesma). Ela já vem com empresa, segmento, cidade e o diagnóstico que a pesquisa e a validação comprovaram (sem botão de WhatsApp, página única, site lento, títulos ruins, sem pixel/medição, sem site); a partir disso o PDF Builder monta oportunidades, custo, prova, plano 30/60/90 e entrega. Problemas de Google, Meu Negócio e Instagram não são marcados sozinhos: precisam ser vistos na mão. Dá para **gerar o rascunho e o PDF final pela própria ficha**, e os PDFs ficam lá para abrir. O final só sai depois de escrever a promessa da capa e os dois horários da reunião.
- **Assinatura e capa (PDF Builder):** o PDF é assinado por quem está logado e gera o PDF (primeiro e último nome do usuário do CRM). Na capa sai "Preparado para Nome · Empresa · Segmento · Cidade"; cargo e data saíram. Fotos, nomes, cargos e a frase de cada pessoa da equipe ficam em **PDF Builder → Biblioteca → Equipe** (só administrador).
- **Horários da reunião (PDF Builder, página 11):** cada opção tem calendário e hora. O CRM mostra as suas reuniões agendadas naquele dia, avisa se o horário bate com alguma delas (ou se a data já passou, cai no fim de semana ou repete a outra opção) e sugere os horários livres entre 8h e 18h. No PDF sai no formato "Terça, 15/12 às 18h". O "Como responder" em branco usa o texto padrão: "Basta me enviar uma mensagem com a melhor opção da sua agenda e marcamos uma reunião."
- **Excluir (só Administrador):** na ficha, o botão **Excluir lead** fica no topo. Para vários de uma vez, abra a **Lista**, filtre se quiser (ex.: status Novo), marque as caixas (a do cabeçalho marca todos da lista) e clique em **Excluir marcados**. Não dá para desfazer; cada exclusão fica registrada nos Logs.
- **Importar planilha:** a planilha da Pesquisa de Leads é reconhecida sozinha (nota, análise, CNPJ e o resto vão para as observações). Outras planilhas vêm com as colunas sugeridas. Duplicados (mesmo e-mail, telefone ou site) não entram. Tudo entra na base como um lote; o gestor acompanha cada lote (tratados, não tratados, perdidos) em Minha fila.

#### Tarefas
Kanban Criada → Em andamento → Finalizada, com prioridade, prazo, cliente e responsável.

#### Reuniões
Agendamentos com tipo (acompanhamento, renovação, 45/90 dias, visita), data/horário e pauta. Realizada (com resumo), Cancelada ou reagendada. As do dia aparecem na Agenda.

#### Serviços
Catálogo com **preço padrão** opcional, sugerido ao criar contrato. Serviço usado em contratos não pode ser excluído — desative-o.

#### Etiquetas
Etiquetas com cor (ex.: carteira #01 a #04). A exclusão remove de todos os clientes.

#### Integrações
Conexões por cliente (GSC, GA4, GTM e outras). Administradores editam credenciais e configuração em JSON; credenciais salvas nunca são reexibidas — preencher substitui, vazio mantém. No banco elas ficam **cifradas** (AES-256-GCM); a chave fica em `data/chave-credenciais.txt` (ver Backup). A coleta automática das APIs será ligada nas próximas versões.

#### Usuários (só Administrador)
Criar usuários, mudar nível, desativar e redefinir senha. Não dá para rebaixar nem desativar o próprio usuário. O botão "Redefinir 2FA" desativa a verificação em duas etapas de quem perdeu o celular, para a pessoa reativar no aparelho novo.

#### Segurança da conta (link "Segurança" na barra lateral)
Cada usuário ativa ali a **verificação em duas etapas**: instala um aplicativo autenticador no celular (Google Authenticator, Microsoft Authenticator ou similar), escaneia o QR code e confirma com o código de 6 dígitos. A partir daí o login tem duas etapas: senha + código do aplicativo. Para desativar, a própria senha é exigida.

#### Custos mensais (só Administrador)
Fica abaixo de Financeiro na barra lateral e só administradores veem. Cadastre cada custo da empresa com descrição, categoria, valor, cobrança (mensal ou anual: o anual entra no mês dividido por 12), dia do vencimento e observação. O topo mostra o custo por mês, a receita recorrente (soma dos contratos ativos), a sobra no mês e quanto os custos pesam sobre a receita; abaixo, o total por categoria. **Pausar** tira o custo do total sem apagar; **Excluir** apaga. Cada mudança fica nos Logs.

#### Backup (só Administrador)
**Backup → Baixar backup (.zip)** gera, com o CRM em uso, um arquivo com o banco (cópia consistente), anexos, apresentações, planilhas importadas, logs e a chave das credenciais. O arquivo é confidencial: guarde num lugar com acesso restrito e apague as cópias antigas. Baixe toda semana; sem backup em 7 dias, o Painel do administrador mostra o cartão **Backup da semana**. A tela lista os últimos backups baixados (também ficam nos Logs).

#### Logs (só Administrador)
Zona de sustentação e rastreabilidade: todos os logins (sucessos, falhas, bloqueios), toda ação de escrita feita no sistema (quem, quando, de qual IP, em qual tela — valores sensíveis aparecem como [oculto]) e os eventos de segurança (ativação/desativação de 2FA). Com busca e filtro por usuário. As ações financeiras detalhadas também aparecem na tela Financeiro; erros internos ficam em `data/logs/erros.log`.

#### PDF Builder
Monta as apresentações de prospecção da OWLIN (12 páginas, tema escuro) e gera o PDF. É o antigo app "OWLIN Apresentações", agora dentro do CRM: abre pelo link **PDF Builder** no menu e tem as abas Apresentações e Biblioteca. A apresentação é preenchida passo a passo, com a prévia ao lado e salvamento automático. O **rascunho** sai sempre (com o selo "RASCUNHO · NÃO ENVIAR"); o **PDF final** só sai sem pendências: sem preço (R$), sem etiquetas [NÃO SEI]/[ESTIMATIVA]/[FATO], com cases autorizados e textos aprovados. Os PDFs ficam guardados no CRM e abrem pelo próprio card da empresa.
- Leitura vê e baixa; Equipe cria, edita, gera e arquiva (arquivar não apaga); só o Administrador edita a Biblioteca (contatos, equipe, cases) e importa.
- **Primeira vez:** o Administrador importa o .zip da pasta do app antigo (com as pastas `biblioteca` e `empresas`) na aba Biblioteca. A biblioteca é substituída; apresentações que já existem no CRM não são mexidas.
- A biblioteca (fotos da equipe, preços internos, manual de marca) **não fica no GitHub**, porque o repositório é público: ela só existe nos dados do CRM (`data/apresentacoes/`), junto do backup.

### Boas práticas

- Registre a interação no dia em que aconteceu (o campo de data permite ajustar).
- Contratos sem data de fim não entram no alerta de vencimento.
- Dados de clientes são sensíveis: não envie cópias do banco por e-mail ou serviços externos sem necessidade.

---

## Parte 2 — Manutenção

### Como o sistema foi construído

- **Linguagem**: JavaScript, de ponta a ponta, rodando em **Node.js** no servidor. Não há etapa de compilação ou build: o código que está nas pastas é o que roda.
- **Arquitetura**: aplicação web clássica renderizada no servidor. O navegador faz uma requisição → o **Express** (framework web) encontra a rota correspondente em `src/rotas/` → a rota consulta ou grava no banco **SQLite** (`src/db.js`) → o **EJS** monta o HTML da tela (`src/vistas/`) → o navegador recebe a página pronta. Sem API separada e sem JavaScript pesado no cliente — os poucos scripts de tela (sugestão de preço, aviso de contrato manual) são trechos inline.
- **Lógicas de negócio** ficam em módulos próprios: `src/util.js` (Health Score, tentativas sem resposta, conversão de moeda), `src/validador-site.js` (varredura de site do lead e regras sinal → produto), `src/seguranca.js` (2FA, limite de tentativas, cabeçalhos, auditoria). Cada módulo de tela é um arquivo de rotas + um arquivo de vista.
- **Conexões estabelecidas**: (1) navegador ↔ servidor Express na porta 3000 (HTTP local ou via túnel Cloudflare com HTTPS); (2) servidor ↔ arquivo SQLite `data/owlin.db` (driver embutido `node:sqlite`, sem serviço de banco separado); (3) servidor → internet **somente** quando o usuário clica "Validar site agora" no Comercial (o servidor visita o site do lead); nenhuma outra conexão de saída existe hoje — as APIs Google (GSC/GA4/GTM) têm a estrutura de credenciais pronta mas ainda não coletam.
- **Sessões de login** vivem no próprio banco (tabela `sessoes`), assinadas com o segredo de `data/segredo-sessao.txt` — sobrevivem a reinícios do servidor.
- **Permissões** são verificadas no servidor em toda rota (`requireLogin` + `requireNivel`): nenhuma tela de escrita aceita requisição de nível insuficiente, mesmo forjada.

### Stack

- **Node.js** (instalado em `C:\Program Files\nodejs`) + **Express** + **EJS** (sem etapa de build).
- **SQLite** via `node:sqlite` (embutido no Node) — banco em arquivo.
- **bcryptjs** — hash de senhas (também confirma a senha nos abonos).
- **express-session** com store próprio em SQLite.
- **multer** — upload dos anexos do Financeiro (`data/anexos/`) e das planilhas de leads (temporárias em `data/importacoes/`, apagadas após importar).
- **xlsx (SheetJS) 0.20.3** — leitura das planilhas de leads. Instalada do canal oficial do fabricante (cdn.sheetjs.com), porque a versão do registro npm (0.18.5) está abandonada e tem vulnerabilidades; o `package-lock.json` fixa o arquivo e o hash de integridade.
- **qrcode** — gera o QR code de cadastro da verificação em duas etapas.
- **src/seguranca.js** — TOTP, limite de tentativas, cabeçalhos de segurança e auditoria.
- **src/validador-site.js** — varredura do site do lead (fetch nativo, timeout 12 s) e regras sinal → produto.

### Estrutura de pastas

```
Owlin Digital/
├── Iniciar CRM.cmd      Atalho para ligar o CRM (dois cliques)
├── server.js            Entrada: Express, sessão, helpers e montagem das rotas
├── package.json
├── public/style.css     Estilo de todas as telas
├── data/                Criada no primeiro start (FAZER BACKUP DAQUI; não versionar)
│   ├── owlin.db         Banco SQLite
│   ├── anexos/          Contratos, boletos e comprovantes
│   ├── segredo-sessao.txt
│   └── chave-credenciais.txt  Chave que cifra as credenciais de integração
├── src/
│   ├── db.js            Esquema + migrações (garantirColuna)
│   ├── auth.js          Sessão, requireLogin, requireNivel
│   ├── seguranca.js     2FA, limite de tentativas, CSRF, redefinição de senha, auditoria
│   ├── cofre.js         Criptografia das credenciais de integração
│   ├── util.js          parseMoeda, tentativas sem retorno, Health Score
│   ├── validador-site.js
│   ├── rotas/           auth, painel, agenda, tarefas, reunioes, health,
│   │                    clientes, financeiro, comercial, servicos, etiquetas,
│   │                    integracoes, usuarios
│   └── vistas/          Telas EJS (partials/topo e partials/rodape = layout)
└── docs/manual.md       Este manual
```

### Banco de dados

Arquivo `data/owlin.db`; esquema criado e migrado automaticamente no start (`src/db.js`).

| Tabela | Conteúdo |
|---|---|
| `usuarios` | nome, email único, senha bcrypt, nivel, ativo |
| `clientes` | cadastro, status, datas, vendedor, assinatura (tipo/chave/onde está), dia de vencimento |
| `servicos` | catálogo com preco_padrao |
| `contratos` | serviço, vigência, valor, recorrência, status |
| `interacoes` | registro com resultado, retorno prometido e quem registrou |
| `briefings` | tipo, status e datas de cada etapa |
| `etiquetas` / `cliente_etiquetas` | etiquetas e vínculo N:N |
| `integracoes` | provedor, status, credenciais (JSON cifrado), config (JSON) |
| `health_scores` | 1 por cliente, 5 critérios |
| `pesquisas` | NPS + CSAT por data |
| `tarefas` | kanban com prioridade e prazo |
| `reunioes` | agendadas/realizadas/canceladas |
| `renovacoes` | histórico com período e valores |
| `palavras_chave` | palavra, tier, status de aprovação |
| `parcelas` | valor, acréscimo, vencimento (+original), status, pagamento, abono |
| `anexos` | arquivos de `data/anexos/`, por tipo e parcela |
| `adendos` | renegociação/cross-sell/upsell com vendedor e "onde está" |
| `financeiro_log` | trilha das ações financeiras |
| `leads` | comercial: dados, redes, funil, validação (JSON), produtos sugeridos, cliente convertido |
| `sessoes` / `redefinicao_senha` | sessões de login e tokens de redefinição |

Exclusão de cliente apaga em cascata o que é dele. Migração de esquema: `CREATE TABLE IF NOT EXISTS` + `garantirColuna` — coluna nova é aplicada sozinha no próximo start.

### Backup

O jeito simples é o botão **Backup** do CRM (administrador): um .zip com tudo, gerado com o sistema rodando. Alternativa no computador: copiar a pasta `data/` inteira (banco + anexos + segredo + `chave-credenciais.txt`) com o sistema parado — ou, rodando, incluir `owlin.db-wal` e `owlin.db-shm`. Recomendação: cópia semanal para outro disco ou nuvem pessoal; o conteúdo é confidencial.

### Operação

- Iniciar: dois cliques em `Iniciar CRM.cmd` (ou `npm start` no terminal). Porta padrão 3000; a variável `PORTA` muda.
- Logs e erros: a janela do CRM e `data/logs/erros.log`.
- Instância de teste sem tocar nos dados reais: `npm run dados-teste` e depois `npm run teste` (porta 3100, base fictícia em `dados-teste/`), ou variável `DADOS_DIR` apontando para outra pasta.
- Testes automatizados: `npm test`.
- Reset do único admin: `node redefinir-senha.js email`.

### Métodos de segurança aplicados

1. **Senhas** com hash bcrypt (custo 10) — nunca em texto puro; mínimo de 8 caracteres.
2. **Verificação em duas etapas (TOTP)** por aplicativo autenticador (padrão RFC 6238, o mesmo do Google Authenticator), implementada com a criptografia nativa do Node, sem serviço externo. Segredo por usuário no banco; ativação exige confirmar um código; comparação em tempo constante.
3. **Limite de tentativas**: 5 falhas seguidas de senha ou de código 2FA (contadas por e-mail e por IP separadamente) bloqueiam novas tentativas por 15 minutos. Bloqueios ficam na tabela `tentativas_login` e sobrevivem a reinícios.
4. **Trilha de auditoria** (tabela `auditoria`, tela Logs): logins, falhas, bloqueios, eventos de 2FA e toda ação de escrita com usuário, IP e horário; campos sensíveis (senha, credenciais, tokens) são gravados como [oculto].
5. **Cabeçalhos de segurança** em toda resposta: Content-Security-Policy, X-Content-Type-Options, X-Frame-Options (DENY), Referrer-Policy, Permissions-Policy e HSTS quando atrás de HTTPS.
6. **Anti-SSRF** no validador de site: a varredura resolve o DNS e recusa endereços internos (localhost, 10.x, 172.16–31.x, 192.168.x, 169.254.x, IPv6 privados), inclusive em redirecionamentos.
7. **Uploads restritos**: extensões permitidas (PDF/imagem/Word nas finanças; planilhas na importação), tamanho máximo, nome de arquivo re-gerado no disco, download sempre com o nome original via rota autenticada.
8. **Abonos financeiros** exigem re-digitar a própria senha e ficam registrados (quem, quando, motivo).
9. **Sessões**: cookie httpOnly + SameSite=Lax, expiração de 12 h, segredo persistente fora do código. O ID da sessão é trocado a cada login. O usuário é conferido no banco a cada requisição: mudança de nível vale na hora; desativar o usuário, trocar a senha dele ou redefinir o 2FA dele encerra todas as sessões abertas.
10. **Permissões no servidor** em toda rota (admin/equipe/leitura); exclusões só admin.
11. **Proteção CSRF**: ações de escrita vindas de outro site são recusadas (cabeçalhos `Sec-Fetch-Site`/`Origin`) e registradas nos Logs como "bloqueado: requisição de outro site".
12. **Links de redefinição de senha**: o banco guarda só o hash do token; o link vale uma vez, por 1 hora, e gerar um novo invalida o anterior. Usar o link encerra as sessões abertas da pessoa.
13. **Testes automatizados** de login, 2FA, permissões, sessão, CSRF e redefinição de senha (`npm test`).

14. **Credenciais de integração cifradas** no banco (AES-256-GCM, criptografia nativa do Node). A chave fica em `data/chave-credenciais.txt` (criada no primeiro start) ou, se definida, na variável de ambiente `CHAVE_CREDENCIAIS` (32 bytes em base64). Credenciais antigas em texto são cifradas automaticamente no start. As telas de lista e a ficha do cliente nem carregam as credenciais.

**Sobre a chave das credenciais:** sem ela, as credenciais salvas não podem ser lidas (o resto do CRM funciona normalmente; basta recadastrá-las). Por isso ela entra no backup da pasta `data/`. Para que um backup roubado da pasta `data/` não abra as credenciais, use a variável `CHAVE_CREDENCIAIS` e guarde a chave em outro lugar (ex.: gerenciador de senhas). Se o start mostrar "ATENÇÃO: as credenciais de integração salvas não abrem com a chave atual", a chave em uso não é a original.

**Limites conhecidos (honestos):** o CSP usa 'unsafe-inline' por causa dos scripts de tela; na Railway ainda não há backup automático definido (Parte 3).

### Logs e sustentação

- **Tela Logs** (admin): auditoria completa com busca e filtro por usuário — a primeira parada para investigar "quem fez / quando / de onde".
- **`data/logs/erros.log`**: todo erro interno (500) com data, rota e stack trace — a primeira parada para investigar falha técnica.
- **Histórico do Financeiro**: trilha específica das ações de cobrança na tela Financeiro.
- **Terminal do servidor**: saída ao vivo, útil durante o desenvolvimento.

### Como estender

1. Nova tela: `src/rotas/<modulo>.js` (Router + `requireNivel`), registrar em `server.js`, vista em `src/vistas/`, link no menu em `partials/topo.ejs`.
2. API de integração (GSC/GA4/GTM): criar `src/integracoes/<provedor>.js` recebendo `credenciais`/`config` (ler as credenciais com `decifrar(conexao.credenciais)` de `src/cofre.js`), instalar `googleapis` quando chegar a hora e atualizar `integracoes.status`.
3. Regras de oferta do Comercial: editar `sugerirProdutos` em `src/validador-site.js`.

### Migração futura para Docker + PostgreSQL

1. **Banco**: todo acesso passa por `src/db.js`; trocar por adaptador `pg` com a mesma interface. Ajustes: `AUTOINCREMENT` → `IDENTITY`, `datetime('now','localtime')` → `now()`, parâmetros `?` → `$1...`.
2. **Dados**: exportar do SQLite e importar na ordem das FKs.
3. **Docker**: dois containers (app + PostgreSQL) via docker-compose, conexão por variáveis de ambiente.
4. **Obrigatório ao expor**: HTTPS, `cookie.secure`, senha forte. Levar `chave-credenciais.txt` (ou a variável `CHAVE_CREDENCIAIS`) junto com os dados, senão as credenciais de integração precisam ser recadastradas.

---

## Parte 3 — Hospedagem na Railway (produção)

O CRM roda na **Railway** (railway.com), um serviço de hospedagem: nenhum computador do escritório precisa ficar ligado.

| Item | Valor |
|---|---|
| Conta | a do responsável pela Owlin (login na Railway) |
| Projeto / serviço | `owlin-crm` / `crm` (ambiente `production`) |
| Dados (banco, anexos, chaves) | volume `crm-dados`, montado em `/data` |
| Código | repositório GitHub `owlin-crm`; a Railway publica sozinha a cada mudança no branch configurado no serviço |
| Como é montado | `Dockerfile` (Node 24) + `railway.json` (exige o volume em `/data`, verifica a saúde em `/saude`, reinicia em falha) |
| Link | Railway → projeto `owlin-crm` → serviço `crm` → Settings → Networking (domínio `*.up.railway.app`) |
| Custo | plano Hobby, cerca de US$ 5/mês com o uso incluído (conferir em railway.com/pricing) |

**Código de primeiro acesso:** Railway → projeto `owlin-crm` → serviço `crm` → aba **Deployments** → publicação ativa → **View logs**. Procure o bloco "PRIMEIRO ACESSO". O código muda a cada reinício e deixa de valer quando o administrador é criado.

**Atualizar o sistema:** juntar a mudança no branch publicado (Pull Request aprovado e mesclado). A Railway monta e publica sozinha; durante a troca o CRM fica fora do ar por alguns segundos (o volume não pode estar em duas versões ao mesmo tempo). Se a nova versão não passar na verificação de saúde, a anterior continua no ar.

**Erros:** os registros (logs) ficam na mesma tela de Deployments; os erros internos também ficam em `/data/logs/erros.log`.

**Variáveis:** nenhuma é obrigatória. Opcional: `CHAVE_CREDENCIAIS` (ver "Sobre a chave das credenciais", Parte 2). Nunca coloque segredos no código.

**Backup:** **pendente de definição.** Os dados estão só no volume da Railway (conferido em 09/12/2026: volume `crm-dados` de 500 MB em `/data`, nenhum backup nem agendamento). Os backups de volume da Railway (manuais e agendados) são do plano Pro. No Hobby, a cópia é o botão **Backup** do CRM (só administrador), baixado toda semana e guardado fora da Railway. **Restaurar:** com o serviço parado, pôr o conteúdo do .zip no volume `/data` (ex.: `railway ssh` ou um serviço temporário com o mesmo volume) e iniciar de novo; no computador, na pasta `data/`. Todos entram de novo depois.

**Cookie de sessão:** na Railway o cookie é sempre `Secure` (só HTTPS), `HttpOnly` e `SameSite=Lax`, com `trust proxy` ligado. As credenciais das integrações ficam cifradas no banco (AES-256-GCM, ver Parte 2); a chave fica em `/data/chave-credenciais.txt`, no mesmo volume, e precisa entrar no backup.

**Antes de passar o link para a equipe:** cada pessoa usa senha forte e **ativa a verificação em duas etapas** (tela Segurança). O link é público; quem protege os dados é o login do CRM (com limite de tentativas, 2FA e as demais proteções da Parte 2).

**Privacidade (LGPD):** os dados ficam em servidores da Railway fora do Brasil. Avaliar com quem cuida da LGPD da Owlin (finalidade, contratos e transferência internacional) — este manual não garante conformidade.

## Parte 4 — Alternativa: computador do escritório com link fixo (Cloudflare)

*Não é o caminho em uso (a produção está na Railway, Parte 3). Fica registrado caso a Owlin prefira voltar a rodar num computador próprio.*

Objetivo: a equipe abre **https://crm.owlin.com.br** de qualquer lugar, sem instalar nada. O CRM continua rodando no computador fixo do escritório (atalho "Iniciar CRM"); a Cloudflare, no plano gratuito, liga esse computador ao link sem abrir porta no roteador e só deixa passar os e-mails da equipe.

É configurado **uma vez só**, por quem administra o domínio e a conta da Cloudflare. Nenhum segredo precisa ser enviado a ninguém nem salvo na pasta do sistema. Os nomes das telas da Cloudflare podem mudar um pouco com o tempo; a documentação oficial está em https://developers.cloudflare.com/tunnel/.

**Estado em 17/11/2026:** o DNS do owlin.com.br está na **Hostinger** (`ns1/ns2.dns-parking.com`) — o passo 1 ainda não foi feito.

### Passo 1 — Levar o domínio para a Cloudflare (ação do Fernando, ~15 min + propagação)

1. Criar conta gratuita em https://dash.cloudflare.com/sign-up
2. "Add a site" → `owlin.com.br` → plano **Free**. A Cloudflare importa os registros DNS existentes. **Conferir na lista** se os registros do site e do e-mail (A, CNAME, MX) apareceram — o site continua hospedado onde está; só o DNS muda de casa.
3. A Cloudflare mostra 2 nameservers (ex.: `ana.ns.cloudflare.com`). No painel da **Hostinger**, em Domínios → owlin.com.br → Nameservers, trocar os dois atuais pelos da Cloudflare.
4. Aguardar o site ficar **Active** no painel da Cloudflare (minutos a algumas horas).

### Passo 2 — Criar o túnel (painel da Cloudflare + computador do escritório, ~10 min)

1. No painel da Cloudflare, abra **Networking → Tunnels** (em contas mais antigas: Zero Trust → Networks → Tunnels) e crie um túnel do tipo **Cloudflared** com o nome `owlin-crm`.
2. Escolha o ambiente **Windows**. O painel mostra o link para baixar o `cloudflared` e um comando com um código longo (o token do túnel).
3. No computador do escritório: instale o `cloudflared` pelo link do painel (se já estiver instalado, pule). Abra o **Prompt de Comando como administrador** e cole o comando mostrado no painel (`cloudflared.exe service install <token>`). Isso instala o túnel como serviço do Windows: ele liga sozinho junto com o computador.
4. De volta ao painel, o túnel deve aparecer como conectado. Em **Routes → Add route → Published application**, preencha: Subdomain `crm`, Domain `owlin.com.br`, Service **HTTP**, URL `localhost:3000`. Salve.

O token funciona como a senha do túnel: não salve em arquivo nem mande por mensagem. Se vazar, gere um novo no painel (no próprio túnel) e repita o item 3.

### Passo 3 — Liberar só a equipe (Cloudflare Access — obrigatório antes de divulgar o link)

No painel: **Zero Trust → Access → Applications → Add an application → Self-hosted** (plano Free, até 50 usuários).

1. Domínio da aplicação: `crm.owlin.com.br`.
2. Policy "Equipe Owlin": Action **Allow**, Include → **Emails** → os e-mails da equipe.
3. Método de login: **One-time PIN** (código enviado por e-mail). Contas novas vêm com o login da própria Cloudflare como padrão; marque o One-time PIN.
4. Salve. A partir daí, quem abre o link recebe um código no e-mail autorizado e só depois chega à tela de login do CRM.

Para incluir ou tirar alguém: edite a lista de e-mails da policy **e** crie ou desative o usuário na tela Usuários do CRM.

### Passo 4 — Testar

Com o CRM ligado no computador (atalho "Iniciar CRM"), a janela deve mostrar "Acesso externo: LIGADO". Abra https://crm.owlin.com.br num celular **fora** do Wi-Fi do escritório: deve pedir o código do e-mail e depois o login do CRM. Se aparecer um erro da Cloudflare (502/1033), o CRM está desligado ou o computador está sem internet.

### Passo 5 — Reforços no app antes de publicar

Já aplicados (detalhes em "Métodos de segurança aplicados", Parte 2): limite de tentativas de login, verificação em duas etapas, anti-SSRF no validador, cabeçalhos de segurança e trilha de auditoria (17/11/2026); sessão revalidada a cada requisição, proteção CSRF, links de redefinição em hash, credenciais de integração cifradas e SheetJS sem vulnerabilidades conhecidas (08/12/2026). Antes de divulgar a URL pública resta:

1. Conferir senha forte dos 4 usuários e **ativar o 2FA de cada um** (tela Segurança).

### Riscos que permanecem mesmo com tudo acima

O CRM roda neste PC: se o app for comprometido, o atacante age no contexto deste computador; e o acesso da equipe depende do PC ligado. O destino definitivo que elimina os dois pontos é a **VPS com Docker + PostgreSQL** (Parte 2, migração) — o túnel é a solução de agora, não a final.
