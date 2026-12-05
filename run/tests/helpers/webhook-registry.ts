import { request } from './http.js';

export const mkWebhook = (baseUrl: string, token: string, orgId: string, url = 'http://127.0.0.1:9/hook', events: string[] = ['order.paid']) =>
  request(baseUrl, 'POST', `/api/orgs/${orgId}/webhooks`, { token, body: { url, events } });
