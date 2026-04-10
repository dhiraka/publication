import { Controller, Get, Post, Body, Param, Query, Req, Inject, forwardRef } from '@nestjs/common';
import { Request } from 'express';
import { LeadsService } from './leads.service';
import { PagesService } from '../pages/pages.service';
import { CreateLeadDto } from './dto/create-lead.dto';

@Controller('leads')
export class LeadsController {
  constructor(
    private readonly leadsService: LeadsService,
    @Inject(forwardRef(() => PagesService)) private readonly pagesService: PagesService,
  ) {}

  @Get()
  findAll(@Query('brandId') brandId?: string, @Query('pageId') pageId?: string) {
    return this.leadsService.findAll({ brandId, pageId });
  }

  @Get('stats/:brandId')
  getStats(@Param('brandId') brandId: string) {
    return this.leadsService.getStats(brandId);
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.leadsService.findById(id);
  }

  @Post()
  async create(@Body() dto: CreateLeadDto, @Req() req: Request) {
    // Look up the page so we can pass it to the lead service for notifications
    let page = null;
    try {
      page = await this.pagesService.findById(dto.pageId);
    } catch {
      // page might be deleted, still accept the lead
    }
    return this.leadsService.create(dto, req.query as Record<string, string>, page);
  }
}
