import { Controller, Get, Post, Put, Delete, Body, Param, Query, Inject, forwardRef } from '@nestjs/common';
import { PagesService } from './pages.service';
import { LeadsService } from '../leads/leads.service';
import { CreatePageDto } from './dto/create-page.dto';
import { UpdatePageDto } from './dto/update-page.dto';
import { UpdateSectionDto } from './dto/update-section.dto';
import { Section } from '@publication/shared';

@Controller('pages')
export class PagesController {
  constructor(
    private readonly pagesService: PagesService,
    @Inject(forwardRef(() => LeadsService)) private readonly leadsService: LeadsService,
  ) {}

  @Get()
  findAll(
    @Query('brandId') brandId?: string,
    @Query('status') status?: string,
    @Query('sortBy') sortBy?: string,
    @Query('limit') limit?: string,
  ) {
    return this.pagesService.findAll(brandId, status, sortBy, limit ? parseInt(limit) : undefined);
  }

  @Get('search')
  search(@Query('q') q: string, @Query('brandId') brandId?: string) {
    return this.pagesService.searchPages(q || '', brandId);
  }

  @Get('dashboard')
  async getDashboard(@Query('brandId') brandId?: string) {
    const pages = await this.pagesService.findAll(brandId);
    const { leads, total: totalLeads, thisWeek: leadsThisWeek } = await this.leadsService.getLeadsForDashboard(brandId);

    // Count leads per page
    const leadsByPage: Record<string, number> = {};
    for (const l of leads) {
      leadsByPage[l.pageId] = (leadsByPage[l.pageId] || 0) + 1;
    }

    const topPages = Object.entries(leadsByPage)
      .map(([pageId, count]) => {
        const p = pages.find((pg) => pg.id === pageId);
        return { pageId, title: p?.title || 'Deleted Page', leads: count };
      })
      .sort((a, b) => b.leads - a.leads)
      .slice(0, 5);

    return {
      totalPages: pages.length,
      publishedPages: pages.filter((p) => p.status === 'published').length,
      draftPages: pages.filter((p) => p.status === 'draft').length,
      totalLeads,
      leadsThisWeek,
      topPages,
    };
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.pagesService.findById(id);
  }

  @Get(':id/export')
  exportPage(@Param('id') id: string) {
    return this.pagesService.exportPageData(id);
  }

  @Get(':id/leads')
  getPageLeads(@Param('id') id: string) {
    return this.leadsService.findAll({ pageId: id });
  }

  @Get('slug/:slug')
  findBySlug(@Param('slug') slug: string) {
    return this.pagesService.findBySlug(slug);
  }

  @Post()
  create(@Body() dto: CreatePageDto) {
    const validation = this.pagesService.validatePageData(dto);
    if (!validation.valid) {
      return { error: validation.errors.join(', '), success: false };
    }
    return this.pagesService.create(dto);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body() dto: UpdatePageDto) {
    return this.pagesService.update(id, dto);
  }

  @Put('bulk/status')
  bulkUpdateStatus(@Body() body: { pageIds: string[]; status: 'draft' | 'published' | 'archived' }) {
    return this.pagesService.bulkUpdateStatus(body.pageIds, body.status);
  }

  @Delete(':id')
  delete(@Param('id') id: string) {
    return this.pagesService.delete(id);
  }

  // Section endpoints

  @Post(':id/sections')
  addSection(
    @Param('id') id: string,
    @Body() body: { type: Section['type']; title: string; content?: Record<string, any> },
  ) {
    return this.pagesService.addSection(id, body.type, body.title, body.content);
  }

  @Put(':id/sections/:sectionId')
  updateSection(
    @Param('id') id: string,
    @Param('sectionId') sectionId: string,
    @Body() dto: UpdateSectionDto,
  ) {
    return this.pagesService.updateSection(id, sectionId, dto);
  }

  @Put(':id/sections/:sectionId/autosave')
  autosaveSection(
    @Param('id') id: string,
    @Param('sectionId') sectionId: string,
    @Body() body: { content: Record<string, any> },
  ) {
    return this.pagesService.autosaveSectionContent(id, sectionId, body.content);
  }

  @Put(':id/sections/reorder')
  reorderSections(@Param('id') id: string, @Body() body: { sectionIds: string[] }) {
    return this.pagesService.reorderSections(id, body.sectionIds);
  }

  @Delete(':id/sections/:sectionId')
  removeSection(@Param('id') id: string, @Param('sectionId') sectionId: string) {
    return this.pagesService.removeSection(id, sectionId);
  }
}
