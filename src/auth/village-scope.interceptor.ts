import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { Request } from 'express';
import { IS_PUBLIC_KEY, JwtPayload } from './auth.constants';
import { AdminEntity } from '../entity/admin.entity';

/** HTTP ownership boundary. New admin handlers are denied until explicitly scoped. */
@Injectable()
export class VillageScopeInterceptor implements NestInterceptor {
  constructor(
    private readonly db: DataSource,
    private readonly reflector: Reflector,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler) {
    if (
      this.reflector.getAllAndOverride(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return next.handle();
    const req = context
      .switchToHttp()
      .getRequest<Request & { user: JwtPayload }>();
    if (req.user?.role !== 'admin') return next.handle();
    // Refresh from DB on every request: old JWTs and modified client storage grant no ownership.
    const admin = await this.db
      .getRepository(AdminEntity)
      .findOneBy({ id: req.user.sub });
    if (!admin)
      throw new UnauthorizedException(
        'บัญชีนี้ไม่สามารถใช้งานได้ กรุณาเข้าสู่ระบบใหม่',
      );
    req.user.villages_id = admin.villages_id;
    req.user.admin_role = admin.admin_role;
    const controller = context.getClass().name;
    const handler = context.getHandler().name;
    const allowed: Record<string, string[]> = {
      AuthController: ['me'],
      AdminController: ['findAll', 'findOne', 'update'],
      VillagesController: ['findAll', 'findOne', 'update'],
      MemberController: [
        'findAll',
        'findOne',
        'create',
        'registerOnsite',
        'update',
        'updateInitialReading',
        'remove',
      ],
      MetersController: ['findByMember', 'register', 'replace'],
      MeterReadingsController: [
        'create',
        'findAll',
        'findByMember',
        'uploadForOcr',
      ],
      BillsController: [
        'create',
        'createFromScan',
        'scanBatch',
        'remove',
        'outstanding',
        'missing',
        'findByMemberAndMonth',
        'getPreviousUnit',
        'findAll',
        'findOne',
        'pay',
        'updateReading',
        'updateStatus',
      ],
      ReportsController: ['findAll', 'reply', 'remove'],
      UnassignedReadingsController: [
        'create',
        'findAll',
        'findOne',
        'assign',
        'discard',
      ],
      WaterRatesController: ['create', 'findActive', 'findAll'],
      AuditController: [
        'readingLogs',
        'flags',
        'flagSummary',
        'housekeeping',
        'runHousekeeping',
      ],
      MeterPhotosController: ['findOne'],
    };
    if (!allowed[controller]?.includes(handler))
      throw new ForbiddenException('ไม่มีสิทธิ์ใช้งานรายการนี้');
    const body: Record<string, unknown> =
      req.body && typeof req.body === 'object'
        ? (req.body as Record<string, unknown>)
        : {};
    if (
      typeof body.evidence_photo === 'string' &&
      body.evidence_photo &&
      !body.evidence_photo.startsWith('data:image/')
    )
      throw new ForbiddenException('กรุณาแนบรูปภาพใหม่ผ่านหน้าจดมิเตอร์');
    if (
      controller === 'AdminController' &&
      handler !== 'findAll' &&
      Number(body.id) !== admin.id
    ) {
      throw new NotFoundException('ไม่พบบัญชีผู้ดูแล');
    }
    if (controller === 'AuthController' || controller === 'AdminController')
      return next.handle();
    const villageId = admin.villages_id;
    if (!Number.isInteger(villageId) || !villageId || villageId < 1) {
      throw new ForbiddenException(
        'บัญชีเดิมยังไม่ได้ผูกหมู่บ้าน กรุณาติดต่อผู้ดูแลระบบเพื่อกำหนดหมู่บ้าน',
      );
    }
    const own = async (kind: string, value: unknown) => {
      const id = Number(value);
      if (!Number.isSafeInteger(id) || id < 1)
        throw new NotFoundException('ไม่พบข้อมูลในหมู่บ้านของคุณ');
      const queries: Record<string, string> = {
        member: 'SELECT id FROM members WHERE id = ? AND villages_id = ?',
        village: 'SELECT id FROM villages WHERE id = ? AND id = ?',
        rate: 'SELECT id FROM water_rates WHERE id = ? AND villages_id = ?',
        reading:
          'SELECT r.id FROM meter_readings r JOIN members m ON m.id = r.members_id WHERE r.id = ? AND m.villages_id = ?',
        bill: 'SELECT b.id FROM bills b JOIN meter_readings r ON r.id = b.meter_readings_id JOIN members m ON m.id = r.members_id WHERE b.id = ? AND m.villages_id = ?',
        report:
          'SELECT r.id FROM reports r JOIN members m ON m.id = r.members_id WHERE r.id = ? AND m.villages_id = ?',
        unassigned:
          'SELECT id FROM unassigned_readings WHERE id = ? AND villages_id = ?',
      };
      const rows: unknown[] = await this.db.query(queries[kind], [
        id,
        villageId,
      ]);
      if (!rows.length)
        throw new NotFoundException('ไม่พบข้อมูลในหมู่บ้านของคุณ');
    };
    const idKind: Record<string, string> = {
      VillagesController: 'village',
      BillsController: 'bill',
      ReportsController: 'report',
      UnassignedReadingsController: 'unassigned',
    };
    if (req.params.id && idKind[controller])
      await own(idKind[controller], req.params.id);
    if (
      controller === 'MemberController' &&
      ['findOne', 'update', 'updateInitialReading', 'remove'].includes(handler)
    )
      await own('member', body.id);
    for (const name of ['memberId', 'membersId'])
      if (req.params[name]) await own('member', req.params[name]);
    // Validate all foreign keys supplied in JSON, including optional references on queued photos.
    for (const [field, kind] of Object.entries({
      members_id: 'member',
      meter_readings_id: 'reading',
      water_rates_id: 'rate',
      villages_id: 'village',
    })) {
      if (
        body[field] !== undefined &&
        body[field] !== null &&
        body[field] !== ''
      )
        await own(kind, body[field]);
    }
    for (const [field, kind] of Object.entries({
      members_id: 'member',
      bills_id: 'bill',
      villages_id: 'village',
    })) {
      if (req.query[field] !== undefined && req.query[field] !== '')
        await own(kind, req.query[field]);
    }
    // Server-authored ownership and audit fields; callers cannot impersonate another admin.
    if (req.body) {
      for (const field of [
        'create_by',
        'modify_by',
        'changed_by',
        'resolved_by',
        'paid_by',
      ])
        body[field] = admin.id;
      if (
        [
          'MemberController',
          'UnassignedReadingsController',
          'WaterRatesController',
        ].includes(controller)
      )
        body.villages_id = villageId;
    }
    return next.handle();
  }
}
