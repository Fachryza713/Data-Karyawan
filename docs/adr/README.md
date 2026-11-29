# Architecture Decision Records

Satu file per keputusan teknis, format: **Konteks**, **Keputusan**, **Alternatif**, **Konsekuensi**. Status semua ADR di bawah: diterima.

| No | Keputusan |
| --- | --- |
| [0001](0001-nestjs-prisma.md) | Backend NestJS + Prisma + PostgreSQL menggantikan Supabase |
| [0002](0002-access-refresh-token.md) | Access token + refresh token dengan rotasi dan reuse detection |
| [0003](0003-jarak-gps-di-server.md) | Jarak GPS dihitung di server |
| [0004](0004-conditional-update-saldo-cuti.md) | Conditional update untuk saldo cuti |
| [0005](0005-payroll-idempotent-snapshot.md) | Payroll idempotent dan snapshot slip |
| [0006](0006-uang-decimal.md) | Uang memakai Decimal |
| [0007](0007-slip-pdf-lewat-queue.md) | PDF slip dibuat lewat queue |
| [0008](0008-soft-delete-karyawan.md) | Soft delete karyawan |
| [0009](0009-kpi-hanya-hr.md) | KPI hanya untuk HR |
| [0010](0010-satu-origin-lewat-rewrite.md) | Frontend dan API satu origin lewat rewrite Vercel |
