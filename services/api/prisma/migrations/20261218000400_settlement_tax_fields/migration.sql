-- Tax exports: partner ids frozen on each settlement line, taxable base, and the commission invoice number.
ALTER TABLE "Settlement" ADD COLUMN "gstin" TEXT, ADD COLUMN "pan" TEXT,
  ADD COLUMN "taxablePaise" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "taxableRefundsPaise" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "invoiceFy" TEXT, ADD COLUMN "invoiceSeq" INTEGER, ADD COLUMN "invoiceNo" TEXT;
CREATE UNIQUE INDEX "Settlement_invoiceNo_key" ON "Settlement"("invoiceNo");
CREATE UNIQUE INDEX "Settlement_invoiceFy_invoiceSeq_key" ON "Settlement"("invoiceFy", "invoiceSeq");
