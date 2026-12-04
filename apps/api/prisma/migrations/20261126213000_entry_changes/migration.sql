-- AlterTable
ALTER TABLE "installment" ADD COLUMN     "canceled_at" TIMESTAMPTZ;

-- Escrito à mão: o lançamento sem pagamento é excluído, com as parcelas, e a edição exclui as parcelas em
-- aberto que sobram (regra 6.20). O papel da api volta a ter o DELETE que a migração entries tirou; o
-- TRUNCATE continua negado.
GRANT DELETE ON "entry" TO finance_app;
GRANT DELETE ON "installment" TO finance_app;
