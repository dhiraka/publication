import { Injectable, NotFoundException } from '@nestjs/common';
import { Lead, Page, Brand } from '@publication/shared';
import { createLead } from './lead.entity';
import { CreateLeadDto } from './dto/create-lead.dto';
import { EmailService } from '../email/email.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { BrandsService } from '../brands/brands.service';
import { loadStore, saveStore } from '../store';

const STORE_KEY = 'leads';

@Injectable()
export class LeadsService {
  private leads: Lead[];

  constructor(
    private readonly emailService: EmailService,
    private readonly analyticsService: AnalyticsService,
    private readonly brandsService: BrandsService,
  ) {
    this.leads = loadStore<Lead[]>(STORE_KEY, []);
  }

  private persist() {
    saveStore(STORE_KEY, this.leads);
  }

  async findAll(filters: { brandId?: string; pageId?: string; startDate?: string; endDate?: string } = {}): Promise<Lead[]> {
    let results = [...this.leads];
    if (filters.brandId) {
      results = results.filter((l) => l.brandId === filters.brandId);
    }
    if (filters.pageId) {
      results = results.filter((l) => l.pageId === filters.pageId);
    }
    if (filters.startDate) {
      results = results.filter((l) => new Date(l.createdAt) >= new Date(filters.startDate!));
    }
    if (filters.endDate) {
      results = results.filter((l) => new Date(l.createdAt) <= new Date(filters.endDate!));
    }
    return results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  async findById(id: string): Promise<Lead> {
    const lead = this.leads.find((l) => l.id === id);
    if (!lead) {
      throw new NotFoundException(`Lead ${id} not found`);
    }
    return lead;
  }

  async create(dto: CreateLeadDto, queryParams: Record<string, string> = {}, page?: Page | null): Promise<Lead> {
    // Extract UTM parameters from query string
    const utmParams: Record<string, string> = {};
    for (const [key, value] of Object.entries(queryParams)) {
      if (key.startsWith('utm_')) {
        utmParams[key] = value;
      }
    }

    const lead = createLead(
      dto.pageId,
      dto.brandId,
      dto.name,
      dto.email,
      dto.phone,
      dto.message,
      { ...dto.metadata, ...utmParams },
    );

    // Include message in notes for quick brand reference
    if (dto.message) {
      lead.notes = dto.message;
    }

    this.leads.push(lead);
    this.persist();

    // Send email notification
    try {
      const brand = await this.brandsService.findById(dto.brandId);
      if (page) {
        await this.emailService.sendLeadNotification(lead, page, brand);
      }
    } catch (err) {
      console.error('[Leads] Failed to send notification:', err);
    }

    // Track analytics
    this.analyticsService.trackEvent('lead_submitted', {
      leadId: lead.id,
      pageId: dto.pageId,
      brandId: dto.brandId,
      hasUtm: Object.keys(utmParams).length > 0,
    });

    return lead;
  }

  async getStats(brandId: string): Promise<{ total: number; thisWeek: number; thisMonth: number; byPage: Record<string, number> }> {
    const brandLeads = this.leads.filter((l) => l.brandId === brandId);
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const byPage: Record<string, number> = {};
    for (const l of brandLeads) {
      byPage[l.pageId] = (byPage[l.pageId] || 0) + 1;
    }

    return {
      total: brandLeads.length,
      thisWeek: brandLeads.filter((l) => new Date(l.createdAt) >= weekAgo).length,
      thisMonth: brandLeads.filter((l) => new Date(l.createdAt) >= monthAgo).length,
      byPage,
    };
  }

  async getLeadCountForPage(pageId: string): Promise<number> {
    return this.leads.filter((l) => l.pageId === pageId).length;
  }

  async getLeadsForDashboard(brandId?: string): Promise<{ leads: Lead[]; total: number; thisWeek: number }> {
    let leads = [...this.leads];
    if (brandId) {
      leads = leads.filter((l) => l.brandId === brandId);
    }
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    return {
      leads,
      total: leads.length,
      thisWeek: leads.filter((l) => new Date(l.createdAt) >= weekAgo).length,
    };
  }
}
