# Aceite do KAN-30

O ticket cria a mudança de um lançamento depois do registro: a correção do valor ou do vencimento de uma parcela (`PUT /v1/installments/{id}`), o cancelamento de uma parcela (`POST /v1/installments/{id}/cancellation`), a edição do lançamento (`PUT /v1/entries/{id}`) e a exclusão dele (`DELETE /v1/entries/{id}`), com a coluna `canceled_at` da parcela e a situação cancelada (LLD, seção 4.6, e regras 6.6, 6.20 e 6.21). O pagamento de uma parcela cancelada passa a ser recusado. Na tela Lançamentos, o menu da parcela em aberto ganha a correção e o cancelamento, e o detalhe ganha o "Editar lançamento" e o "Excluir lançamento".

O CA1, o CA2, o CA3 e o CA6 são testes HTTP de integração da `api`, contra a app montada e o PostgreSQL real do `finance_test`, porque o que eles provam é o que as rotas gravam e recusam: as parcelas, pela lista delas, e o total e a versão, pelo detalhe do lançamento. As parcelas pagas dos cenários são pagas pela rota do pagamento (KAN-29). O relógio do teste fica num dia fixo, para a situação prevista ou vencida não depender de quando o teste roda. O CA4 é um teste de integração da exclusão e da auditoria, pelos registros gravados. Cada teste cria a própria pessoa física, a conta e as categorias, com nomes únicos.

A situação cancelada e o plano das parcelas em aberto refeitas na edição (os números livres, os vencimentos e o que falta dividido em centavos) também têm testes de unidade das funções puras do módulo; eles não levam tag de critério.

O total do lançamento é sempre a soma de todas as parcelas, também as canceladas: cancelar não o muda, e a edição divide entre as em aberto o total menos as pagas e as canceladas (decisão do usuário no plano). A exclusão de um lançamento com parcela paga é recusada, e a tela só explica o porquê, sem o cancelamento em lote das em aberto do protótipo (decisão do usuário no plano).

O CA5 roda no Playwright, contra a `web` e a `api` de desenvolvimento, numa tela larga, porque o menu de ações da parcela fica na tabela das parcelas, que no Conteúdo estreito vira a lista sem ações.

## KAN-30-CA1

**Marca:** teste HTTP

**Cenário:** Dado um usuário com `operate` numa pessoa física e uma despesa de R$ 300,00 em 3 parcelas de R$ 100,00, na versão 1, com a parcela 1 paga, quando ele corrige a parcela 2 para R$ 120,50 com o vencimento dez dias depois, mandando a versão 1, então a rota responde 200 com a parcela corrigida, a parcela 3 não muda, e o lançamento passa a ter o total de R$ 320,50, na versão 2. Quando ele corrige a parcela 1, paga, então a rota responde 422 `INSTALLMENT_ALREADY_SETTLED`; e, depois de cancelar a parcela 3, a correção dela responde 422 `INSTALLMENT_CANCELED`.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "corrige só a parcela em aberto, com o total como a soma das parcelas, e recusa a paga e a cancelada".

## KAN-30-CA2

**Marca:** teste HTTP

**Cenário:** Dado uma despesa de R$ 300,00 em 3 parcelas, na versão 1, quando o usuário cancela a parcela 2 com a versão 1, então a rota responde 200 com a parcela cancelada (`canceled`), as parcelas 1 e 3 continuam previstas, o total do lançamento continua R$ 300,00, e o lançamento passa à versão 2. Quando ele cancela a parcela 2 de novo, com a versão 2, então a rota responde 422 `INSTALLMENT_CANCELED`, e ela continua cancelada.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "cancela uma parcela em aberto, que não volta, e as outras continuam".

## KAN-30-CA3

**Marca:** teste HTTP

**Cenário:** Dado uma despesa de R$ 300,00 em 3 parcelas, com o primeiro vencimento em 10/11/2026 e a parcela 1 paga, na versão 1, quando o usuário a edita para o total de R$ 400,01 em 4 parcelas, com a versão 1, então a rota responde 200 com o lançamento na versão 2, a parcela 1 continua paga, de R$ 100,00, e as parcelas 2, 3 e 4 são de R$ 100,01, R$ 100,00 e R$ 100,00, com os vencimentos em 10/12/2026, 10/01/2027 e 10/02/2027. Quando ele edita de novo com a versão 1, então a rota responde 409 `VERSION_CONFLICT`, e nada muda.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "a edição mantém as pagas e refaz as em aberto com o que falta, e recusa a versão antiga".

## KAN-30-CA4

**Marca:** teste de integração

**Cenário:** Dado um usuário com `operate` numa pessoa física, uma despesa em 2 parcelas sem pagamento e outra com a parcela 1 paga, quando ele corrige, cancela e edita parcelas e lançamentos e exclui o lançamento sem pagamento, cada pedido com um identificador de requisição próprio, então a exclusão responde 204, e o detalhe do lançamento excluído responde 404; a exclusão do lançamento com parcela paga responde 422 `ENTRY_HAS_PAYMENTS`, e ele continua; e a auditoria tem a alteração da parcela corrigida e da cancelada, a alteração do lançamento editado com as parcelas refeitas, e a exclusão das parcelas e do lançamento excluído, todos com o usuário, o identificador do pedido e a pessoa física como entidade.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "exclui o lançamento sem pagamento, recusa o com parcela paga, e as mudanças ficam na auditoria".

## KAN-30-CA5

**Marca:** teste no Playwright

**Cenário:** Dado um usuário com uma pessoa física de nome próprio do teste, uma conta dela e uma despesa de R$ 300,00 em 3 parcelas de R$ 100,00, no contexto dessa pessoa, numa tela larga, quando ele abre o detalhe da despesa e, no menu da parcela 3, escolhe "Corrigir valor ou vencimento", muda o valor para R$ 150,00 e salva, então o detalhe mostra o valor total de R$ 350,00. Quando, no menu da parcela 2, ele escolhe "Cancelar parcela" e confirma, então ela fica cancelada. Quando ele escolhe "Editar lançamento" e muda o número de parcelas para 4, então a prévia mostra a parcela 2 como cancelada e as parcelas 1, 3 e 4 refeitas com o que falta, R$ 250,00: R$ 83,34, R$ 83,33 e R$ 83,33; e, quando ele salva, o detalhe mostra as 4 parcelas.

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/entry-changes.spec.ts`, "o usuário corrige uma parcela, cancela outra e edita o lançamento, vendo a prévia das em aberto".

## KAN-30-CA6

**Marca:** teste HTTP

**Cenário:** Dado uma despesa em 2 parcelas com a parcela 2 cancelada, quando o usuário paga a parcela 2, com uma conta ativa da pessoa física, então a rota responde 422 `INSTALLMENT_CANCELED`, e nenhum pagamento nem movimentação é gravado.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "recusa pagar uma parcela cancelada".
