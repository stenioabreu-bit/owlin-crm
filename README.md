# CRM Owlin Digital

CRM da Owlin Digital: clientes, catálogo de serviços, contratos com vigência, interações e entrevistas, etiquetas, Health Score, tarefas, reuniões, pesquisas NPS/CSAT, renovações, palavras-chave, Financeiro (parcelas, abonos, anexos) e Comercial (leads com validação automática de site).

App web: Node.js + Express + SQLite, multiusuário com login e níveis de permissão (Administrador, Equipe, Leitura).

## Rodar

```
npm install   (só na primeira vez)
npm start
```

No computador do escritório, basta dar dois cliques em **Iniciar CRM.cmd** (ele instala o que faltar e abre o navegador).

Abra http://localhost:3000. No primeiro acesso o sistema pede a criação do administrador. Para a equipe acessar de qualquer lugar por https://crm.owlin.com.br, veja a Parte 3 do manual.

## Documentação

- [Guia do desenvolvedor](docs/guia-do-desenvolvedor.md) — rodar com dados de teste, testes automatizados e regras de segurança do código.
- [Manual](docs/manual.md) — documento único: uso, manutenção (banco, backup, segurança, migração Docker + PostgreSQL) e publicação na internet via Cloudflare Tunnel.
