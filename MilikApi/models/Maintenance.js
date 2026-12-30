// models/Maintenance.js
import mongoose from "mongoose";

const MaintenanceSchema = new mongoose.Schema(
  {
    unit: { 
      type: mongoose.Schema.Types.ObjectId, 
      ref: 'Unit', 
      required: true 
    },
    tenant: { 
      type: mongoose.Schema.Types.ObjectId, 
      ref: 'Tenant' 
    },
    title: { type: String, required: true },
    description: { type: String, required: true },
    priority: { 
      type: String, 
      enum: ['low', 'medium', 'high', 'emergency'],
      default: 'medium' 
    },
    status: { 
      type: String, 
      enum: ['pending', 'in_progress', 'completed', 'cancelled'],
      default: 'pending' 
    },
    assignedTo: {
      type: String,
    },
    // Real vendor link, kept alongside assignedTo (free text) for ad-hoc assignments
    // with no Service Provider record (e.g. a one-off handyman, not a tracked vendor).
    serviceProvider: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ServiceProvider',
    },
    estimatedCost: { type: Number, default: 0 },
    actualCost: { type: Number, default: 0 },
    scheduledDate: { type: Date },
    completedDate: { type: Date },
    images: [{ type: String }],
    // Billed back to the tenant (repair recharge) — the OTHER_CHARGE invoice raised for it.
    // Set only by rechargeMaintenanceToTenant; the invoice itself is the record of truth.
    recharge: {
      invoice: { type: mongoose.Schema.Types.ObjectId, ref: 'TenantInvoice', default: null },
      invoiceNumber: { type: String, default: '' },
      amount: { type: Number, default: 0 },
      owner: { type: String, enum: ['landlord', 'manager', null], default: null },
      chargedAt: { type: Date, default: null },
    },
    business: { type: mongoose.Schema.Types.ObjectId, ref: 'Company' }
  },
  { timestamps: true }
);

// Indexes for better query performance
MaintenanceSchema.index({ business: 1, status: 1, createdAt: -1 });
// Covers status filter + the controller's { priority: -1, createdAt: -1 } sort in one pass
MaintenanceSchema.index({ business: 1, status: 1, priority: -1, createdAt: -1 });
MaintenanceSchema.index({ business: 1, priority: -1, createdAt: -1 });
// Covers unit filter + the controller's { priority: -1, createdAt: -1 } sort in one pass
MaintenanceSchema.index({ business: 1, unit: 1, priority: -1, createdAt: -1 });
MaintenanceSchema.index({ business: 1, tenant: 1 });
MaintenanceSchema.index({ business: 1, createdAt: -1 }); // the list's date-raised range

export default mongoose.model("Maintenance", MaintenanceSchema);