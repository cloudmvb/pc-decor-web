import { CONFIG } from './env.mjs';
import { getActiveDbClient } from './db.mjs';
import { HttpError, localIsoNow } from './validators.mjs';
import { sendJson, requireAuth } from './http/context.mjs';
import {
  handleLogin,
  handleRegister,
  handleForgotPassword,
  handleVerifyResetOtp,
  handleResetPassword
} from './modules/auth.mjs';
import {
  handleMeta,
  handleGetUsers,
  handleCreateUser,
  handleUpdateUser,
  handleDeleteUser,
  handleGetCategories,
  handleCreateCategory,
  handleUpdateCategory,
  handleDeleteCategory,
  handleGetSuppliers,
  handleCreateSupplier,
  handleUpdateSupplier,
  handleDeleteSupplier,
  handleGetCustomers,
  handleCreateCustomer,
  handleUpdateCustomer,
  handleDeleteCustomer,
  handleGetProducts,
  handleCreateProduct,
  handleUpdateProduct,
  handleDeleteProduct,
  handleUploadImage
} from './modules/partners-catalog.mjs';
import {
  handleGetPurchases,
  handleGetPurchaseDetail,
  handleReorderSuggestions,
  handleCreatePurchase,
  handleGetSales,
  handleGetSaleDetail,
  handleSuggestWarehouse,
  handleCreateSale,
  handlePosQuickCheckout,
  handleUpdateFulfillment,
  handleStorefrontCheckout,
  handleTrackStorefrontOrder,
  handleStorefrontOrderPaymentStatus,
  handleMyStorefrontOrders
} from './modules/commerce-ops.mjs';
import {
  handleGetInventory,
  handleGetLedger,
  handleAdjustInventory,
  handleGetTransfers,
  handleCreateTransfer,
  handleCompleteTransfer
} from './modules/warehouse-ledger.mjs';
import {
  handleGetPayments,
  handleGetPaymentDetail,
  handleCreatePayment,
  handleSepayWebhook
} from './modules/treasury.mjs';
import {
  handleAnalyticsOverview,
  handleReportsSummary,
  handleAnalyticsSkuLedger
} from './modules/analytics-handlers.mjs';
import { handleStorefrontChat } from './modules/chatbot.mjs';

export async function handleApiRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
    });
    res.end();
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  try {
    // Health
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        db_client: getActiveDbClient(),
        sepay_configured: Boolean(CONFIG.SEPAY?.apiKey),
        time: localIsoNow()
      });
    }

    // Auth
    if (pathname === '/api/auth/login' && method === 'POST') return await handleLogin(req, res);
    if (pathname === '/api/auth/register' && method === 'POST') return await handleRegister(req, res);
    if (pathname === '/api/auth/forgot-password' && method === 'POST') return await handleForgotPassword(req, res);
    if (pathname === '/api/auth/verify-reset-otp' && method === 'POST') return await handleVerifyResetOtp(req, res);
    if (pathname === '/api/auth/reset-password' && method === 'POST') return await handleResetPassword(req, res);
    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await requireAuth(req, { staffOnly: false });
      return sendJson(res, 200, { user, db_client: getActiveDbClient() });
    }

    // Meta
    if (pathname === '/api/meta' && method === 'GET') return await handleMeta(req, res);

    // Users
    if (pathname === '/api/users' && method === 'GET') return await handleGetUsers(req, res, url);
    if (pathname === '/api/users' && method === 'POST') return await handleCreateUser(req, res);
    let m = pathname.match(/^\/api\/users\/(\d+)$/);
    if (m && method === 'PUT') return await handleUpdateUser(req, res, m[1]);
    if (m && method === 'DELETE') return await handleDeleteUser(req, res, m[1]);

    // Categories
    if (pathname === '/api/categories' && method === 'GET') return await handleGetCategories(req, res, url);
    if (pathname === '/api/categories' && method === 'POST') return await handleCreateCategory(req, res);
    m = pathname.match(/^\/api\/categories\/(\d+)$/);
    if (m && method === 'PUT') return await handleUpdateCategory(req, res, m[1]);
    if (m && method === 'DELETE') return await handleDeleteCategory(req, res, m[1]);

    // Suppliers
    if (pathname === '/api/suppliers' && method === 'GET') return await handleGetSuppliers(req, res, url);
    if (pathname === '/api/suppliers' && method === 'POST') return await handleCreateSupplier(req, res);
    m = pathname.match(/^\/api\/suppliers\/(\d+)$/);
    if (m && method === 'PUT') return await handleUpdateSupplier(req, res, m[1]);
    if (m && method === 'DELETE') return await handleDeleteSupplier(req, res, m[1]);

    // Customers
    if (pathname === '/api/customers' && method === 'GET') return await handleGetCustomers(req, res, url);
    if (pathname === '/api/customers' && method === 'POST') return await handleCreateCustomer(req, res);
    m = pathname.match(/^\/api\/customers\/(\d+)$/);
    if (m && method === 'PUT') return await handleUpdateCustomer(req, res, m[1]);
    if (m && method === 'DELETE') return await handleDeleteCustomer(req, res, m[1]);

    // Products & Upload
    if (pathname === '/api/products' && method === 'GET') return await handleGetProducts(req, res, url);
    if (pathname === '/api/products' && method === 'POST') return await handleCreateProduct(req, res);
    if (pathname === '/api/upload-image' && method === 'POST') return await handleUploadImage(req, res);
    m = pathname.match(/^\/api\/products\/(\d+)$/);
    if (m && method === 'PUT') return await handleUpdateProduct(req, res, m[1]);
    if (m && method === 'DELETE') return await handleDeleteProduct(req, res, m[1]);

    // Purchases
    if (pathname === '/api/purchases/reorder-suggestions' && method === 'GET') return await handleReorderSuggestions(req, res, url);
    if (pathname === '/api/purchases' && method === 'GET') return await handleGetPurchases(req, res, url);
    if (pathname === '/api/purchases' && method === 'POST') return await handleCreatePurchase(req, res);
    m = pathname.match(/^\/api\/purchases\/(\d+)$/);
    if (m && method === 'GET') return await handleGetPurchaseDetail(req, res, m[1]);

    // Sales
    if (pathname === '/api/sales/suggest-warehouse' && method === 'GET') return await handleSuggestWarehouse(req, res, url);
    if (pathname === '/api/sales/pos-checkout' && method === 'POST') return await handlePosQuickCheckout(req, res);
    if (pathname === '/api/sales' && method === 'GET') return await handleGetSales(req, res, url);
    if (pathname === '/api/sales' && method === 'POST') return await handleCreateSale(req, res);
    m = pathname.match(/^\/api\/sales\/(\d+)\/fulfillment$/);
    if (m && method === 'PATCH') return await handleUpdateFulfillment(req, res, m[1]);
    m = pathname.match(/^\/api\/sales\/(\d+)$/);
    if (m && method === 'GET') return await handleGetSaleDetail(req, res, m[1]);

    // Storefront Public & Customer Orders
    if (pathname === '/api/storefront/chat' && method === 'POST') return await handleStorefrontChat(req, res);
    if (pathname === '/api/storefront/orders' && method === 'POST') return await handleStorefrontCheckout(req, res);
    if (pathname === '/api/storefront/orders/payment-status' && method === 'GET') return await handleStorefrontOrderPaymentStatus(req, res, url);
    if (pathname === '/api/storefront/orders/track' && method === 'GET') return await handleTrackStorefrontOrder(req, res, url);
    if (pathname === '/api/storefront/orders/my' && method === 'GET') return await handleMyStorefrontOrders(req, res);

    // Inventory & Transfers
    if (pathname === '/api/inventory' && method === 'GET') return await handleGetInventory(req, res, url);
    if (pathname === '/api/inventory/ledger' && method === 'GET') return await handleGetLedger(req, res, url);
    if (pathname === '/api/inventory/adjust' && method === 'POST') return await handleAdjustInventory(req, res);
    if (pathname === '/api/transfers' && method === 'GET') return await handleGetTransfers(req, res);
    if (pathname === '/api/transfers' && method === 'POST') return await handleCreateTransfer(req, res);
    m = pathname.match(/^\/api\/transfers\/(\d+)\/complete$/);
    if (m && method === 'PATCH') return await handleCompleteTransfer(req, res, m[1]);

    // Payments & Cashbook
    if (pathname === '/api/payments/sepay-webhook' && method === 'POST') return await handleSepayWebhook(req, res);
    if (pathname === '/api/payments' && method === 'GET') return await handleGetPayments(req, res, url);
    if (pathname === '/api/payments' && method === 'POST') return await handleCreatePayment(req, res);
    m = pathname.match(/^\/api\/payments\/(\d+)$/);
    if (m && method === 'GET') return await handleGetPaymentDetail(req, res, m[1]);

    // Analytics & Comprehensive Reports
    if (pathname === '/api/analytics/overview' && method === 'GET') return await handleAnalyticsOverview(req, res, url);
    if (pathname === '/api/reports/summary' && method === 'GET') return await handleReportsSummary(req, res, url);
    if (pathname === '/api/analytics/sku-ledger' && method === 'GET') return await handleAnalyticsSkuLedger(req, res, url);

    return sendJson(res, 404, { error: `Không tìm thấy API endpoint: ${method} ${pathname}` });
  } catch (err) {
    if (err instanceof HttpError) {
      return sendJson(res, err.status, { error: err.message, details: err.details || undefined });
    }
    console.error('[API ERROR]', method, pathname, err);
    return sendJson(res, 500, { error: 'Lỗi hệ thống máy chủ nội bộ. Vui lòng thử lại sau.' });
  }
}
