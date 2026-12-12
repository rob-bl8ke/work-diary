import { BadRequestException, Body, Controller, HttpCode, Post, Req, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Request } from 'express';
import type { PlantUmlRenderDto, RenderPlantUmlDto } from '@work-diary/shared';
import { PlantUmlService } from './plantuml.service';

@Controller('plantuml')
export class PlantUmlController {
  constructor(private readonly plantUml: PlantUmlService) {}

  // A POST, so that the source is in no address; it creates nothing, hence the 200.
  @Post('svg')
  @HttpCode(200)
  async svg(@Req() req: Request, @Body() body: unknown): Promise<PlantUmlRenderDto> {
    // Another site's page can send a form or plain text unasked, but not JSON.
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException('The request must be JSON');
    const { source, consent } = (body ?? {}) as Partial<Record<keyof RenderPlantUmlDto, unknown>>;
    if (typeof source !== 'string') throw new BadRequestException('"source" must be a string');
    const agreed = typeof consent === 'string' ? consent : undefined;
    if (consent !== agreed) throw new BadRequestException('"consent" must be a string');
    return this.plantUml.render(source, agreed);
  }
}
