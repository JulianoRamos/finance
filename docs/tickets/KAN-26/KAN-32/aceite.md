# Aceite do KAN-32

O ticket cria o cancelamento de uma vez das parcelas em aberto de um lançamento (`POST /v1/entries/{id}/open-installments-cancellation`, LLD, seção 4.6), o caminho do lançamento com parcela paga que não vai mais acontecer, cuja exclusão é recusada (regra 6.20, KAN-30). Cada parcela é cancelada como no cancelamento de uma parcela só: grava o `canceled_at`, não volta, fica no lançamento e no total dele e sai dos totais do mês e das escolhas de pagamento. O lançamento sobe uma versão só. Na tela Lançamentos, a confirmação de excluir um lançamento com parcela paga e parcela em aberto ganha o botão "Cancelar as parcelas em aberto". Nada muda no schema.

O CA1 é um teste HTTP de integração da `api`, contra a app montada e o PostgreSQL real do `finance_test`, porque o que ele prova é o que a rota grava e recusa: as parcelas, pela lista delas, e a versão, pelo detalhe do lançamento. As parcelas pagas dos cenários são pagas pela rota do pagamento (KAN-29), e as canceladas, pela do cancelamento de uma parcela (KAN-30). O CA2 é um teste de integração da auditoria, pelos registros gravados com o identificador do pedido. Os dois ficam no arquivo das mudanças do lançamento, com os ajudantes dele, e cada teste cria a própria pessoa física, a conta e a categoria, com nomes únicos.

O CA3 e o CA4 rodam no Playwright, contra a `web` e a `api` de desenvolvimento, numa tela larga, em que as parcelas são a tabela. O lançamento, o pagamento e o cancelamento de partida são feitos pela `api`, e o teste só usa a tela no que o critério prova: a confirmação de excluir.

## KAN-32-CA1

**Marca:** teste HTTP

**Cenário:** Dado um usuário com `operate` numa pessoa física e uma despesa de R$ 400,00 em 4 parcelas de R$ 100,00, com a parcela 1 paga e a parcela 2 cancelada, quando ele cancela as parcelas em aberto com a versão atual do lançamento, então a rota responde 200 com o lançamento na versão seguinte e o total de R$ 400,00, e a lista das parcelas tem a 1 liquidada, como estava, e a 2, a 3 e a 4 canceladas. Quando ele cancela de novo, com a versão nova, então a rota responde 422 `NO_OPEN_INSTALLMENTS`. E, numa outra despesa em 2 parcelas, quando ele cancela as em aberto com uma versão antiga, então a rota responde 409 `VERSION_CONFLICT`, e as duas continuam em aberto.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "cancela de uma vez as parcelas em aberto, mantém as pagas e as canceladas, e recusa a versão antiga e o lançamento sem parcela em aberto".

## KAN-32-CA2

**Marca:** teste de integração

**Cenário:** Dado uma despesa em 4 parcelas com a parcela 1 paga e a parcela 2 cancelada, quando o usuário cancela as parcelas em aberto com um identificador de requisição próprio, então a auditoria desse pedido tem uma alteração de cada parcela cancelada, a 3 e a 4, com o `canceled_at` vazio antes e preenchido depois, e uma alteração do lançamento, com a versão de antes e a seguinte, todas com o usuário e a pessoa física como entidade; e nenhuma da parcela 1, paga, nem da 2, já cancelada, que não é gravada de novo.

**Teste previsto:** integração da `api`, `test/entry-changes.int.test.ts`, "cada parcela cancelada de uma vez fica na auditoria do pedido".

## KAN-32-CA3

**Marca:** teste no Playwright

**Cenário:** Dado um usuário com uma pessoa física de nome próprio do teste, uma conta dela e uma despesa de R$ 300,00 em 3 parcelas com a parcela 1 paga, no contexto dessa pessoa, numa tela larga, quando ele abre o detalhe da despesa, escolhe "Excluir lançamento" e, na confirmação, que explica o pagamento e manda cancelar as em aberto, escolhe "Cancelar as parcelas em aberto", então a confirmação fecha, o detalhe continua aberto, e a tabela das parcelas mostra a 1 liquidada e a 2 e a 3 canceladas.

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/entry-changes.spec.ts`, "na confirmação de excluir um lançamento com parcela paga, o usuário cancela as parcelas em aberto".

## KAN-32-CA4

**Marca:** teste no Playwright

**Cenário:** Dado uma despesa em 2 parcelas com a parcela 1 paga e a parcela 2 cancelada, no contexto da pessoa física dona dela, quando o usuário abre o detalhe e escolhe "Excluir lançamento", então a confirmação explica que a parcela paga impede a exclusão, sem mandar cancelar as em aberto, e tem só o botão "Voltar", sem o "Cancelar as parcelas em aberto" nem o "Excluir lançamento".

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/entry-changes.spec.ts`, "sem parcela em aberto, a confirmação de excluir só explica a recusa".
