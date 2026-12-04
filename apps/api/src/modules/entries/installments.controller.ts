import { Body, Controller, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { ApiError, UNAUTHENTICATED_RESPONSE } from '../../common/index.js';
import { Installment, InstallmentCancellation, InstallmentCorrection, InstallmentId } from './entries.dto.js';
import { EntriesService } from './entries.service.js';

/** O parâmetro do id da parcela, como o contrato o descreve. */
const ID_PARAM = { name: 'id', format: 'uuid', description: 'O id da parcela.' } as const;

const FORBIDDEN_RESPONSE = {
  type: ApiError,
  description: '`FORBIDDEN`: o usuário não tem `operate` na entidade dona do lançamento da parcela (regra 6.1).',
};
const NOT_FOUND_RESPONSE = { type: ApiError, description: '`NOT_FOUND`: a parcela não existe.' };
const VERSION_CONFLICT_RESPONSE = {
  type: ApiError,
  description:
    '`VERSION_CONFLICT`: a `version` enviada não é a atual do lançamento da parcela: ele mudou desde a leitura (regra 6.20).',
};
const UNPROCESSABLE_RESPONSE = {
  type: ApiError,
  description:
    '`INSTALLMENT_ALREADY_SETTLED`: a parcela está paga; desfaça antes o pagamento. `INSTALLMENT_CANCELED`: a parcela está cancelada, e o cancelamento não volta (LLD, seção 4.6).',
};

// A correção e o cancelamento de uma parcela, depois do registro (LLD, seção 4.6). Pedem `operate` na
// entidade dona do lançamento e a versão lida dele, que sobe a cada mudança: a parcela não tem versão
// própria.
@ApiTags('entries')
@ApiBearerAuth('session')
@Controller('installments')
export class InstallmentsController {
  constructor(private readonly entries: EntriesService) {}

  @Put(':id')
  @ApiOperation({ summary: 'Corrige o valor ou o vencimento de uma parcela em aberto.' })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({
    type: Installment,
    description:
      'A parcela corrigida. Só ela muda, e o total do lançamento passa a ser a soma das parcelas, com a versão seguinte (LLD, seção 4.6).',
  })
  @ApiBadRequestResponse({
    type: ApiError,
    description:
      '`INVALID_INPUT`: o id não é um UUID, a versão falta, o valor não é uma string decimal maior que zero com até 2 casas, ou o vencimento não é `AAAA-MM-DD` (em `fields`).',
  })
  @ApiUnauthorizedResponse(UNAUTHENTICATED_RESPONSE)
  @ApiForbiddenResponse(FORBIDDEN_RESPONSE)
  @ApiNotFoundResponse(NOT_FOUND_RESPONSE)
  @ApiConflictResponse(VERSION_CONFLICT_RESPONSE)
  @ApiUnprocessableEntityResponse(UNPROCESSABLE_RESPONSE)
  correct(@Param() params: InstallmentId, @Body() body: InstallmentCorrection): Promise<Installment> {
    return this.entries.correctInstallment(params.id, body);
  }

  @Post(':id/cancellation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancela uma parcela em aberto.' })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({
    type: Installment,
    description:
      'A parcela cancelada, que não volta. Ela fica no lançamento e no total dele, e sai dos totais do mês e das escolhas de pagamento; o lançamento continua com as outras, na versão seguinte (LLD, seção 4.6).',
  })
  @ApiBadRequestResponse({
    type: ApiError,
    description: '`INVALID_INPUT`: o id não é um UUID, ou a versão falta (em `fields`).',
  })
  @ApiUnauthorizedResponse(UNAUTHENTICATED_RESPONSE)
  @ApiForbiddenResponse(FORBIDDEN_RESPONSE)
  @ApiNotFoundResponse(NOT_FOUND_RESPONSE)
  @ApiConflictResponse(VERSION_CONFLICT_RESPONSE)
  @ApiUnprocessableEntityResponse(UNPROCESSABLE_RESPONSE)
  cancel(@Param() params: InstallmentId, @Body() body: InstallmentCancellation): Promise<Installment> {
    return this.entries.cancelInstallment(params.id, body.version);
  }
}
