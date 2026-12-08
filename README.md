# CRM Owlin Digital

CRM da Owlin Digital: clientes, catálogo de serviços, contratos com vigência, interações e entrevistas, etiquetas, Health Score, tarefas, reuniões, pesquisas NPS/CSAT, renovações, palavras-chave, Financeiro (parcelas, abonos, anexos) e Comercial (leads com validação automática de site).

App web: Node.js + Express + SQLite, multiusuário com login e níveis de permissão (Administrador, Equipe, Leitura).

## Rodar

```
npm install   (só na primeira vez)
npm start
```

Produção: hospedado na **Railway** (Parte 3 do manual) — a equipe só abre o link e faz login.

Para testar num computador: dois cliques em **Iniciar CRM.cmd** (ele instala o que faltar e abre o navegador) e abra http://localhost:3000. No primeiro acesso o sistema pede a criação do administrador e o código de primeiro acesso mostrado na janela.

## Documentação

- [Guia do desenvolvedor](docs/guia-do-desenvolvedor.md) — rodar com dados de teste, testes automatizados e regras de segurança do código.
- [Manual](docs/manual.md) — documento único: uso, manutenção (banco, backup, segurança, migração Docker + PostgreSQL) e publicação na internet via Cloudflare Tunnel.
