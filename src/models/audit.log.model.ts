import {
  Schema,
  model,
  InferSchemaType,
  HydratedDocument,
  type Types,
} from "mongoose";

export function auditReference(id: Types.ObjectId) {
  return `AUD-${BigInt(`0x${id.toHexString()}`).toString(36).toUpperCase()}`;
}

const auditLogSchema = new Schema(
  {
    customId: { type: String, immutable: true, unique: true, sparse: true },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    admin: {
      type: Schema.Types.ObjectId,
      ref: "Admin",
    },
    action: {
      type: String,
      required: true,
    },
    targetId: Schema.Types.ObjectId,
    targetType: String,
    ipAddress: String,
    userAgent: String,
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
    details: {
      type: Schema.Types.Mixed,
    },
  },
  { timestamps: true },
);

auditLogSchema.pre("validate", function () {
  if (this.isNew) this.customId ??= auditReference(this._id);
});

export type AuditLogDocument = HydratedDocument<
  InferSchemaType<typeof auditLogSchema>
>;

const AuditLog = model<AuditLogDocument>("AuditLog", auditLogSchema);

export async function backfillAuditReferences() {
  const withoutAuditId = { customId: { $exists: false } };
  await AuditLog.find(withoutAuditId)
    .select("_id")
    .lean()
    .cursor()
    .eachAsync(
      async (batch) => {
        await AuditLog.collection.bulkWrite(
          batch.map(({ _id }) => ({
            updateOne: {
              filter: { _id, ...withoutAuditId },
              update: { $set: { customId: auditReference(_id) } },
            },
          })),
        );
      },
      { batchSize: 500 },
    );
}

export default AuditLog;
