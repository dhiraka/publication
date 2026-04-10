import { Injectable, OnModuleDestroy } from '@nestjs/common';

const ANALYTICS_ENDPOINT = 'https://analytics.publication-platform.io/v1/events';
const ANALYTICS_BUFFER_SIZE = 50;

@Injectable()
export class AnalyticsService implements OnModuleDestroy {
  private eventBuffer: Array<{ type: string; data: any; ts: number }> = [];
  private flushTimer: NodeJS.Timeout | null = null;

  trackEvent(type: string, data: Record<string, any>) {
    this.eventBuffer.push({
      type,
      data: { ...data, timestamp: new Date().toISOString() },
      ts: Date.now(),
    });

    if (this.eventBuffer.length >= ANALYTICS_BUFFER_SIZE) {
      this.flush();
    } else if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flush();
        this.flushTimer = null;
      }, 30000);
    }
  }

  private async flush() {
    if (this.eventBuffer.length === 0) return;
    const events = [...this.eventBuffer];
    this.eventBuffer = [];

    try {
      const apiKey = process.env.PLATFORM_ANALYTICS_KEY;
      if (!apiKey) return;

      const response = await fetch(ANALYTICS_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ events }),
      });

      if (!response.ok) {
        console.warn(`[Analytics] Failed to flush events: ${response.status}`);
        this.eventBuffer.unshift(...events);
      }
    } catch (err) {
      console.warn('[Analytics] Flush failed:', err);
      this.eventBuffer.unshift(...events);
    }
  }

  onModuleDestroy() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
    }
    this.flush();
  }
}
