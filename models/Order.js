const mongoose = require('mongoose');

const OrderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  status: { type: String },
  customerName: { type: String },
  totalPrice: { type: Number },
  rawData: { type: Object },
  createdAt: { type: Date, default: Date.now }
});
OrderSchema.index({ createdAt: -1 }, { name: 'order_createdAt_desc' });
OrderSchema.index({ status: 1, createdAt: -1 }, { name: 'order_status_createdAt' });
OrderSchema.index({ createdAt: -1, status: 1, 'rawData.is_deleted': 1 }, { name: 'order_createdAt_status_deleted' });
OrderSchema.index({ 'rawData.source': 1, createdAt: -1, status: 1, 'rawData.is_deleted': 1 }, { name: 'order_source_createdAt_status_deleted' });
// Don theo shop POS (user role qashop chi doc don shop do nam) - xem posShopService.getShopOrderFilter
OrderSchema.index({ 'rawData.shopId': 1, createdAt: -1 }, { name: 'order_shopId_createdAt' });

module.exports = mongoose.model('Order', OrderSchema);
