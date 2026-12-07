# Casos de Uso — Gelo de Sabor

Atores: Pedro (produção), Gustavo (venda), Rafa (administrador). Os três herdam de Usuário.

| Caso de uso | Ator principal | História |
| --- | --- | --- |
| UC01 — Autenticar usuário | Usuário | HU01–HU10 |
| UC02 — Registrar produção | Pedro | HU01 |
| UC03 — Registrar venda | Gustavo | HU02, HU04 |
| UC04 — Consultar estoque por sabor | Usuário | HU03, HU06 |
| UC05 — Gerenciar preços | Usuário | HU05 |
| UC06 — Gerar relatório | Rafa | HU08 |
| UC07 — Corrigir estoque | Rafa | HU10 |
| UC08 — Exportar e importar dados | Usuário | HU09 |

Relacionamentos: UC03 inclui UC04 (a venda só é permitida após consultar o estoque disponível); UC06 inclui UC04 (o relatório usa o estoque atual); UC02 pode estender UC04 (a produção pode ser registrada após consultar o estoque).

---

## UC01 — Autenticar usuário

- **Ator primário:** Usuário (Pedro, Gustavo ou Rafa).
- **Pré-condição:** o usuário tem uma conta com senha.
- **Pós-condição:** o usuário entra no sistema e vê as telas do seu perfil. O Rafa vê também a aba Admin.
- **Fluxo principal:**
  1. O sistema exibe Pedro e Gustavo como perfis. O Rafa não é listado.
  2. O usuário escolhe seu perfil (ou digita o usuário, no caso do Rafa) e digita a senha.
  3. O sistema compara o hash SHA-256 da senha e libera o acesso.
  4. O sistema abre a tela inicial do perfil (Pedro: Produção; Gustavo: Venda; Rafa: Dashboard).
- **Fluxo alternativo:** usuário digitado não existe — o sistema informa “Usuário não encontrado.”
- **Fluxo de exceção:** senha incorreta — o sistema informa “Senha incorreta” e permite tentar novamente.

## UC02 — Registrar produção

- **Ator primário:** Pedro (Gustavo também pode, se inverter o papel).
- **Pré-condição:** usuário autenticado.
- **Pós-condição:** o estoque do sabor aumenta na quantidade produzida e a movimentação entra no histórico.
- **Fluxo principal:**
  1. O usuário abre Produção e escolhe o sabor.
  2. O usuário informa a quantidade produzida.
  3. O sistema soma a quantidade ao estoque e registra a movimentação com data, hora e usuário.
  4. O sistema confirma: quantidade produzida e estoque atual do sabor.
- **Fluxo de exceção:** quantidade inválida (zero, negativa ou não numérica) — o sistema recusa e pede correção.

## UC03 — Registrar venda

- **Ator primário:** Gustavo (Pedro também pode, se inverter o papel).
- **Pré-condição:** usuário autenticado; há estoque do sabor.
- **Pós-condição:** o estoque do sabor diminui, a movimentação entra no histórico e o total da venda é calculado.
- **Fluxo principal:**
  1. O usuário abre Venda e escolhe o sabor.
  2. O usuário informa a quantidade.
  3. O sistema consulta o estoque (UC04) e mostra o preço unitário, o tipo (varejo ou atacado) e o total.
  4. O usuário confirma e o sistema subtrai a quantidade e registra a movimentação.
- **Fluxo alternativo:** quantidade até 30 unidades — preço de varejo (R$ 1,50). Quantidade a partir de 31 — preço de atacado (R$ 1,00).
- **Fluxo de exceção:** quantidade maior que o estoque — o sistema bloqueia a venda, informa o estoque disponível e não registra nada.

## UC04 — Consultar estoque por sabor

- **Ator primário:** Usuário.
- **Pré-condição:** usuário autenticado.
- **Pós-condição:** o usuário vê o estoque atual de cada sabor, com alerta de estoque baixo (10 unidades ou menos) e de esgotado (zero).
- **Fluxo principal:**
  1. O sistema exibe, no Dashboard e nas telas de Produção e Venda, a quantidade de cada sabor.
  2. Sabores com estoque baixo recebem o selo “Estoque baixo”; com zero, o selo “Esgotado”.
- **Fluxo alternativo:** nenhum sabor com estoque — o sistema orienta a registrar a produção.

## UC05 — Gerenciar preços

- **Ator primário:** Usuário (qualquer um dos três).
- **Pré-condição:** usuário autenticado.
- **Pós-condição:** os novos preços e o limite passam a valer para as próximas vendas.
- **Fluxo principal:**
  1. O usuário abre o cartão “Preços do gelo” no Dashboard.
  2. O usuário altera o preço de varejo, o preço de atacado e o limite de unidades.
  3. O sistema salva e confirma os novos valores.
- **Fluxo de exceção:** valor inválido — o sistema recusa e mantém os preços anteriores.

## UC06 — Gerar relatório

- **Ator primário:** Rafa.
- **Pré-condição:** usuário autenticado como Rafa.
- **Pós-condição:** o relatório de produzido x vendido x receita por sabor é exibido no período escolhido.
- **Fluxo principal:**
  1. O Rafa abre a aba Admin e escolhe o período (hoje, últimos 7 dias ou todo o período).
  2. O sistema agrega as movimentações e exibe produzido, vendido, receita e estoque por sabor, com totais.
- **Fluxo alternativo:** período sem movimentações — o sistema exibe zeros e o histórico vazio.

## UC07 — Corrigir estoque

- **Ator primário:** Rafa.
- **Pré-condição:** usuário autenticado como Rafa; contagem do freezer feita.
- **Pós-condição:** o estoque do sabor passa a ser a quantidade contada e a correção entra no histórico.
- **Fluxo principal:**
  1. O Rafa abre a aba Admin, escolhe o sabor e informa a quantidade contada.
  2. O sistema define o estoque absoluto e registra a correção com data, hora e usuário.
  3. O sistema confirma o estoque anterior e o novo.
- **Fluxo de exceção:** quantidade inválida — o sistema recusa e mantém o estoque.

## UC08 — Exportar e importar dados

- **Ator primário:** Usuário.
- **Pré-condição:** usuário autenticado.
- **Pós-condição:** os dados são exportados (JSON/CSV) ou importados de outro aparelho.
- **Fluxo principal:**
  1. O usuário exporta o JSON (backup completo) ou o CSV (histórico de movimentações).
  2. Em outro aparelho, o usuário importa o JSON e os dados passam a ser os do arquivo.
- **Fluxo de exceção:** arquivo inválido — o sistema informa o erro e mantém os dados atuais.
