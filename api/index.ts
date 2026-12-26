import type { RequestHandler } from 'express';
import { recordClientError } from '../server/client-errors.js';
import { authenticateUser } from '../server/api/auth.js';
import { handleShopping } from '../server/api/shopping.js';
import { recordUsage } from '../server/api/usage.js';
import { handleReceiptScan } from '../server/api/receipt-scan.js';
import { handleReceiptDetail } from '../server/api/receipt-corrections.js';
import { handlePriceHistory } from '../server/api/price-history.js';
import { handleProductLookup } from '../server/api/product-lookup.js';
import { handleStores } from '../server/api/stores.js';
import {
  HttpError, applyCorsHeaders, bodyFamilyId, getRequestId, instrumentApiResponse, requireItemId,
  safeErrorCode, type ApiRequest, type ApiResponse,
} from '../server/api/http.js';
import {
  handleKeepalive,
  handleDeleteAccount,
} from '../server/api/account.js';
import {
  handleGetUserFamily,
  handleGetUserFamilies,
  handleBootstrap,
  handleGetFamilyDetails,
  handleGetFamilyMemberNames,
  handleGetFamilyDetailsByID,
} from '../server/api/family-read.js';
import {
  handleCreateFamily,
  handleJoinFamily,
  handleRenewInvite,
  handleDeleteFamily,
  handleLeaveFamily,
  handleRemoveFamilyMember,
  handleRenameFamily,
  handleTransferAdmin,
} from '../server/api/family-write.js';
import {
  handleGetGroceryItems,
  handleGetGroceryItemsByFamily,
  handleGetGroceryHistoryByFamily,
} from '../server/api/grocery-read.js';
import {
  handleCreateGroceryItem,
  handleUpdateGroceryItem,
  handleDeleteGroceryItem,
} from '../server/api/grocery-write.js';
import {
  handleReorderGroceryItems,
  handleDeleteAllGroceryItems,
  handleMarkAllItemsCompleted,
  handleMarkAllItemsPending,
  handleCleanupDuplicates,
} from '../server/api/grocery-bulk.js';

type Route = readonly [
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' | '*',
  path: RegExp,
  handle: (req: ApiRequest, res: ApiResponse, id: string) => Promise<unknown>,
];

const routes: Route[] = [
  ['*', /^\/ping$/, async (_req, res) => res.status(200).json({ ok: true })],
  ['GET', /^\/cron\/keepalive$/, handleKeepalive],
  ['POST', /^\/usage$/, recordUsage],
  ['POST', /^\/client-errors$/, async (req, res) => {
    const user = await authenticateUser(req);
    return res.status(recordClientError(user.id, req.body)).end();
  }],
  ['GET', /^\/user\/family$/, handleGetUserFamily],
  ['GET', /^\/user\/families$/, handleGetUserFamilies],
  ['DELETE', /^\/user\/account$/, handleDeleteAccount],
  ['GET', /^\/bootstrap$/, handleBootstrap],
  ['GET', /^\/product$/, handleProductLookup],
  ['GET', /^\/(spar\/stores|spar\/promotions|aldi\/promotions)$/, handleStores],
  ['GET', /^\/shopping\/([^/]+)$/, handleShopping],
  ['POST', /^\/shopping\/([^/]+)\/receipt-scan$/, handleReceiptScan],
  ['POST', /^\/shopping\/([^/]+)\/receipt-detail$/, handleReceiptDetail],
  ['POST', /^\/shopping\/([^/]+)\/prices$/, handlePriceHistory],
  ['POST', /^\/shopping\/([^/]+)$/, handleShopping],
  ['POST', /^\/families$/, handleCreateFamily],
  ['POST', /^\/families\/join$/, handleJoinFamily],
  ['GET', /^\/family\/([^/]+)\/member-names$/, handleGetFamilyMemberNames],
  ['GET', /^\/family\/details$/, handleGetFamilyDetails],
  ['GET', /^\/family\/details\/([^/]+)$/, handleGetFamilyDetailsByID],
  ['DELETE', /^\/family\/details$/, (req, res) => handleDeleteFamily(req, res, bodyFamilyId(req.body))],
  ['DELETE', /^\/family\/details\/([^/]+)$/, handleDeleteFamily],
  ['PATCH', /^\/family\/details\/([^/]+)$/, handleRenameFamily],
  ['POST', /^\/family\/leave$/, handleLeaveFamily],
  ['DELETE', /^\/family\/members\/([^/]+)$/, handleRemoveFamilyMember],
  ['POST', /^\/family\/renew-invite$/, handleRenewInvite],
  ['POST', /^\/family\/transfer-admin$/, handleTransferAdmin],
  ['GET', /^\/grocery-items$/, handleGetGroceryItems],
  ['GET', /^\/grocery-items\/([^/]+)\/history$/, handleGetGroceryHistoryByFamily],
  ['GET', /^\/grocery-items\/([^/]+)$/, handleGetGroceryItemsByFamily],
  ['POST', /^\/grocery-items$/, handleCreateGroceryItem],
  ['DELETE', /^\/grocery-items\/delete-all\/([^/]+)$/, handleDeleteAllGroceryItems],
  ['PATCH', /^\/grocery-items\/mark-all-completed\/([^/]+)$/, handleMarkAllItemsCompleted],
  ['PATCH', /^\/grocery-items\/mark-all-pending\/([^/]+)$/, handleMarkAllItemsPending],
  ['PATCH', /^\/grocery-items\/reorder$/, handleReorderGroceryItems],
  ['PATCH', /^\/grocery-items\/([^/]+)$/, (req, res, id) => handleUpdateGroceryItem(req, res, requireItemId(id))],
  ['DELETE', /^\/grocery-items\/([^/]+)$/, (req, res, id) => handleDeleteGroceryItem(req, res, requireItemId(id))],
  ['POST', /^\/cleanup-duplicates$/, handleCleanupDuplicates],
];

// Main handler function
export default async function handler(req: ApiRequest, res: ApiResponse) {
  const requestStartedAt = Date.now();
  let isKeepalive = false;
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    applyCorsHeaders(req, res);
    instrumentApiResponse(req, res, requestStartedAt);

    // Handle preflight requests
    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }

    const { url, method } = req;
    const pathname = new URL(url, 'http://localhost').pathname;

    // Remove /api prefix if present
    const apiPath = pathname.replace(/^\/api(?=\/)/, '');
    isKeepalive = apiPath === '/cron/keepalive';

    if (apiPath !== '/ping') {
      console.log(JSON.stringify({
        level: 'info',
        message: 'api_request_started',
        requestId: getRequestId(req),
        method,
        route: apiPath,
        region: process.env.VERCEL_REGION || null,
      }));
    }

    if (typeof res.once === 'function') {
      res.once('finish', () => {
        console.log(JSON.stringify({
          level: 'info',
          message: 'api_request_completed',
          requestId: getRequestId(req),
          method,
          route: apiPath,
          status: res.statusCode,
          duration_ms: Date.now() - requestStartedAt,
          region: process.env.VERCEL_REGION || null,
        }));
      });
    }

    for (const [verb, pattern, handle] of routes) {
      if (verb !== '*' && verb !== method) continue;
      const match = pattern.exec(apiPath);
      if (match) return await handle(req, res, match[1]);
    }

    return res.status(404).json({ message: 'API route not found' });
  } catch (error) {
    const code = safeErrorCode(error);
    const invalidId = code === '22P02' || code === '22003';
    const status = error instanceof HttpError ? error.status : invalidId ? 400 : 500;
    if (status >= 500) {
      console.error('API request failed', { requestId: getRequestId(req), method: req.method, code });
    }
    const message = error instanceof HttpError ? error.message
      : invalidId ? 'Invalid identifier' : 'Internal server error';
    return res.status(status).json(isKeepalive ? { ok: false, message } : { message });
  }
}

export const expressMiddleware: RequestHandler = (req, res, next) => {
  // Keep the original URL when mounted under /api and avoid copying Express internals.
  handler({
    method: req.method,
    url: req.originalUrl || req.url,
    headers: req.headers,
    body: req.body,
  }, res).catch(next);
};
