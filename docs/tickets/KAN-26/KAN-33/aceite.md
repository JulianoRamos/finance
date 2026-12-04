# Aceite do KAN-33

O ticket leva o menu de ações da parcela, que hoje só existe na tabela das parcelas do detalhe do lançamento (KAN-29 e KAN-30), para a lista estreita que a substitui abaixo de `container-table`, no celular e no tablet (design-system.md, seção 4.4, "Tabela estreita"). O menu, os diálogos, as mensagens e as recusas são os mesmos da tabela; muda só o lugar e o tamanho do botão, de 44px de toque. Nada muda na `api`, no contrato nem no schema.

O CA1, o CA2 e o CA3 rodam no Playwright, contra a `web` e a `api` de desenvolvimento, porque o que eles provam é a interação na lista estreita. O CA1 roda em 390 de largura, a do celular, e o CA2 e o CA3, num teste só, em 768, a do tablet, para as duas larguras em que a lista aparece terem um teste. Cada teste cria o próprio usuário, a pessoa física, a conta, a categoria e o lançamento pela `api`, com nomes únicos, e entra no contexto da pessoa. A lista é achada pelo nome dela ("Parcelas do lançamento ..."), e não pela tabela, que fica escondida nessas larguras e fora da árvore de acessibilidade.

O CA4 é a validação visual do design system, feita por uma pessoa nas capturas em 390 e 768, nos temas claro e escuro. O axe também passa a rodar no detalhe do lançamento no celular, com o menu da parcela aberto, num cenário novo do `accessibility.spec.ts`, sem tag de critério.

## KAN-33-CA1

**Marca:** teste no Playwright

**Cenário:** Dado um usuário com uma pessoa física de nome próprio do teste, uma conta dela e uma despesa de R$ 400,00 em 2 parcelas, com a parcela 1 vencida, no contexto dessa pessoa, numa tela de 390 de largura, quando ele abre o detalhe da despesa e, no item da parcela 1 da lista das parcelas, toca no botão "Ações da parcela 1" e escolhe "Marcar como paga", e confirma no diálogo, então o diálogo fecha e o item mostra a parcela liquidada, paga hoje. Quando ele abre de novo o menu da parcela 1, que agora traz "Desfazer pagamento", e confirma, então o item volta a mostrar a parcela vencida.

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/installment-list-menu.spec.ts`, "no celular, o usuário paga uma parcela pelo menu da lista e desfaz o pagamento".

## KAN-33-CA2

**Marca:** teste no Playwright

**Cenário:** Dado uma despesa de R$ 300,00 em 3 parcelas de R$ 100,00, no contexto da pessoa física dona dela, numa tela de 768 de largura, quando o usuário, no menu do item da parcela 3 da lista, escolhe "Corrigir valor ou vencimento", muda o valor para R$ 150,00 e salva, então o detalhe mostra o valor total de R$ 350,00 e o item da parcela 3 mostra R$ 150,00. Quando, no menu do item da parcela 2, ele escolhe "Cancelar parcela" e confirma, então o item da parcela 2 mostra a situação cancelada.

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/installment-list-menu.spec.ts`, "no tablet, o usuário corrige uma parcela e cancela outra pelo menu da lista, e a cancelada fica sem o menu".

## KAN-33-CA3

**Marca:** teste no Playwright

**Cenário:** No mesmo teste do CA2, depois de cancelar a parcela 2, o item dela continua na lista, e a lista tem o botão "Ações da parcela 1" e o "Ações da parcela 3", e nenhum "Ações da parcela 2".

**Teste previsto:** ponta a ponta no Playwright, `apps/web/e2e/installment-list-menu.spec.ts`, "no tablet, o usuário corrige uma parcela e cancela outra pelo menu da lista, e a cancelada fica sem o menu".

## KAN-33-CA4

**Marca:** revisão humana

**Cenário:** Dado o detalhe de um lançamento parcelado com uma parcela paga, uma cancelada e as outras em aberto, com uma descrição longa e um valor de sete dígitos, em 390 e 768 de largura e nos temas claro e escuro, quando a pessoa confere as capturas da lista das parcelas, dos dois menus abertos e dos diálogos de pagar, corrigir e cancelar, então o botão ⋯ fica no fim do item, com 44px de toque, o item cancelado guarda o espaço dele e os valores ficam alinhados, o menu abre preso ao botão, e os diálogos sobem como folha do rodapé, como na referência visual. E, quando ela fecha um diálogo com o Esc ou o "Cancelar", o foco volta ao botão do menu do item.
