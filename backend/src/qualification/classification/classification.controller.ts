import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt.guard';
import {
  ClassificationOverrideInput,
  ClassificationService,
} from './classification.service';

@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard)
export class ClassificationController {
  constructor(private readonly classificationService: ClassificationService) {}

  @Post('classify')
  classifyProject(@Param('projectId') projectId: string, @Request() req: any) {
    return this.classificationService.classifyProject(projectId, req.user.userId);
  }

  @Get('processed-items/:itemId/classification')
  getItemClassification(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Request() req: any,
  ) {
    return this.classificationService.getItemClassification(
      projectId,
      itemId,
      req.user.userId,
    );
  }

  @Patch('processed-items/:itemId/classification')
  updateItemClassification(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Body() body: ClassificationOverrideInput,
    @Request() req: any,
  ) {
    return this.classificationService.updateItemClassification(
      projectId,
      itemId,
      req.user.userId,
      body ?? {},
    );
  }

  @Get('deduplication-report')
  getDeduplicationReport(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.classificationService.getDeduplicationReport(
      projectId,
      req.user.userId,
    );
  }

  @Get('corpus')
  getQualifiedCorpus(
    @Param('projectId') projectId: string,
    @Request() req: any,
    @Query('decision') decision?: string,
    @Query('nature') nature?: string,
    @Query('classification_status') classificationStatus?: string,
    @Query('language') language?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    return this.classificationService.getQualifiedCorpus(
      projectId,
      req.user.userId,
      {
        decision,
        nature,
        classification_status: classificationStatus,
        language,
        search,
        limit: limit ? parseInt(limit, 10) : undefined,
      },
    );
  }
}
