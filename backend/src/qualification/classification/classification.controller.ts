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

  @Get('classification-options')
  getClassificationOptions(
    @Param('projectId') projectId: string,
    @Request() req: any,
  ) {
    return this.classificationService.getClassificationOptions(
      projectId,
      req.user.userId,
    );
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
    @Query('axis_id') axisId?: string,
    @Query('hypothesis_id') hypothesisId?: string,
    @Query('question_id') questionId?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('page') page?: string,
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
        axis_id: axisId,
        hypothesis_id: hypothesisId,
        question_id: questionId,
        date_from: dateFrom,
        date_to: dateTo,
        page: page ? parseInt(page, 10) : undefined,
        limit: limit ? parseInt(limit, 10) : undefined,
      },
    );
  }
}
