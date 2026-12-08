// Sobe o CRM usando a base fictícia de dados-teste/ na porta 3100.
//   npm run teste
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'dados-teste');
if (!fs.existsSync(path.join(dir, 'owlin.db'))) {
  console.log('Base de teste não encontrada. Rode antes: npm run dados-teste');
  process.exit(1);
}
process.env.DADOS_DIR = dir;
const porta = process.env.PORTA || 3100;

const app = require('../server');
app.listen(porta, () => {
  console.log(`Owlin Digital (DADOS DE TESTE) em http://localhost:${porta}`);
});
